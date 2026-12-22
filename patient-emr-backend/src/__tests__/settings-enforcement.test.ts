import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { nextPatientId } from '../utils/patientId';

const api = () => request(app);
const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });
const ENFORCED_KEYS = ['appointmentDuration', 'maxPerDay', 'advanceBookingDays', 'sessionTimeout', 'maxLoginAttempts', 'allowDoctorBillingView', 'allowFrontDeskBillingView'];

describe('Admin settings are enforced by the backend', () => {
  const stamp = Date.now();
  const patientEmail = `settings.patient.${stamp}@emr.test`;
  const doctorEmail = `settings.doctor.${stamp}@emr.test`;
  const password = 'Strong#Pass123';
  let adminToken = '';
  let patientId = '';
  let doctorId = '';
  let patientToken = '';
  let originalSettings: Array<{ key: string; value: string; description: string | null; updatedBy: string | null }> = [];

  const putSettings = (body: Record<string, unknown>) =>
    api().put('/api/settings').set('Authorization', `Bearer ${adminToken}`).send(body);

  beforeAll(async () => {
    const adminLogin = await login('admin@emr.health', 'Admin@EMR2024!');
    if (adminLogin.status !== 200) throw new Error(`Admin login failed: ${adminLogin.status}`);
    adminToken = adminLogin.body.data.token;

    const hash = await bcrypt.hash(password, 10);
    const patient = await prisma.user.create({
      data: { email: patientEmail, password: hash, firstName: 'Settings', lastName: 'Patient', role: 'PATIENT', patientProfile: { create: { patientId: await nextPatientId() } } },
    });
    const doctor = await prisma.user.create({
      data: { email: doctorEmail, password: hash, firstName: 'Settings', lastName: 'Doctor', role: 'DOCTOR', doctorProfile: { create: {} } },
    });
    patientId = patient.id;
    doctorId = doctor.id;
    originalSettings = await prisma.systemSetting.findMany({
      where: { key: { in: ENFORCED_KEYS } },
      select: { key: true, value: true, description: true, updatedBy: true },
    });
  });

  afterAll(async () => {
    try {
      await prisma.systemSetting.deleteMany({ where: { key: { in: ENFORCED_KEYS } } });
      for (const s of originalSettings) {
        await prisma.systemSetting.create({ data: { key: s.key, value: s.value, description: s.description, updatedBy: s.updatedBy } });
      }
      await prisma.appointment.deleteMany({ where: { OR: [{ doctorId }, { patientId }] } });
      await prisma.session.deleteMany({ where: { userId: { in: [patientId, doctorId] } } });
      await prisma.patientProfile.deleteMany({ where: { userId: patientId } });
      await prisma.doctorProfile.deleteMany({ where: { userId: doctorId } });
      await prisma.user.deleteMany({ where: { id: { in: [patientId, doctorId] } } });
    } catch (e) {
      console.error('settings test cleanup error', e);
    }
  });

  test('only enforced settings are stored and values are range-checked', async () => {
    const get = await api().get('/api/settings').set('Authorization', `Bearer ${adminToken}`);
    expect(get.status).toBe(200);
    expect(Object.keys(get.body.data.settings).sort()).toEqual([...ENFORCED_KEYS].sort());

    expect((await putSettings({ sessionTimeout: 0 })).status).toBe(400);
    expect((await putSettings({ maxLoginAttempts: 999 })).status).toBe(400);
    expect((await putSettings({ appointmentDuration: 1 })).status).toBe(400);
    expect((await putSettings({ require2FA: true })).status).toBe(400);
    expect((await putSettings({ allowDoctorBillingView: 'yes' })).status).toBe(400);
    expect((await putSettings({ allowDoctorBillingView: 1 })).status).toBe(400);
    const toggled = await putSettings({ allowDoctorBillingView: true });
    expect(toggled.status).toBe(200);
    expect(toggled.body.data.settings.allowDoctorBillingView).toBe(true);
    expect((await putSettings({ allowDoctorBillingView: false })).status).toBe(200);
    expect((await putSettings({ allowFrontDeskBillingView: 'yes' })).status).toBe(400);
    expect((await putSettings({ allowFrontDeskBillingView: 1 })).status).toBe(400);
    const frontDeskToggle = await putSettings({ allowFrontDeskBillingView: true });
    expect(frontDeskToggle.status).toBe(200);
    expect(frontDeskToggle.body.data.settings.allowFrontDeskBillingView).toBe(true);
    expect((await putSettings({ allowFrontDeskBillingView: false })).status).toBe(200);
  });

  test('session timeout setting controls the new session expiry', async () => {
    const saved = await putSettings({ sessionTimeout: 15 });
    expect(saved.status).toBe(200);

    const before = Date.now();
    const res = await login(doctorEmail, password);
    expect(res.status).toBe(200);
    const minutes = (new Date(res.body.data.expiresAt).getTime() - before) / 60000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThan(16);
  });

  test('failed logins lock the account after maxLoginAttempts', async () => {
    expect((await putSettings({ maxLoginAttempts: 2 })).status).toBe(200);

    // One failure followed by a success resets the counter.
    expect((await login(patientEmail, 'wrong-password')).status).toBe(401);
    const good = await login(patientEmail, password);
    expect(good.status).toBe(200);
    patientToken = good.body.data.token;
    const afterSuccess = await prisma.user.findUniqueOrThrow({ where: { id: patientId } });
    expect(afterSuccess.failedLoginAttempts).toBe(0);
    expect(afterSuccess.lockedUntil).toBeNull();

    // Reaching the limit locks the account even for the correct password.
    expect((await login(patientEmail, 'wrong-password')).status).toBe(401);
    expect((await login(patientEmail, 'wrong-password')).status).toBe(429);
    const lockedLogin = await login(patientEmail, password);
    expect(lockedLogin.status).toBe(429);
    expect(lockedLogin.body.message).toMatch(/Try again in/i);

    // Once the lockout window passes, a correct password works again.
    await prisma.user.update({ where: { id: patientId }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    const unlocked = await login(patientEmail, password);
    expect(unlocked.status).toBe(200);
    patientToken = unlocked.body.data.token;
  });

  test('appointment duration, per-day cap and advance booking window are enforced', async () => {
    expect((await putSettings({ appointmentDuration: 45, maxPerDay: 1, advanceBookingDays: 7 })).status).toBe(200);

    const target = new Date();
    target.setDate(target.getDate() + 2);
    target.setHours(10, 0, 0, 0);

    const tooFar = new Date();
    tooFar.setDate(tooFar.getDate() + 20);
    tooFar.setHours(10, 0, 0, 0);
    const farDate = `${tooFar.getFullYear()}-${String(tooFar.getMonth() + 1).padStart(2, '0')}-${String(tooFar.getDate()).padStart(2, '0')}`;

    const farBooking = await api().post('/api/appointments').set('Authorization', `Bearer ${patientToken}`).send({ doctorId, scheduledAt: tooFar.toISOString() });
    expect(farBooking.status).toBe(400);
    expect(farBooking.body.message).toMatch(/7 days ahead/i);

    const farSlots = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${farDate}`).set('Authorization', `Bearer ${patientToken}`);
    expect(farSlots.status).toBe(400);

    const first = await api().post('/api/appointments').set('Authorization', `Bearer ${patientToken}`).send({ doctorId, scheduledAt: target.toISOString() });
    expect(first.status).toBe(201);
    expect(first.body.data.duration).toBe(45);

    const secondAt = new Date(target.getTime() + 60 * 60000);
    const second = await api().post('/api/appointments').set('Authorization', `Bearer ${patientToken}`).send({ doctorId, scheduledAt: secondAt.toISOString() });
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/fully booked/i);

    const targetDate = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    const slots = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${targetDate}`).set('Authorization', `Bearer ${patientToken}`);
    expect(slots.status).toBe(200);
    expect(slots.body.data.slots.length).toBeGreaterThan(0);
    expect(slots.body.data.slots.every((s: { available: boolean }) => s.available === false)).toBe(true);
  });
});
