import request from 'supertest';
import http from 'http';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { nextPatientId } from '../utils/patientId';
import { setEmailSenderForTests, resetEmailSender, EmailMessage } from '../utils/notifications';
import { closeAllStreams } from '../lib/realtime';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
};

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const dayAt = (offset: number, hour = 10, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hour, minute, 0, 0);
  return d;
};

describe('Notifications (in-app + email) and realtime delivery', () => {
  const runId = Date.now().toString(36);
  const password = 'Strong#Pass123';
  const tokens: Record<string, string> = {};
  const emails: EmailMessage[] = [];
  let doctorId = '';
  let patientA = '';
  let patientB = '';

  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    setEmailSenderForTests(async (message) => {
      emails.push(message);
    });

    const hash = await bcrypt.hash(password, 10);
    const doctor = await prisma.user.create({
      data: { email: `notify.doctor.${runId}@emr.test`, password: hash, firstName: 'Notify', lastName: 'Doctor', role: 'DOCTOR', doctorProfile: { create: {} } },
    });
    const a = await prisma.user.create({
      data: { email: `notify.a.${runId}@emr.test`, password: hash, firstName: 'Notify', lastName: 'Alpha', role: 'PATIENT', patientProfile: { create: { patientId: await nextPatientId() } } },
    });
    const b = await prisma.user.create({
      data: { email: `notify.b.${runId}@emr.test`, password: hash, firstName: 'Notify', lastName: 'Beta', role: 'PATIENT', patientProfile: { create: { patientId: await nextPatientId() } } },
    });
    doctorId = doctor.id;
    patientA = a.id;
    patientB = b.id;
    tokens.doctor = await login(doctor.email, password);
    tokens.patientA = await login(a.email, password);
    tokens.patientB = await login(b.email, password);
  });

  afterAll(async () => {
    resetEmailSender();
    closeAllStreams();
    try {
      const userIds = [doctorId, patientA, patientB];
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.message.deleteMany({ where: { OR: [{ senderId: { in: userIds } }, { receiverId: { in: userIds } }] } });
      await prisma.waitlistEntry.deleteMany({ where: { patientId: { in: userIds } } });
      await prisma.appointment.deleteMany({ where: { OR: [{ patientId: { in: userIds } }, { doctorId: doctorId }] } });
      await prisma.doctorLeave.deleteMany({ where: { doctorId: doctorId } });
      const appointments = await prisma.appointment.findMany({ where: { patientId: { in: userIds } }, select: { id: true } });
      const messages = await prisma.message.findMany({ where: { senderId: { in: userIds } }, select: { id: true } });
      await prisma.activityLog.deleteMany({
        where: { resourceId: { in: [...appointments.map((x) => x.id), ...messages.map((x) => x.id)] } },
      });
      await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.patientProfile.deleteMany({ where: { userId: { in: [patientA, patientB] } } });
      await prisma.doctorProfile.deleteMany({ where: { userId: doctorId } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } catch (e) {
      console.error('notifications test cleanup error', e);
    }
  });

  test('booking creates in-app notifications and an email for the doctor', async () => {
    emails.length = 0;
    const slot = dayAt(3, 10, 0);

    const booked = await api().post('/api/appointments').set(auth('patientA')).send({
      doctorId,
      scheduledAt: slot.toISOString(),
      reason: 'Notification test',
    });
    expect(booked.status).toBe(201);

    const doctorList = await api().get('/api/notifications').set(auth('doctor'));
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.data.unreadCount).toBeGreaterThanOrEqual(1);
    const forDoctor = doctorList.body.data.notifications.find((n: any) => n.type === 'APPOINTMENT_BOOKED' && n.refId === booked.body.data.id);
    expect(forDoctor).toBeTruthy();
    expect(forDoctor.title).toMatch(/Notify Alpha/);
    expect(forDoctor.link).toBe('/doctor/schedule');
    expect(forDoctor.isRead).toBe(false);

    // The patient who booked gets an in-app confirmation as well.
    const patientList = await api().get('/api/notifications').set(auth('patientA'));
    expect(patientList.body.data.notifications.some((n: any) => n.type === 'APPOINTMENT_BOOKED' && n.refId === booked.body.data.id && n.link === '/patient/appointments')).toBe(true);

    // Doctor email captured by the test sender.
    const email = emails.find((m) => m.subject.includes('New appointment'));
    expect(email).toBeTruthy();
    expect(email!.to).toMatch(new RegExp(`notify.doctor.${runId}@emr.test`));
    expect(email!.text).toMatch(/Notify Alpha/);
  });

  test('reschedule, cancel, read state and ownership checks', async () => {
    const slot = dayAt(3, 10, 30);
    const booked = await api().post('/api/appointments').set(auth('patientA')).send({
      doctorId,
      scheduledAt: slot.toISOString(),
      reason: 'Reschedule test',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id;

    // Doctor moves it to another time: patient is told, doctor is not (they did it).
    const newSlot = dayAt(3, 11, 0);
    const moved = await api().post(`/api/appointments/${appointmentId}/reschedule`).set(auth('doctor')).send({ scheduledAt: newSlot.toISOString(), doctorId });
    expect(moved.status).toBe(200);

    const patientNotes = await api().get('/api/notifications?limit=100').set(auth('patientA'));
    const rescheduled = patientNotes.body.data.notifications.find((n: any) => n.type === 'APPOINTMENT_RESCHEDULED' && n.refId === appointmentId);
    expect(rescheduled).toBeTruthy();
    const doctorBefore = await prisma.notification.count({ where: { userId: doctorId, type: 'APPOINTMENT_RESCHEDULED', refId: appointmentId } });
    expect(doctorBefore).toBe(0);

    // Doctor cancels: patient gets a cancellation notification with the reason.
    const cancelled = await api().delete(`/api/appointments/${appointmentId}`).set(auth('doctor')).send({ reason: 'Clinic closed' });
    expect(cancelled.status).toBe(200);
    const patientAfter = await api().get('/api/notifications?limit=100').set(auth('patientA'));
    const cancelNote = patientAfter.body.data.notifications.find((n: any) => n.type === 'APPOINTMENT_CANCELLED' && n.refId === appointmentId);
    expect(cancelNote).toBeTruthy();
    expect(cancelNote.body).toMatch(/Clinic closed/);

    // One user cannot read or delete another user's notification.
    const forbiddenRead = await api().patch(`/api/notifications/${cancelNote.id}/read`).set(auth('doctor'));
    expect(forbiddenRead.status).toBe(403);
    const forbiddenDelete = await api().delete(`/api/notifications/${cancelNote.id}`).set(auth('doctor'));
    expect(forbiddenDelete.status).toBe(403);

    const before = patientAfter.body.data.unreadCount;
    const read = await api().patch(`/api/notifications/${cancelNote.id}/read`).set(auth('patientA'));
    expect(read.status).toBe(200);
    expect(read.body.data.notification.isRead).toBe(true);
    const countAfterOne = await api().get('/api/notifications/unread-count').set(auth('patientA'));
    expect(countAfterOne.body.data.unreadCount).toBe(before - 1);

    const readAll = await api().patch('/api/notifications/read-all').set(auth('patientA'));
    expect(readAll.status).toBe(200);
    const countAfterAll = await api().get('/api/notifications/unread-count').set(auth('patientA'));
    expect(countAfterAll.body.data.unreadCount).toBe(0);

    const dismissed = await api().delete(`/api/notifications/${cancelNote.id}`).set(auth('patientA'));
    expect(dismissed.status).toBe(200);
    const gone = await api().get('/api/notifications?limit=100').set(auth('patientA'));
    expect(gone.body.data.notifications.some((n: any) => n.id === cancelNote.id)).toBe(false);
  });

  test('messages create a notification, are delivered live over SSE, and reading the message clears the bell', async () => {
    emails.length = 0;
    const server = app.listen(0);
    try {
      const port = (server.address() as any).port as number;
      const received: string[] = [];
      // EventSource auth: exchange the session for a short-lived, stream-only ticket.
      const ticketRes = await api().post('/api/notifications/stream-ticket').set(auth('doctor'));
      expect(ticketRes.status).toBe(200);
      const streamTicket = ticketRes.body.data.ticket as string;
      expect(typeof streamTicket).toBe('string');
      const req = http.get(
        `http://127.0.0.1:${port}/api/notifications/stream?ticket=${encodeURIComponent(streamTicket)}`,
        { headers: { Accept: 'text/event-stream' } }
      );
      await new Promise<void>((resolve, reject) => {
        req.on('response', (res) => {
          expect(res.statusCode).toBe(200);
          expect(res.headers['content-type']).toMatch(/text\/event-stream/);
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => received.push(chunk));
          resolve();
        });
        req.on('error', reject);
      });
      // Invalid tickets are refused before a stream is opened.
      const bad = await new Promise<number>((resolve) => {
        http.get(`http://127.0.0.1:${port}/api/notifications/stream?ticket=not-a-ticket`, (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        });
      });
      expect(bad).toBe(401);
      // The raw session JWT is no longer accepted in the query string (it would leak into logs).
      const rawJwt = await new Promise<number>((resolve) => {
        http.get(`http://127.0.0.1:${port}/api/notifications/stream?token=${encodeURIComponent(tokens.doctor)}`, (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        });
      });
      expect(rawJwt).toBe(401);
      // Tickets require an authenticated session to obtain.
      const anonymousTicket = await api().post('/api/notifications/stream-ticket');
      expect(anonymousTicket.status).toBe(401);

      const sent = await api().post('/api/messages').set(auth('patientA')).send({
        receiverId: doctorId,
        subject: 'Lab question',
        content: 'Hello doctor, should I fast before the blood test?',
      });
      expect(sent.status).toBe(201);
      const messageId = sent.body.data.message.id;

      // Give the stream a moment to flush the chunks.
      await new Promise((r) => setTimeout(r, 150));
      const live = received.join('');
      expect(live).toMatch(/event: message/);
      expect(live).toMatch(/event: notification/);
      expect(live).toMatch(/Hello doctor, should I fast before the blood test\?/);

      const inbox = await api().get('/api/notifications?limit=50').set(auth('doctor'));
      const note = inbox.body.data.notifications.find((n: any) => n.type === 'NEW_MESSAGE' && n.refId === messageId);
      expect(note).toBeTruthy();
      expect(note.link).toBe('/doctor/messages');
      expect(note.title).toMatch(/Notify Alpha/);
      expect(inbox.body.data.unreadCount).toBeGreaterThanOrEqual(1);

      // Realtime message push is not emailed (in-app only).
      expect(emails.length).toBe(0);

      // Doctor reads the message: the matching bell notification is resolved too.
      const readMsg = await api().patch(`/api/messages/${messageId}/read`).set(auth('doctor'));
      expect(readMsg.status).toBe(200);
      const after = await api().get('/api/notifications?limit=50').set(auth('doctor'));
      const resolved = after.body.data.notifications.find((n: any) => n.id === note.id);
      expect(resolved.isRead).toBe(true);

      req.destroy();
    } finally {
      closeAllStreams();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('doctor leave cancels conflicting appointments, notifies the patient and offers the freed slot to the waitlist', async () => {
    emails.length = 0;
    const day = dayAt(6, 10, 0);
    const booked = await api().post('/api/appointments').set(auth('patientA')).send({
      doctorId,
      scheduledAt: day.toISOString(),
      reason: 'Leave conflict test',
    });
    expect(booked.status).toBe(201);

    const waitlisted = await api().post('/api/scheduling/waitlist').set(auth('patientB')).send({
      doctorId,
      preferredDate: dayKey(day),
      reason: 'Would like an earlier slot',
    });
    expect(waitlisted.status).toBe(201);

    const leave = await api().post('/api/scheduling/leaves').set(auth('doctor')).send({
      startDate: dayKey(day),
      endDate: dayKey(day),
      reason: 'Conference',
      replaceConflicts: true,
    });
    expect(leave.status).toBe(201);

    const patientNotes = await api().get('/api/notifications?limit=100').set(auth('patientA'));
    const cancelledNote = patientNotes.body.data.notifications.find((n: any) => n.type === 'APPOINTMENT_CANCELLED' && n.refId === booked.body.data.id);
    expect(cancelledNote).toBeTruthy();
    expect(cancelledNote.title).toMatch(/doctor on leave/i);

    const waitlistNotes = await api().get('/api/notifications?limit=100').set(auth('patientB'));
    const offerNote = waitlistNotes.body.data.notifications.find((n: any) => n.type === 'WAITLIST_OFFER');
    expect(offerNote).toBeTruthy();
    expect(offerNote.link).toBe('/patient/appointments');
    const waitlistEmail = emails.find((m) => m.to.includes(`notify.b.${runId}@emr.test`) && /slot has opened/i.test(m.subject));
    expect(waitlistEmail).toBeTruthy();
  });
});
