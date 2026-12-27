import fs from 'fs';
import path from 'path';

// Guards the fresh-database path without touching a database: the baseline snapshot must
// exist, cover every model table, and match the migration folders the script records.
const repoRoot = path.resolve(__dirname, '..', '..');
const baseline = fs.readFileSync(path.join(repoRoot, 'prisma', 'baseline.sql'), 'utf8');
const schema = fs.readFileSync(path.join(repoRoot, 'prisma', 'schema.prisma'), 'utf8');

describe('production database baseline', () => {
  it('creates every table declared in schema.prisma', () => {
    const models = [...schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)];
    expect(models).toHaveLength(38);

    const tables = new Set([...baseline.matchAll(/CREATE TABLE "([A-Za-z_]+)"/g)].map((match) => match[1]));
    const mapped = models.map(([, name, body]) => {
      const map = body.match(/@@map\("([^"]+)"\)/);
      return map ? map[1] : name;
    });
    expect(mapped.filter((table) => !tables.has(table))).toEqual([]);
  });

  it('has a folder for every migration the script will mark as applied', () => {
    const folders = fs
      .readdirSync(path.join(repoRoot, 'prisma', 'migrations'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(folders.length).toBeGreaterThan(0);
    folders.forEach((folder) => {
      expect(fs.existsSync(path.join(repoRoot, 'prisma', 'migrations', folder, 'migration.sql'))).toBe(true);
    });
  });

  it('ships an idempotent setup for the number sequences Prisma cannot model', () => {
    const sequenceMigration = fs.readFileSync(
      path.join(repoRoot, 'prisma', 'migrations', '20261231000003_ensure_number_sequences', 'migration.sql'),
      'utf8',
    );
    expect(sequenceMigration).toContain('CREATE SEQUENCE "patient_chart_number_seq"');
    expect(sequenceMigration).toContain('CREATE SEQUENCE invoice_number_seq');
    expect(sequenceMigration).toContain("to_regclass('public.patient_chart_number_seq') IS NULL");
    expect(sequenceMigration).toContain("to_regclass('public.invoice_number_seq') IS NULL");
  });
});
