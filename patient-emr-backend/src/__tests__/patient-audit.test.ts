import request from 'supertest';
import app from '../app';
import prisma from '../lib/prisma';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
};

describe('Per-patient admin audit trail', () => {
  const runId = Date.now().toString(36);
  const tokens: Record<string, string> = {};
  let patientId = '';
  let visitId = '';
  let doctorId = '';
  let chartNumber = '';

  beforeAll(async () => {
    tokens.admin = await login('admin@emr.health', 'Admin@EMR2024!');
    tokens.frontdesk = await login('frontdesk@emr.health', 'FrontDesk@EMR2024!');
    tokens.nurse = await login('nurse.johnson@emr.health', 'Nurse@EMR2024!');
    tokens.doctor = await login('dr.lee@emr.health', 'Doctor@EMR2024!');
    tokens.otherDoctor = await login('dr.smith@emr.health', 'Doctor@EMR2024!');

    const doctor = await prisma.user.findUniqueOrThrow({ where: { email: 'dr.lee@emr.health' } });
    doctorId = doctor.id;

    // Real front-desk registration → PATIENT_REGISTERED log.
    const reg = await api()
      .post('/api/visits/patients')
      .set('Authorization', `Bearer ${tokens.frontdesk}`)
      .send({
        firstName: 'Audit',
        lastName: `Trail${runId}`,
        phone: `0803${Date.now().toString().slice(-7)}`,
        dateOfBirth: '1991-02-03',
        hmoProvider: 'Reliance HMO',
        hmoMemberId: `AUD-${runId}`,
        reason: 'Audit trail test',
      });
    expect(reg.status).toBe(201);
    patientId = reg.body.data.patient.id;
    visitId = reg.body.data.visit.id;
    chartNumber = reg.body.data.patient.patientProfile.patientId;

    // Real triage → VISIT_TRIAGED log (referenced only through the visit id).
    const tri = await api()
      .post(`/api/visits/${visitId}/triage`)
      .set('Authorization', `Bearer ${tokens.nurse}`)
      .send({ temperature: 36.9, systolicBP: 120, diastolicBP: 80, heartRate: 72 });
    expect(tri.status).toBe(201);

    // Front desk hands the triaged visit to dr.lee, who then opens the chart.
    const assign = await api()
      .post(`/api/visits/${visitId}/assign`)
      .set('Authorization', `Bearer ${tokens.frontdesk}`)
      .send({ doctorId });
    expect(assign.status).toBe(200);

    // Real chart open by the treating doctor → PATIENT_RECORD_VIEWED log.
    const overview = await api().get(`/api/patients/${patientId}/overview`).set('Authorization', `Bearer ${tokens.doctor}`);
    expect(overview.status).toBe(200);

    // Real break-glass grant by an unrelated doctor → EMERGENCY_ACCESS_GRANTED + grant row.
    const grant = await api()
      .post(`/api/patients/${patientId}/access`)
      .set('Authorization', `Bearer ${tokens.otherDoctor}`)
      .send({ reason: 'Patient arrived unresponsive, covering physician' });
    expect(grant.status).toBe(201);
  });

  afterAll(async () => {
    try {
      const profile = await prisma.patientProfile.findUnique({ where: { userId: patientId }, select: { id: true } });
      const grants = await prisma.patientAccessGrant.findMany({ where: { patientUserId: patientId }, select: { id: true } });
      const ids = [patientId, visitId, ...grants.map((g) => g.id)];
      await prisma.activityLog.deleteMany({
        where: {
          OR: [
            { resourceId: { in: ids } },
            { details: { contains: patientId } },
            { details: { contains: visitId } },
          ],
        },
      });
      await prisma.patientAccessGrant.deleteMany({ where: { patientUserId: patientId } });
      await prisma.vitalSign.deleteMany({ where: { visitId } });
      await prisma.visit.deleteMany({ where: { id: visitId } });
      if (profile) await prisma.patientProfile.deleteMany({ where: { id: profile.id } });
      await prisma.user.deleteMany({ where: { id: patientId } });
    } catch (e) {
      console.error('audit test cleanup error', e);
    }
    await prisma.$disconnect();
  });

  it('returns every recorded action that touched the patient, newest first, with grant history', async () => {
    const res = await api().get(`/api/patients/${patientId}/audit`).set('Authorization', `Bearer ${tokens.admin}`);
    expect(res.status).toBe(200);
    const { patient, events, grants, total } = res.body.data;

    expect(patient).toMatchObject({ id: patientId, chartNumber });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ reason: 'Patient arrived unresponsive, covering physician' });
    const otherDoctor = await prisma.user.findUniqueOrThrow({ where: { email: 'dr.smith@emr.health' } });
    expect(grants[0].grantedTo.id).toBe(otherDoctor.id);
    expect(grants[0].revokedAt).toBeNull();

    const actions = events.map((e: any) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'PATIENT_REGISTERED',
        'VISIT_TRIAGED',
        'VISIT_DOCTOR_ASSIGNED',
        'PATIENT_RECORD_VIEWED',
        'EMERGENCY_ACCESS_GRANTED',
      ])
    );
    expect(total).toBe(events.length);

    // Newest first.
    const times = events.map((e: any) => new Date(e.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    // Each event carries who did it, and no unrelated patient's events leak in.
    const registration = events.find((e: any) => e.action === 'PATIENT_REGISTERED');
    expect(registration.user.role).toBe('FRONT_DESK');
    expect(events.every((e: any) => !JSON.stringify(e.details ?? '').includes('other-patient'))).toBe(true);

    // Limit is honoured and bounded.
    const limited = await api().get(`/api/patients/${patientId}/audit?limit=2`).set('Authorization', `Bearer ${tokens.admin}`);
    expect(limited.status).toBe(200);
    expect(limited.body.data.events).toHaveLength(2);
    expect(limited.body.data.total).toBe(total);
  });

  it('is restricted to admins and 404s for a non-patient id', async () => {
    const doctor = await api().get(`/api/patients/${patientId}/audit`).set('Authorization', `Bearer ${tokens.doctor}`);
    expect(doctor.status).toBe(403);

    const anonymous = await api().get(`/api/patients/${patientId}/audit`);
    expect(anonymous.status).toBe(401);

    const missing = await api().get('/api/patients/does-not-exist/audit').set('Authorization', `Bearer ${tokens.admin}`);
    expect(missing.status).toBe(404);

    // An admin's own user id is not a patient chart.
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@emr.health' } });
    const notPatient = await api().get(`/api/patients/${admin.id}/audit`).set('Authorization', `Bearer ${tokens.admin}`);
    expect(notPatient.status).toBe(404);
  });
});
