/**
 * Database preparation step for the production start command (see "start:prod").
 *
 * 1. Empty database  -> create the current schema from prisma/baseline.sql, create the
 *    standalone number sequences Prisma's schema cannot model, then record every folder in
 *    prisma/migrations as already applied.
 * 2. Schema present but no migration history (e.g. created with `prisma db push`)
 *    -> create any missing number sequences, then record every existing migration as applied.
 * 3. Database already under migration control -> do nothing.
 *
 * In all cases `prisma migrate deploy` then applies any migration added after the
 * baseline, so development databases and a fresh production database end up identical.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import prisma from '../lib/prisma';

const PRISMA_CLI = path.join('node_modules', 'prisma', 'build', 'index.js');
const MIGRATIONS_DIR = path.join('prisma', 'migrations');
const BASELINE_FILE = path.join('prisma', 'baseline.sql');
const SCHEMA_FILE = path.join('prisma', 'schema.prisma');
const SEQUENCE_SETUP_FILE = path.join(
  MIGRATIONS_DIR,
  '20261231000003_ensure_number_sequences',
  'migration.sql',
);

const runPrisma = (args: string[]): void => {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { stdio: 'inherit', env: process.env });
  if (result.status !== 0) {
    throw new Error(`prisma ${args.join(' ')} failed with exit code ${result.status ?? 'unknown'}`);
  }
};

/** Create standalone Postgres sequences that the Prisma schema cannot generate. */
const applySequenceSetup = (): void => {
  runPrisma(['db', 'execute', '--file', SEQUENCE_SETUP_FILE, '--schema', SCHEMA_FILE]);
};

export const migrationFolders = (): string[] =>
  fs.readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

async function tableExists(name: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ reg: string | null }>>(`SELECT to_regclass('public.${name}')::text AS reg`);
  return Boolean(rows[0]?.reg);
}

export async function prepareDatabase(): Promise<'fresh' | 'untracked' | 'existing'> {
  if (await tableExists('_prisma_migrations')) return 'existing';

  if (await tableExists('users')) {
    console.log('Database has a schema but no migration history — creating missing number sequences and recording the existing migrations as applied.');
    applySequenceSetup();
    for (const folder of migrationFolders()) runPrisma(['migrate', 'resolve', '--applied', folder]);
    return 'untracked';
  }

  console.log('Empty database — creating the schema from prisma/baseline.sql and recording the existing migrations as applied.');
  // `db execute` insists on --schema/--url even when prisma.config.ts supplies the datasource;
  // --schema keeps the password out of the process arguments.
  runPrisma(['db', 'execute', '--file', BASELINE_FILE, '--schema', SCHEMA_FILE]);
  applySequenceSetup();
  for (const folder of migrationFolders()) runPrisma(['migrate', 'resolve', '--applied', folder]);
  return 'fresh';
}

async function main(): Promise<void> {
  const state = await prepareDatabase();
  console.log(`Database state: ${state}. Applying any pending migrations…`);
  runPrisma(['migrate', 'deploy']);
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(`Database preparation failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
