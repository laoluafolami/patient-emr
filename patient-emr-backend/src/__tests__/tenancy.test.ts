import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { runWithTenant } from '../lib/tenant';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return res.body.data.token as string;
};

describe('Multi-tenancy isolation', () => {
  const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const orgBId = `org_test_${runId}`;
  const betaAdminEmail = `admin.${runId}@beta-clinic.example`;
  const betaPatientEmail = `patient.${runId}@beta-clinic.example`;
  const betaDoctorEmail = `doctor.${runId}@beta-clinic.example`;
  const betaPassword = 'BetaAdmin@2026!';

  let betaAdminToken = '';
  let betaDoctorToken = '';
  let defaultAdminToken = '';
  let defaultDoctorToken = '';
  let betaPatientUserId = '';
  let betaDoctorUserId = '';
  let defaultPatientUserId = '';
  let defaultInviteId = '';

  beforeAll(async () => {
    await prisma.organisation.create({
      data: { id: orgBId, name: 'Beta Clinic', slug: `beta-${runId}` },
    });

    const hashed = await bcrypt.hash(betaPassword, 10);
    // Rows created inside a tenant context must be stamped with that organisation, including
    // the nested patientProfile write.
    const betaPatient = await runWithTenant(orgBId, () =>
      prisma.user.create({
        data: {
          email: betaPatientEmail,
          password: hashed,
          firstName: 'Beta',
          lastName: 'Patient',
          role: 'PATIENT',
          patientProfile: { create: { patientId: `B-${runId}` } },
        },
        select: { id: true },
      })
    );
    betaPatientUserId = betaPatient.id;

    const betaDoctor = await runWithTenant(orgBId, () =>
      prisma.user.create({
        data: {
          email: betaDoctorEmail,
          password: hashed,
          firstName: 'Beta',
          lastName: 'Doctor',
          role: 'DOCTOR',
          doctorProfile: { create: {} },
        },
        select: { id: true },
      })
    );
    betaDoctorUserId = betaDoctor.id;

    // A doctor only sees patients they have a care relationship with (INV-3); an upcoming
    // appointment in this organisation is that relationship.
    await runWithTenant(orgBId, () =>
      prisma.appointment.create({
        data: {
          patientId: betaPatientUserId,
          doctorId: betaDoctorUserId,
          scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          reason: 'Tenancy test visit',
        },
      })
    );

    await runWithTenant(orgBId, () =>
      prisma.user.create({
        data: {
          email: betaAdminEmail,
          password: hashed,
          firstName: 'Beta',
          lastName: 'Admin',
          role: 'ADMIN',
        },
      })
    );

    const defaultPatient = await prisma.user.findFirstOrThrow({
      where: { email: 'patient.doe@example.com' },
      select: { id: true },
    });
    defaultPatientUserId = defaultPatient.id;

    const defaultAdmin = await prisma.user.findFirstOrThrow({
      where: { email: 'admin@emr.health' },
      select: { id: true },
    });
    const defaultInvite = await prisma.invite.create({
      data: {
        email: `invitee.${runId}@example.com`,
        firstName: 'Invitee',
        lastName: 'Default',
        role: 'DOCTOR',
        tokenHash: `test-hash-${runId}`,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        invitedById: defaultAdmin.id,
      },
      select: { id: true },
    });
    defaultInviteId = defaultInvite.id;

    betaAdminToken = await login(betaAdminEmail, betaPassword);
    betaDoctorToken = await login(betaDoctorEmail, betaPassword);
    defaultAdminToken = await login('admin@emr.health', 'Admin@EMR2024!');
    defaultDoctorToken = await login('dr.smith@emr.health', 'Doctor@EMR2024!');
  });

  afterAll(async () => {
    try {
      await prisma.appointment.deleteMany({ where: { organisationId: orgBId } });
      await prisma.session.deleteMany({ where: { user: { email: { contains: runId } } } });
      await prisma.activityLog.deleteMany({ where: { organisationId: orgBId } });
      await prisma.patientProfile.deleteMany({ where: { user: { email: { contains: runId } } } });
      await prisma.doctorProfile.deleteMany({ where: { user: { email: { contains: runId } } } });
      await prisma.user.deleteMany({ where: { email: { contains: runId } } });
      await prisma.invite.deleteMany({ where: { id: defaultInviteId } });
      await prisma.organisation.deleteMany({ where: { id: orgBId } });
    } catch (error) {
      console.error('tenancy cleanup error', error);
    }
    await prisma.$disconnect();
  });

  it('stamps the organisation on rows and nested profile writes', async () => {
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: betaPatientUserId },
      select: { organisationId: true, patientProfile: { select: { organisationId: true } } },
    });
    expect(row.organisationId).toBe(orgBId);
    expect(row.patientProfile?.organisationId).toBe(orgBId);
  });

  it('lists only the caller organisation\'s patients', async () => {
    const betaRes = await api()
      .get('/api/patients?limit=200')
      .set('Authorization', `Bearer ${betaDoctorToken}`);
    expect(betaRes.status).toBe(200);
    const betaIds = betaRes.body.data.patients.map((p: any) => p.id);
    expect(betaIds).toContain(betaPatientUserId);
    expect(betaIds).not.toContain(defaultPatientUserId);
    expect(betaIds).toEqual([betaPatientUserId]);

    const defaultRes = await api()
      .get('/api/patients?limit=500&search=Patient')
      .set('Authorization', `Bearer ${defaultDoctorToken}`);
    expect(defaultRes.status).toBe(200);
    const defaultIds = defaultRes.body.data.patients.map((p: any) => p.id);
    expect(defaultIds).not.toContain(betaPatientUserId);
  });

  it('returns 404 when reading a patient from another organisation by id', async () => {
    const crossFromDefault = await api()
      .get(`/api/patients/${betaPatientUserId}/overview`)
      .set('Authorization', `Bearer ${defaultDoctorToken}`);
    expect(crossFromDefault.status).toBe(404);

    const crossFromBeta = await api()
      .get(`/api/patients/${defaultPatientUserId}/overview`)
      .set('Authorization', `Bearer ${betaDoctorToken}`);
    expect(crossFromBeta.status).toBe(404);
  });

  it('keeps staff lists and appointments inside the organisation', async () => {
    const usersRes = await api().get('/api/users').set('Authorization', `Bearer ${betaAdminToken}`);
    expect(usersRes.status).toBe(200);
    const emails = (usersRes.body.data.users ?? usersRes.body.data).map((u: any) => u.email);
    expect(emails).toContain(betaAdminEmail);
    expect(emails).not.toContain('admin@emr.health');
    expect(emails).not.toContain('dr.smith@emr.health');

    const apptRes = await api().get('/api/appointments').set('Authorization', `Bearer ${betaAdminToken}`);
    expect(apptRes.status).toBe(200);
    const appointments = apptRes.body.data.appointments ?? apptRes.body.data;
    expect(appointments).toHaveLength(1);
    expect(appointments[0].patientId).toBe(betaPatientUserId);
  });

  it('cannot revoke another organisation\'s invite by id', async () => {
    const res = await api()
      .post(`/api/invites/${defaultInviteId}/revoke`)
      .set('Authorization', `Bearer ${betaAdminToken}`);
    expect(res.status).toBe(404);

    const stillPending = await prisma.invite.findUniqueOrThrow({ where: { id: defaultInviteId } });
    expect(stillPending.status).toBe('PENDING');
  });

  it('exposes the caller\'s own organisation and lets only its admin rename it', async () => {
    const betaOrg = await api().get('/api/organisation').set('Authorization', `Bearer ${betaAdminToken}`);
    expect(betaOrg.status).toBe(200);
    expect(betaOrg.body.data.organisation).toMatchObject({ id: orgBId, name: 'Beta Clinic' });

    const defaultOrg = await api().get('/api/organisation').set('Authorization', `Bearer ${defaultAdminToken}`);
    expect(defaultOrg.body.data.organisation.name).toBe('MediCore Clinic');

    const forbidden = await api()
      .patch('/api/organisation')
      .set('Authorization', `Bearer ${defaultDoctorToken}`)
      .send({ name: 'Hijacked Clinic' });
    expect(forbidden.status).toBe(403);

    const renamed = await api()
      .patch('/api/organisation')
      .set('Authorization', `Bearer ${betaAdminToken}`)
      .send({ name: 'Beta Clinic Renamed' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.organisation.name).toBe('Beta Clinic Renamed');

    const defaultOrgAfter = await api().get('/api/organisation').set('Authorization', `Bearer ${defaultAdminToken}`);
    expect(defaultOrgAfter.body.data.organisation.name).toBe('MediCore Clinic');
  });
});
