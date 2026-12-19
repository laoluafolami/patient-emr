import request from 'supertest';
import fs from 'fs';
import app from '../app';
import prisma from '../lib/prisma';
import { resolveLabFilePath } from '../lib/labUploads';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.token as string;
};

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Front desk check-in, triage, consultation and lab workflow', () => {
  const tokens: Record<string, string> = {};
  let doctorId = '';
  let doctorProfileId = '';
  let otherDoctorToken = '';
  let otherDoctorId = '';
  const createdVisitIds: string[] = [];
  let createdPatientId = '';
  const createdAppointmentIds: string[] = [];
  let uploadedStoredFile = '';

  beforeAll(async () => {
    tokens.admin = await login('admin@emr.health', 'Admin@EMR2024!');
    tokens.frontdesk = await login('frontdesk@emr.health', 'FrontDesk@EMR2024!');
    tokens.nurse = await login('nurse.johnson@emr.health', 'Nurse@EMR2024!');
    tokens.labtech = await login('labtech@emr.health', 'LabTech@EMR2024!');
    tokens.doctor = await login('dr.smith@emr.health', 'Doctor@EMR2024!');
    tokens.patient = await login('patient.doe@example.com', 'Patient@EMR2024!');
    otherDoctorToken = await login('dr.lee@emr.health', 'Doctor@EMR2024!');

    const doctor = await prisma.user.findUniqueOrThrow({
      where: { email: 'dr.smith@emr.health' },
      include: { doctorProfile: true },
    });
    doctorId = doctor.id;
    doctorProfileId = doctor.doctorProfile!.id;
    const otherDoctor = await prisma.user.findUniqueOrThrow({ where: { email: 'dr.lee@emr.health' } });
    otherDoctorId = otherDoctor.id;
  });

  afterAll(async () => {
    try {
      if (uploadedStoredFile) {
        const p = resolveLabFilePath(uploadedStoredFile);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
      const visits = await prisma.visit.findMany({ where: { patientId: createdPatientId }, select: { id: true } });
      const visitIds = visits.map((v) => v.id);
      const orders = await prisma.labOrder.findMany({ where: { patientProfile: { userId: createdPatientId } }, select: { id: true } });
      const orderIds = orders.map((o) => o.id);
      await prisma.labResult.deleteMany({ where: { OR: [{ labOrderId: { in: orderIds } }, { patientProfile: { userId: createdPatientId } }] } });
      if (orderIds.length) await prisma.labOrder.deleteMany({ where: { id: { in: orderIds } } });
      if (visitIds.length) {
        await prisma.consultation.deleteMany({ where: { visitId: { in: visitIds } } });
        await prisma.vitalSign.deleteMany({ where: { visitId: { in: visitIds } } });
        await prisma.visit.deleteMany({ where: { id: { in: visitIds } } });
      }
      await prisma.activityLog.deleteMany({ where: { userId: createdPatientId } });
      await prisma.patientProfile.deleteMany({ where: { userId: createdPatientId } });
      await prisma.user.deleteMany({ where: { id: createdPatientId } });
      if (createdAppointmentIds.length) {
        await prisma.visit.deleteMany({ where: { appointmentId: { in: createdAppointmentIds } } });
        await prisma.appointment.deleteMany({ where: { id: { in: createdAppointmentIds } } });
      }
      await prisma.session.deleteMany({ where: { user: { email: { in: ['frontdesk@emr.health', 'labtech@emr.health'] } } } });
    } catch (e) {
      // Cleanup failures should not mask test results, but surface them in output.
      console.error('cleanup error', e);
    }
    await prisma.$disconnect();
  });

  let visitId = '';
  let orderId = '';
  let resultIds: string[] = [];

  it('registers a walk-in patient with HMO at the front desk and opens a WAITING visit', async () => {
    const res = await api()
      .post('/api/visits/patients')
      .set(auth(tokens.frontdesk))
      .send({
        firstName: 'Ada',
        lastName: 'WorkflowTest',
        phone: '08030000001',
        dateOfBirth: '1992-06-15',
        hmoProvider: 'Hygeia HMO',
        hmoPlan: 'Gold',
        hmoMemberId: 'HYG-99881',
        reason: 'Fever and headache',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.visit.status).toBe('WAITING');
    expect(res.body.data.patient.patientProfile.hmoProvider).toBe('Hygeia HMO');
    expect(res.body.data.patient.patientProfile.hmoMemberId).toBe('HYG-99881');
    createdPatientId = res.body.data.patient.id;
    visitId = res.body.data.visit.id;
    createdVisitIds.push(visitId);
  });

  it('validates registration input', async () => {
    const missing = await api().post('/api/visits/patients').set(auth(tokens.frontdesk)).send({ firstName: 'Only' });
    expect(missing.status).toBe(400);
    const badEmail = await api()
      .post('/api/visits/patients')
      .set(auth(tokens.frontdesk))
      .send({ firstName: 'Bad', lastName: 'Email', email: 'not-an-email' });
    expect(badEmail.status).toBe(400);
    const futureDob = await api()
      .post('/api/visits/patients')
      .set(auth(tokens.frontdesk))
      .send({ firstName: 'Future', lastName: 'Baby', dateOfBirth: '2999-01-01' });
    expect(futureDob.status).toBe(400);
  });

  it('rejects registration by roles without reception rights', async () => {
    const res = await api().post('/api/visits/patients').set(auth(tokens.patient)).send({ firstName: 'X', lastName: 'Y' });
    expect(res.status).toBe(403);
    const lab = await api().post('/api/visits/patients').set(auth(tokens.labtech)).send({ firstName: 'X', lastName: 'Y' });
    expect(lab.status).toBe(403);
  });

  it('lists today\'s queue for reception and blocks unrelated patients', async () => {
    const res = await api().get('/api/visits').set(auth(tokens.frontdesk));
    expect(res.status).toBe(200);
    expect(res.body.data.visits.some((v: any) => v.id === visitId)).toBe(true);

    const other = await api().get(`/api/visits/${visitId}`).set(auth(tokens.patient));
    expect(other.status).toBe(403);

    const doctorView = await api().get('/api/visits').set(auth(tokens.doctor));
    expect(doctorView.status).toBe(200);
    expect(doctorView.body.data.visits.some((v: any) => v.id === visitId)).toBe(false);
  });

  it('only allows nursing staff to record vitals, with range validation', async () => {
    const patientTriage = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.patient)).send({ temperature: 37 });
    expect(patientTriage.status).toBe(403);
    const frontDeskTriage = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.frontdesk)).send({ temperature: 37 });
    expect(frontDeskTriage.status).toBe(403);

    const badTemp = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.nurse)).send({ temperature: 100 });
    expect(badTemp.status).toBe(400);
    const empty = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.nurse)).send({});
    expect(empty.status).toBe(400);
    const badBP = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.nurse)).send({ systolicBP: 100, diastolicBP: 120 });
    expect(badBP.status).toBe(400);
  });

  it('records vitals and advances the visit to TRIAGED (once only)', async () => {
    const res = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.nurse)).send({
      temperature: 38.4,
      systolicBP: 120,
      diastolicBP: 80,
      heartRate: 96,
      oxygenSaturation: 97,
      weight: 64.5,
      notes: 'Febrile, alert',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.visit.status).toBe('TRIAGED');
    expect(res.body.data.visit.vitalSigns[0].temperature).toBe(38.4);

    const again = await api().post(`/api/visits/${visitId}/triage`).set(auth(tokens.nurse)).send({ temperature: 37 });
    expect(again.status).toBe(409);
  });

  it('assigns a doctor only after triage and directs the patient', async () => {
    // A fresh walk-in (not yet triaged) cannot be assigned.
    const walkin = await api().post('/api/visits/patients').set(auth(tokens.frontdesk)).send({
      firstName: 'Second',
      lastName: 'WorkflowTest',
      reason: 'Review',
    });
    expect(walkin.status).toBe(201);
    createdVisitIds.push(walkin.body.data.visit.id);
    // Reuse main patient record by cleaning this extra later: track it
    const extraPatientId = walkin.body.data.patient.id;
    const early = await api().post(`/api/visits/${walkin.body.data.visit.id}/assign`).set(auth(tokens.frontdesk)).send({ doctorId });
    expect(early.status).toBe(409);

    // Assign on the triaged visit.
    const doctorRoleBlocked = await api().post(`/api/visits/${visitId}/assign`).set(auth(tokens.nurse)).send({ doctorId: 'nope' });
    expect([403, 404]).toContain(doctorRoleBlocked.status);
    const notADoctor = await api().post(`/api/visits/${visitId}/assign`).set(auth(tokens.frontdesk)).send({ doctorId: createdPatientId });
    expect(notADoctor.status).toBe(404);

    const res = await api().post(`/api/visits/${visitId}/assign`).set(auth(tokens.frontdesk)).send({ doctorId });
    expect(res.status).toBe(200);
    expect(res.body.data.visit.status).toBe('ASSIGNED');
    expect(res.body.data.visit.doctorId).toBe(doctorId);

    const twice = await api().post(`/api/visits/${visitId}/assign`).set(auth(tokens.frontdesk)).send({ doctorId });
    expect(twice.status).toBe(409);

    // Cleanup the extra untriaged walk-in immediately.
    await prisma.visit.delete({ where: { id: walkin.body.data.visit.id } });
    await prisma.activityLog.deleteMany({ where: { userId: extraPatientId } });
    await prisma.patientProfile.deleteMany({ where: { userId: extraPatientId } });
    await prisma.user.delete({ where: { id: extraPatientId } });
  });

  it('lets only the assigned doctor start the consultation', async () => {
    const other = await api().post(`/api/visits/${visitId}/start`).set(auth(otherDoctorToken));
    expect(other.status).toBe(403);
    const frontdesk = await api().post(`/api/visits/${visitId}/start`).set(auth(tokens.frontdesk));
    expect(frontdesk.status).toBe(403);

    const res = await api().post(`/api/visits/${visitId}/start`).set(auth(tokens.doctor));
    expect(res.status).toBe(201);
    expect(res.body.data.visit.status).toBe('IN_CONSULTATION');
  });

  it('lets the doctor order lab tests for the visit', async () => {
    const noTests = await api().post('/api/lab-orders').set(auth(tokens.doctor)).send({ visitId, tests: [] });
    expect(noTests.status).toBe(400);

    const labTechBlocked = await api().post('/api/lab-orders').set(auth(tokens.labtech)).send({ visitId, tests: ['FBC'] });
    expect(labTechBlocked.status).toBe(403);

    const otherDoctor = await api().post('/api/lab-orders').set(auth(otherDoctorToken)).send({ visitId, tests: ['FBC'] });
    expect(otherDoctor.status).toBe(403);

    const res = await api().post('/api/lab-orders').set(auth(tokens.doctor)).send({
      visitId,
      tests: ['Full Blood Count', 'Malaria Parasite', 'full blood count'],
      clinicalNotes: 'Rule out malaria and anaemia',
      sampleType: 'Venous blood',
    });
    expect(res.status).toBe(201);
    const order = res.body.data.order;
    orderId = order.id;
    expect(order.status).toBe('ORDERED');
    expect(order.results.map((r: any) => r.testName)).toEqual(['Full Blood Count', 'Malaria Parasite']);
    resultIds = order.results.map((r: any) => r.id);

    const visit = await prisma.visit.findUniqueOrThrow({ where: { id: visitId } });
    expect(visit.status).toBe('IN_LAB');
  });

  it('requires sample collection before lab results can be entered', async () => {
    const early = await api()
      .patch(`/api/lab-orders/results/${resultIds[0]}`)
      .set(auth(tokens.labtech))
      .send({ results: 'Hb 11.2 g/dL' });
    expect(early.status).toBe(409);

    const doctorBlocked = await api().post(`/api/lab-orders/${orderId}/sample`).set(auth(tokens.doctor)).send({});
    expect(doctorBlocked.status).toBe(403);

    const collected = await api().post(`/api/lab-orders/${orderId}/sample`).set(auth(tokens.labtech)).send({ sampleType: 'Venous blood (EDTA)' });
    expect(collected.status).toBe(200);
    expect(collected.body.data.order.status).toBe('SAMPLE_COLLECTED');
    expect(collected.body.data.order.sampleCollectedById).toBeTruthy();

    const again = await api().post(`/api/lab-orders/${orderId}/sample`).set(auth(tokens.labtech)).send({});
    expect(again.status).toBe(409);
  });

  it('enters results, marks the order RESULT_READY and notifies the doctor via visit state', async () => {
    const first = await api()
      .patch(`/api/lab-orders/results/${resultIds[0]}`)
      .set(auth(tokens.labtech))
      .send({ results: 'Hb 11.2 g/dL, WBC 6.8 x10^9/L, Platelets 240 x10^9/L', notes: 'Mild anaemia' });
    expect(first.status).toBe(200);
    expect(first.body.data.order.status).toBe('SAMPLE_COLLECTED');

    const emptyResult = await api().patch(`/api/lab-orders/results/${resultIds[1]}`).set(auth(tokens.labtech)).send({ results: '   ' });
    expect(emptyResult.status).toBe(400);

    const pdf = Buffer.from('%PDF-1.4\n% test lab report\n');
    const second = await api()
      .patch(`/api/lab-orders/results/${resultIds[1]}`)
      .set(auth(tokens.labtech))
      .attach('file', pdf, { filename: 'malaria-report.pdf', contentType: 'application/pdf' })
      .field('results', 'Malaria parasite: Negative')
      .field('notes', 'No parasites seen on thick film');
    expect(second.status).toBe(200);
    expect(second.body.data.order.status).toBe('RESULT_READY');
    const withFile = second.body.data.order.results.find((r: any) => r.id === resultIds[1]);
    expect(withFile.fileUrl).toBeTruthy();
    expect(withFile.attachmentName).toBe('malaria-report.pdf');
    uploadedStoredFile = withFile.fileUrl;

    const visit = await prisma.visit.findUniqueOrThrow({ where: { id: visitId } });
    expect(visit.status).toBe('AWAITING_REVIEW');
  });

  it('refuses a visit completion while results await review', async () => {
    const res = await api().post(`/api/visits/${visitId}/complete`).set(auth(tokens.doctor)).send({ diagnosis: 'Malaria' });
    expect(res.status).toBe(409);

    // Signing the consultation directly must not bypass the lab review gate.
    const consultation = await prisma.consultation.findUniqueOrThrow({ where: { visitId: visitId } });
    const sign = await api().patch(`/api/consultations/${consultation.id}`).set(auth(tokens.doctor)).send({ status: 'completed' });
    expect(sign.status).toBe(409);
    const after = await prisma.visit.findUniqueOrThrow({ where: { id: visitId } });
    expect(after.status).not.toBe('COMPLETED');
    const consultAfter = await prisma.consultation.findUniqueOrThrow({ where: { id: consultation.id } });
    expect(consultAfter.status).toBe('in_progress');
  });

  it('accepts a rejected upload type without crashing', async () => {
    const res = await api()
      .patch(`/api/lab-orders/results/${resultIds[0]}`)
      .set(auth(tokens.labtech))
      .attach('file', Buffer.from('not a pdf'), { filename: 'evil.exe', contentType: 'application/x-msdownload' })
      .field('results', 'still a string');
    expect(res.status).toBe(400);

    const tooLarge = await api()
      .patch(`/api/lab-orders/results/${resultIds[0]}`)
      .set(auth(tokens.labtech))
      .attach('file', Buffer.alloc(11 * 1024 * 1024, 1), { filename: 'huge.pdf', contentType: 'application/pdf' })
      .field('results', 'x');
    expect(tooLarge.status).toBe(413);
  });

  it('lets only the ordering doctor review the results', async () => {
    const other = await api().post(`/api/lab-orders/${orderId}/review`).set(auth(otherDoctorToken)).send({});
    expect(other.status).toBe(403);
    const labtech = await api().post(`/api/lab-orders/${orderId}/review`).set(auth(tokens.labtech)).send({});
    expect(labtech.status).toBe(403);

    const res = await api().post(`/api/lab-orders/${orderId}/review`).set(auth(tokens.doctor)).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('REVIEWED');
    expect(res.body.data.order.results.every((r: any) => r.status === 'REVIEWED')).toBe(true);

    const visit = await prisma.visit.findUniqueOrThrow({ where: { id: visitId } });
    expect(visit.status).toBe('IN_CONSULTATION');

    const again = await api().post(`/api/lab-orders/${orderId}/review`).set(auth(tokens.doctor)).send({});
    expect(again.status).toBe(409);
  });

  it('serves uploaded reports only to authorised users', async () => {
    const unauth = await api().get(`/api/lab-orders/results/${resultIds[1]}/file`);
    expect(unauth.status).toBe(401);

    const patient = await api().get(`/api/lab-orders/results/${resultIds[1]}/file`).set(auth(tokens.patient));
    expect(patient.status).toBe(403);

    const otherDoctor = await api().get(`/api/lab-orders/results/${resultIds[1]}/file`).set(auth(otherDoctorToken));
    expect(otherDoctor.status).toBe(403);

    const frontdesk = await api().get(`/api/lab-orders/results/${resultIds[1]}/file`).set(auth(tokens.frontdesk));
    expect(frontdesk.status).toBe(403);

    const doctor = await api().get(`/api/lab-orders/results/${resultIds[1]}/file`).set(auth(tokens.doctor));
    expect(doctor.status).toBe(200);
    expect(doctor.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(doctor.body).toString()).toContain('%PDF-1.4');

    const lab = await api().get(`/api/lab-orders/results/${resultIds[1]}/file`).set(auth(tokens.labtech));
    expect(lab.status).toBe(200);
  });

  it('completes the visit after the doctor reviews results with the patient', async () => {
    const otherDoctor = await api().post(`/api/visits/${visitId}/complete`).set(auth(otherDoctorToken)).send({ diagnosis: 'x' });
    expect(otherDoctor.status).toBe(403);

    const res = await api().post(`/api/visits/${visitId}/complete`).set(auth(tokens.doctor)).send({
      diagnosis: 'Mild anaemia; malaria negative',
      notes: 'Reviewed results with patient. Oral iron commenced.',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.visit.status).toBe('COMPLETED');
    expect(res.body.data.consultation.status).toBe('completed');
    expect(res.body.data.consultation.diagnosis).toBe('Mild anaemia; malaria negative');

    const cancel = await api().post(`/api/visits/${visitId}/cancel`).set(auth(tokens.frontdesk)).send({ reason: 'test' });
    expect(cancel.status).toBe(409);
  });

  it('checks in a booked appointment, blocks duplicates and restores it on cancel', async () => {
    const patient = await prisma.user.findUniqueOrThrow({
      where: { email: 'patient.doe@example.com' },
      include: { patientProfile: true },
    });
    // Ensure the demo patient has no lingering active visit today.
    await prisma.visit.updateMany({
      where: { patientId: patient.id, status: { in: ['WAITING', 'TRIAGED', 'ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW'] } },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'test setup' },
    });

    const appt = await prisma.appointment.create({
      data: {
        patientId: patient.id,
        doctorId,
        scheduledAt: new Date(),
        duration: 20,
        status: 'CONFIRMED',
        reason: 'Workflow appointment test',
      },
    });
    createdAppointmentIds.push(appt.id);

    const wrongPatient = await api()
      .post('/api/visits')
      .set(auth(tokens.frontdesk))
      .send({ patientId: createdPatientId, appointmentId: appt.id });
    expect(wrongPatient.status).toBe(400);

    const ok = await api().post('/api/visits').set(auth(tokens.frontdesk)).send({ patientId: patient.id, appointmentId: appt.id });
    expect(ok.status).toBe(201);
    expect(ok.body.data.visit.status).toBe('WAITING');
    expect(ok.body.data.visit.appointmentId).toBe(appt.id);
    const visitId2 = ok.body.data.visit.id;

    const apptAfter = await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } });
    expect(apptAfter.status).toBe('CHECKED_IN');

    const duplicate = await api().post('/api/visits').set(auth(tokens.frontdesk)).send({ patientId: patient.id });
    expect(duplicate.status).toBe(409);

    const cancelled = await api().post(`/api/visits/${visitId2}/cancel`).set(auth(tokens.frontdesk)).send({ reason: 'Patient left' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.visit.status).toBe('CANCELLED');
    const apptRestored = await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } });
    expect(apptRestored.status).toBe('CONFIRMED');

    const walkin = await api().post('/api/visits').set(auth(tokens.frontdesk)).send({ patientId: patient.id, reason: 'Walk-in review' });
    expect(walkin.status).toBe(201);
    await api().post(`/api/visits/${walkin.body.data.visit.id}/cancel`).set(auth(tokens.frontdesk)).send({ reason: 'Wrap up' });
  });

  it('lets reception search existing patients but not patients or lab staff', async () => {
    const res = await api().get('/api/visits/patients/search?q=ada').set(auth(tokens.frontdesk));
    expect(res.status).toBe(200);
    expect(res.body.data.patients.some((p: any) => p.id === createdPatientId)).toBe(true);

    const shortQuery = await api().get('/api/visits/patients/search?q=a').set(auth(tokens.frontdesk));
    expect(shortQuery.status).toBe(200);
    expect(shortQuery.body.data.patients).toEqual([]);

    const patientBlocked = await api().get('/api/visits/patients/search?q=ada').set(auth(tokens.patient));
    expect(patientBlocked.status).toBe(403);
    const labBlocked = await api().get('/api/visits/patients/search?q=ada').set(auth(tokens.labtech));
    expect(labBlocked.status).toBe(403);
  });

  it('rejects malformed visit payloads without crashing', async () => {
    const badDate = await api().get('/api/visits?date=2026-13-45').set(auth(tokens.frontdesk));
    expect(badDate.status).toBe(400);
    const badStatus = await api().get('/api/visits?status=NOPE').set(auth(tokens.frontdesk));
    expect(badStatus.status).toBe(400);

    const patient = await prisma.user.findUniqueOrThrow({ where: { email: 'patient.doe@example.com' } });
    const walkin = await api().post('/api/visits').set(auth(tokens.frontdesk)).send({ patientId: patient.id, reason: 'Malformed payload test' });
    expect(walkin.status).toBe(201);
    const freshVisitId = walkin.body.data.visit.id;

    const badTriage = await api().post(`/api/visits/${freshVisitId}/triage`).set(auth(tokens.nurse)).send({ temperature: 'hot' });
    expect(badTriage.status).toBe(400);
    const badAssign = await api().post(`/api/visits/${freshVisitId}/assign`).set(auth(tokens.frontdesk)).send({});
    expect(badAssign.status).toBe(400);
    const missingVisit = await api().get('/api/visits/does-not-exist').set(auth(tokens.admin));
    expect(missingVisit.status).toBe(404);

    await api().post(`/api/visits/${freshVisitId}/cancel`).set(auth(tokens.frontdesk)).send({ reason: 'Wrap up' });
  });
  it('binds a consultation to the doctor\'s active visit and refuses one without a visit', async () => {
    const patient = await prisma.user.findUniqueOrThrow({ where: { email: 'patient.doe@example.com' } });

    // Clear any visit this patient currently has with Dr. Smith so the refusal path is deterministic.
    await prisma.visit.updateMany({
      where: { patientId: patient.id, doctorId, status: { in: ['ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW'] } },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Consult binding test reset' },
    });

    // Without an active visit the doctor cannot create a free-floating consultation.
    const orphan = await api().post('/api/consultations').set(auth(tokens.doctor)).send({ patientId: patient.id, chiefComplaint: 'Should not stick' });
    expect(orphan.status).toBe(409);
    const orphans = await prisma.consultation.findMany({ where: { patientProfile: { userId: patient.id }, visitId: null, chiefComplaint: 'Should not stick' } });
    expect(orphans).toHaveLength(0);

    // A visit checked in, triaged and assigned to the doctor becomes the home of the consultation.
    const walkin = await api().post('/api/visits').set(auth(tokens.frontdesk)).send({ patientId: patient.id, reason: 'Consult binding test' });
    expect(walkin.status).toBe(201);
    const freshVisitId = walkin.body.data.visit.id;
    const triage = await api().post(`/api/visits/${freshVisitId}/triage`).set(auth(tokens.nurse)).send({ temperature: 36.8 });
    expect(triage.status).toBe(201);
    const assign = await api().post(`/api/visits/${freshVisitId}/assign`).set(auth(tokens.frontdesk)).send({ doctorId });
    expect(assign.status).toBe(200);

    const created = await api().post('/api/consultations').set(auth(tokens.doctor)).send({ patientId: patient.id, chiefComplaint: 'Consult binding test' });
    expect(created.status).toBe(201);
    expect(created.body.data.consultation.visitId).toBe(freshVisitId);

    // A second attempt reuses the same consultation instead of duplicating it.
    const duplicate = await api().post('/api/consultations').set(auth(tokens.doctor)).send({ patientId: patient.id, chiefComplaint: 'Again' });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.data.consultation.id).toBe(created.body.data.consultation.id);

    await prisma.consultation.delete({ where: { id: created.body.data.consultation.id } });
    await api().post(`/api/visits/${freshVisitId}/cancel`).set(auth(tokens.frontdesk)).send({ reason: 'Wrap up' });
  });

});
