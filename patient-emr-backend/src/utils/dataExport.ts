import fs from 'fs';
import path from 'path';
import archiver from 'archiver';
import prisma from '../lib/prisma';
import { runUnscoped, runWithTenant } from '../lib/tenant';
import { resolveLabFilePath } from '../lib/labUploads';

export const EXPORT_DIR = path.resolve(process.env.EXPORT_DIR || path.join(process.cwd(), 'uploads', 'exports'));
export const EXPORT_TTL_HOURS = 72;

const ensureExportDir = () => fs.mkdirSync(EXPORT_DIR, { recursive: true });
export const exportFilePath = (storedName: string) => path.join(EXPORT_DIR, path.basename(storedName));

const SAFE_USER_FIELDS = {
  id: true, email: true, firstName: true, lastName: true, role: true, status: true,
  phone: true, dateOfBirth: true, emailVerified: true, mfaEnabled: true,
  createdAt: true, updatedAt: true, organisationId: true,
} as const;

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const raw = value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
};

/** Build a CSV from rows; the header is the union of keys across rows so sparse rows still line up. */
export const toCsv = (rows: Record<string, unknown>[]): string => {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) { seen.add(key); keys.push(key); }
    }
  }
  const lines = [keys.map(csvCell).join(',')];
  for (const row of rows) lines.push(keys.map((k) => csvCell(row[k])).join(','));
  return lines.join('\r\n') + '\r\n';
};

const fhirBundleLines = (resources: Record<string, unknown>[]): string =>
  resources.map((r) => JSON.stringify(r)).join('\n') + (resources.length ? '\n' : '');

type Row = Record<string, any>;

function buildFhir(datasets: Record<string, Row[]>) {
  const patients = datasets.users.filter((u) => u.role === 'PATIENT');
  const profileToUser = new Map<string, string>();
  for (const p of datasets.patientProfiles) profileToUser.set(p.id, p.userId);
  const patientProfileById = new Map<string, Row>();
  for (const p of datasets.patientProfiles) patientProfileById.set(p.id, p);

  const patientResources = patients.map((u) => {
    const profile = datasets.patientProfiles.find((p) => p.userId === u.id);
    return {
      resourceType: 'Patient',
      id: u.id,
      identifier: profile?.patientId ? [{ system: 'urn:medicore:patient-chart-id', value: profile.patientId }] : [],
      active: u.status === 'ACTIVE',
      name: [{ family: u.lastName, given: [u.firstName], text: `${u.firstName} ${u.lastName}`.trim() }],
      telecom: [{ system: 'email', value: u.email }, ...(u.phone ? [{ system: 'phone', value: u.phone }] : [])],
      gender: undefined, // not recorded in this system
      birthDate: u.dateOfBirth ? new Date(u.dateOfBirth).toISOString().slice(0, 10) : undefined,
      address: profile?.address ? [{ text: profile.address }] : undefined,
    };
  });

  const patientRef = (profileId: string | null | undefined) => {
    const userId = profileId ? profileToUser.get(profileId) : undefined;
    return userId ? { reference: `Patient/${userId}` } : undefined;
  };

  const encounters = datasets.visits.map((v) => ({
    resourceType: 'Encounter',
    id: v.id,
    status: v.status === 'COMPLETED' ? 'finished' : v.status === 'CANCELLED' ? 'cancelled' : 'in-progress',
    class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
    subject: { reference: `Patient/${v.patientId}` },
    participant: v.doctorId ? [{ individual: { reference: `Practitioner/${v.doctorId}` } }] : undefined,
    period: { start: v.createdAt, end: v.completedAt ?? v.updatedAt },
  }));

  const observations = datasets.vitalSigns.map((v) => {
    const profile = patientProfileById.get(v.patientProfileId);
    return {
      resourceType: 'Observation',
      id: v.id,
      status: 'final',
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs' }] }],
      code: { coding: [{ system: 'http://loinc.org', code: '8716-3', display: 'Vital signs' }] },
      subject: profile ? { reference: `Patient/${profile.userId}` } : undefined,
      effectiveDateTime: v.recordedAt,
      component: [
        ['8480-6', 'Systolic blood pressure', v.systolicBP, 'mm[Hg]'],
        ['8462-4', 'Diastolic blood pressure', v.diastolicBP, 'mm[Hg]'],
        ['8867-4', 'Heart rate', v.heartRate, '/min'],
        ['9279-1', 'Respiratory rate', v.respiratoryRate, '/min'],
        ['8310-5', 'Body temperature', v.temperature, 'Cel'],
        ['29463-7', 'Body weight', v.weight, 'kg'],
        ['8302-2', 'Body height', v.height, 'cm'],
        ['2708-6', 'Oxygen saturation', v.oxygenSaturation, '%'],
      ]
        .filter(([, , value]) => value !== null && value !== undefined)
        .map(([code, display, value, unit]) => ({
          code: { coding: [{ system: 'http://loinc.org', code, display }] },
          valueQuantity: { value, unit },
        })),
    };
  });

  const meds = datasets.prescriptions.map((p) => ({
    resourceType: 'MedicationRequest',
    id: p.id,
    status: p.isActive ? 'active' : 'stopped',
    intent: 'order',
    medicationCodeableConcept: { text: p.medicationName ?? 'Medication' },
    subject: patientRef(p.patientProfileId),
    dosageInstruction: p.dosage ? [{ text: [p.dosage, p.frequency, p.instructions].filter(Boolean).join(' · ') }] : undefined,
    authoredOn: p.startDate ?? p.createdAt,
    dispenseRequest: p.quantity ? { quantity: { value: p.quantity } } : undefined,
  }));

  const diagnostics = datasets.labResults.map((r) => {
    const profile = patientProfileById.get(r.patientProfileId);
    return {
      resourceType: 'DiagnosticReport',
      id: r.id,
      status: 'final',
      code: { text: r.testName ?? 'Laboratory result' },
      subject: profile ? { reference: `Patient/${profile.userId}` } : undefined,
      effectiveDateTime: r.resultedAt ?? r.testDate,
      issued: r.resultedAt ?? r.createdAt,
      result: r.results ? [{ display: r.results }] : undefined,
      conclusion: r.notes ?? undefined,
      presentedForm: r.fileUrl ? [{ title: r.attachmentName ?? 'Lab report attachment', contentType: r.attachmentMime ?? undefined }] : undefined,
    };
  });

  return { patients: patientResources, encounters, observations, meds, diagnostics };
}

async function buildBundle(exportId: string, organisationId: string): Promise<{ counts: Record<string, number>; buildDir: string }> {
  const buildDir = path.join(EXPORT_DIR, `.build-${exportId}`);
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(buildDir, 'fhir'), { recursive: true });
  fs.mkdirSync(path.join(buildDir, 'files', 'lab-results'), { recursive: true });

  const organisation = await prisma.organisation.findUnique({ where: { id: organisationId } });

  return runWithTenant(organisationId, async () => {
    const [
      users, patientProfiles, doctorProfiles, nurseProfiles, appointments, visits, doctorLeaves, waitlistEntries,
      vitalSigns, labResults, labOrders, prescriptions, drugs, stockBatches, prescriptionDispenses, dispenseItems,
      consultations, reports, patientRecords, invoices, invoiceItems, payments, subscriptions, activityLogs,
    ] = await Promise.all([
      prisma.user.findMany({ select: SAFE_USER_FIELDS, orderBy: { createdAt: 'asc' } }),
      prisma.patientProfile.findMany(),
      prisma.doctorProfile.findMany(),
      prisma.nurseProfile.findMany(),
      prisma.appointment.findMany(),
      prisma.visit.findMany(),
      prisma.doctorLeave.findMany(),
      prisma.waitlistEntry.findMany(),
      prisma.vitalSign.findMany(),
      prisma.labResult.findMany(),
      prisma.labOrder.findMany(),
      prisma.prescription.findMany(),
      prisma.drug.findMany(),
      prisma.stockBatch.findMany(),
      prisma.prescriptionDispense.findMany(),
      prisma.dispenseItem.findMany(),
      prisma.consultation.findMany(),
      prisma.report.findMany(),
      prisma.patientRecord.findMany(),
      prisma.invoice.findMany(),
      prisma.invoiceItem.findMany(),
      prisma.payment.findMany(),
      prisma.subscription.findMany(),
      prisma.activityLog.findMany({ orderBy: { createdAt: 'asc' } }),
    ]);

    const datasets: Record<string, Row[]> = {
      users: users as Row[],
      patientProfiles: patientProfiles as Row[],
      doctorProfiles: doctorProfiles as Row[],
      nurseProfiles: nurseProfiles as Row[],
      appointments: appointments as Row[],
      visits: visits as Row[],
      doctorLeaves: doctorLeaves as Row[],
      waitlistEntries: waitlistEntries as Row[],
      vitalSigns: vitalSigns as Row[],
      labResults: labResults as Row[],
      labOrders: labOrders as Row[],
      prescriptions: prescriptions as Row[],
      drugs: drugs as Row[],
      stockBatches: stockBatches as Row[],
      prescriptionDispenses: prescriptionDispenses as Row[],
      dispenseItems: dispenseItems as Row[],
      consultations: consultations as Row[],
      reports: reports as Row[],
      patientRecords: patientRecords as Row[],
      invoices: invoices as Row[],
      invoiceItems: invoiceItems as Row[],
      payments: payments as Row[],
      subscriptions: subscriptions as Row[],
      activityLogs: activityLogs as Row[],
    };

    const staff = (users as Row[]).filter((u) => u.role !== 'PATIENT');
    const patients = (users as Row[]).filter((u) => u.role === 'PATIENT');
    const patientProfileByUser = new Map<string, Row>();
    for (const p of patientProfiles as Row[]) patientProfileByUser.set(p.userId, p);

    const patientsCsvRows = patients.map((u) => {
      const profile = patientProfileByUser.get(u.id) ?? {};
      return {
        patientId: profile.patientId ?? '', userId: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email,
        phone: u.phone ?? '', dateOfBirth: u.dateOfBirth ?? '', status: u.status,
        bloodType: profile.bloodType ?? '', allergies: profile.allergies ?? '', address: profile.address ?? '',
        emergencyContact: profile.emergencyContact ?? '', emergencyPhone: profile.emergencyPhone ?? '',
        insuranceNumber: profile.insuranceNumber ?? '', hmoProvider: profile.hmoProvider ?? '',
        hmoPlan: profile.hmoPlan ?? '', hmoMemberId: profile.hmoMemberId ?? '', createdAt: u.createdAt,
      };
    });

    const csvFiles: Record<string, Row[]> = {
      'patients.csv': patientsCsvRows,
      'staff.csv': staff,
      'appointments.csv': appointments as Row[],
      'visits.csv': visits as Row[],
      'doctor-leaves.csv': doctorLeaves as Row[],
      'waitlist.csv': waitlistEntries as Row[],
      'vitals.csv': vitalSigns as Row[],
      'lab-results.csv': labResults as Row[],
      'lab-orders.csv': labOrders as Row[],
      'prescriptions.csv': prescriptions as Row[],
      'drugs.csv': drugs as Row[],
      'stock-batches.csv': stockBatches as Row[],
      'pharmacy-dispenses.csv': prescriptionDispenses as Row[],
      'pharmacy-dispense-items.csv': dispenseItems as Row[],
      'consultations.csv': consultations as Row[],
      'reports.csv': reports as Row[],
      'patient-records.csv': patientRecords as Row[],
      'invoices.csv': invoices as Row[],
      'invoice-items.csv': invoiceItems as Row[],
      'payments.csv': payments as Row[],
      'subscriptions.csv': subscriptions as Row[],
      'activity-log.csv': activityLogs as Row[],
    };
    for (const [name, rows] of Object.entries(csvFiles)) fs.writeFileSync(path.join(buildDir, name), toCsv(rows as Record<string, unknown>[]), 'utf8');

    const fhir = buildFhir(datasets);
    fs.writeFileSync(path.join(buildDir, 'fhir', 'Patient.ndjson'), fhirBundleLines(fhir.patients));
    fs.writeFileSync(path.join(buildDir, 'fhir', 'Encounter.ndjson'), fhirBundleLines(fhir.encounters));
    fs.writeFileSync(path.join(buildDir, 'fhir', 'Observation.ndjson'), fhirBundleLines(fhir.observations));
    fs.writeFileSync(path.join(buildDir, 'fhir', 'MedicationRequest.ndjson'), fhirBundleLines(fhir.meds));
    fs.writeFileSync(path.join(buildDir, 'fhir', 'DiagnosticReport.ndjson'), fhirBundleLines(fhir.diagnostics));

    // Lab report attachments live outside the database; copy every file that belongs to this clinic.
    const copiedFiles: string[] = [];
    for (const result of labResults as Row[]) {
      if (!result.fileUrl) continue;
      const source = resolveLabFilePath(result.fileUrl);
      if (!fs.existsSync(source)) continue;
      const safeName = path.basename(String(result.attachmentName || result.fileUrl)).replace(/[^\w.\-() ]+/g, '_');
      const targetName = `${result.id}-${safeName}`;
      fs.copyFileSync(source, path.join(buildDir, 'files', 'lab-results', targetName));
      copiedFiles.push(targetName);
    }

    const counts: Record<string, number> = {};
    for (const [name, rows] of Object.entries(datasets)) counts[name] = rows.length;
    counts.attachments = copiedFiles.length;

    fs.writeFileSync(
      path.join(buildDir, 'data.json'),
      JSON.stringify({ exportedAt: new Date().toISOString(), organisation, counts, datasets }, null, 2),
      'utf8'
    );
    fs.writeFileSync(path.join(buildDir, 'README.txt'), [
      `${organisation?.displayName || organisation?.name || 'Clinic'} — data export`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'What is in this bundle',
      '  *.csv            One spreadsheet-friendly file per record type (UTF-8, comma separated).',
      '  data.json        The same data in full fidelity, including ids that link records together.',
      '  fhir/*.ndjson    Clinical records in HL7 FHIR R4 format (newline-delimited JSON) for',
      '                   import into another FHIR-capable system: Patient, Encounter,',
      '                   Observation, MedicationRequest, DiagnosticReport.',
      '  files/           Uploaded lab report attachments named <labResultId>-<original file name>.',
      '',
      'What is deliberately NOT included',
      '  Passwords, password reset tokens, MFA secrets, MFA recovery codes, session tokens and',
      '  email verification tokens. These are security credentials, not clinic records.',
      '',
      'Retention: this download link expires. Keep the bundle somewhere safe and encrypted;',
      'it contains patient health information.',
      '',
    ].join('\n'), 'utf8');

    return { counts, buildDir };
  });
}

const zipDirectory = (sourceDir: string, outFile: string): Promise<number> =>
  new Promise((resolve, reject) => {
    ensureExportDir();
    const output = fs.createWriteStream(outFile);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve(archive.pointer()));
    output.on('error', reject);
    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(sourceDir, false);
    void archive.finalize();
  });

/** Produce the bundle for an export row that is already in PROCESSING. Never throws: failures are recorded. */
export async function runExport(exportId: string): Promise<void> {
  const record = await runUnscoped(() => prisma.dataExport.findUnique({ where: { id: exportId } }));
  if (!record) return;
  let buildDir: string | null = null;
  try {
    const built = await buildBundle(exportId, record.organisationId);
    buildDir = built.buildDir;
    const storedName = `${exportId}.zip`;
    const outFile = exportFilePath(storedName);
    const size = await zipDirectory(buildDir, outFile);
    fs.rmSync(buildDir, { recursive: true, force: true });
    buildDir = null;
    await runWithTenant(record.organisationId, () =>
      prisma.dataExport.update({
        where: { id: exportId },
        data: {
          status: 'READY', storedName, fileSizeBytes: size, recordCounts: JSON.stringify(built.counts),
          completedAt: new Date(), expiresAt: new Date(Date.now() + EXPORT_TTL_HOURS * 60 * 60 * 1000),
        },
      })
    );
  } catch (error: any) {
    if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
    fs.rmSync(exportFilePath(`${exportId}.zip`), { force: true });
    await runWithTenant(record.organisationId, () =>
      prisma.dataExport.update({
        where: { id: exportId },
        data: { status: 'FAILED', errorMessage: (error?.message || 'Export failed').slice(0, 500), completedAt: new Date() },
      })
    ).catch(() => undefined);
  }
}

/** Mark downloads past their expiry as EXPIRED and remove the file from disk. */
export async function expireOldExports(): Promise<number> {
  return runUnscoped(async () => {
    const expired = await prisma.dataExport.findMany({
      where: { status: 'READY', expiresAt: { lt: new Date() } },
      select: { id: true, organisationId: true, storedName: true },
    });
    for (const e of expired) {
      fs.rmSync(exportFilePath(e.storedName), { force: true });
      await runWithTenant(e.organisationId, () => prisma.dataExport.update({ where: { id: e.id }, data: { status: 'EXPIRED' } }));
    }
    return expired.length;
  });
}

/** Remove every export file and row belonging to a clinic (used by the purge job). */
export async function deleteExportsForOrganisation(organisationId: string): Promise<number> {
  return runUnscoped(async () => {
    const rows = await prisma.dataExport.findMany({ where: { organisationId }, select: { id: true, storedName: true } });
    for (const r of rows) fs.rmSync(exportFilePath(r.storedName), { force: true });
    const result = await prisma.dataExport.deleteMany({ where: { organisationId } });
    return result.count;
  });
}
