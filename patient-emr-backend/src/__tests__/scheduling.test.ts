import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { nextPatientId } from '../utils/patientId';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
};

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A local date `offset` days from today at the given hour, matching clinic slot boundaries. */
const dayAt = (offset: number, hour = 10, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hour, minute, 0, 0);
  return d;
};

describe('Scheduling realism: leave, reschedule, waitlist, check-in readiness', () => {
  const runId = Date.now().toString(36);
  const password = 'Strong#Pass123';
  const tokens: Record<string, string> = {};
  let doctorId = '';
  let otherDoctorId = '';
  let patientA = '';
  let patientB = '';
  let appointmentA = '';
  let leaveDay = '';
  let leaveId = '';

  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    tokens.admin = await login('admin@emr.health', 'Admin@EMR2024!');
    tokens.frontdesk = await login('frontdesk@emr.health', 'FrontDesk@EMR2024!');
    tokens.doctor = await login('dr.lee@emr.health', 'Doctor@EMR2024!');

    const hash = await bcrypt.hash(password, 10);
    const doctor = await prisma.user.create({
      data: { email: `sched.doctor.${runId}@emr.test`, password: hash, firstName: 'Sched', lastName: 'Doctor', role: 'DOCTOR', doctorProfile: { create: {} } },
    });
    const otherDoctor = await prisma.user.create({
      data: { email: `sched.other.${runId}@emr.test`, password: hash, firstName: 'Other', lastName: 'Doctor', role: 'DOCTOR', doctorProfile: { create: {} } },
    });
    const a = await prisma.user.create({
      data: { email: `sched.a.${runId}@emr.test`, password: hash, firstName: 'Sched', lastName: 'Alpha', role: 'PATIENT', patientProfile: { create: { patientId: await nextPatientId() } } },
    });
    const b = await prisma.user.create({
      data: { email: `sched.b.${runId}@emr.test`, password: hash, firstName: 'Sched', lastName: 'Beta', role: 'PATIENT', patientProfile: { create: { patientId: await nextPatientId() } } },
    });
    doctorId = doctor.id;
    otherDoctorId = otherDoctor.id;
    patientA = a.id;
    patientB = b.id;
    tokens.patientA = await login(a.email, password);
    tokens.patientB = await login(b.email, password);
    tokens.testDoctor = await login(doctor.email, password);
    tokens.testOtherDoctor = await login(otherDoctor.email, password);
  });

  afterAll(async () => {
    try {
      const patientIds = [patientA, patientB];
      const doctorIds = [doctorId, otherDoctorId];
      const appts = await prisma.appointment.findMany({ where: { OR: [{ patientId: { in: patientIds } }, { doctorId: { in: doctorIds } }] }, select: { id: true } });
      const entries = await prisma.waitlistEntry.findMany({ where: { patientId: { in: patientIds } }, select: { id: true } });
      await prisma.activityLog.deleteMany({
        where: {
          OR: [
            { resourceId: { in: [...appts.map((x) => x.id), ...entries.map((x) => x.id)] } },
            { details: { contains: runId } },
            { details: { contains: patientA } },
            { details: { contains: patientB } },
          ],
        },
      });
      await prisma.waitlistEntry.deleteMany({ where: { patientId: { in: patientIds } } });
      await prisma.appointment.deleteMany({ where: { OR: [{ patientId: { in: patientIds } }, { doctorId: { in: doctorIds } }] } });
      await prisma.doctorLeave.deleteMany({ where: { doctorId: { in: doctorIds } } });
      await prisma.session.deleteMany({ where: { userId: { in: [...doctorIds, ...patientIds] } } });
      await prisma.patientProfile.deleteMany({ where: { userId: { in: patientIds } } });
      await prisma.doctorProfile.deleteMany({ where: { userId: { in: doctorIds } } });
      await prisma.user.deleteMany({ where: { id: { in: [...doctorIds, ...patientIds] } } });
    } catch (e) {
      console.error('scheduling test cleanup error', e);
    }
  });

  test('booking occupies a slot and time off makes a whole day unbookable', async () => {
    const target = dayAt(3, 10, 0);
    const targetDate = dayKey(target);
    leaveDay = dayKey(dayAt(4));

    const before = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${targetDate}`).set(auth('patientA'));
    expect(before.status).toBe(200);
    const slotA = before.body.data.slots.find((s: any) => s.available);
    expect(slotA).toBeTruthy();

    const booked = await api().post('/api/appointments').set(auth('patientA')).send({ doctorId, scheduledAt: slotA.scheduledAt, reason: 'Scheduling test' });
    expect(booked.status).toBe(201);
    appointmentA = booked.body.data.id;

    const after = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${targetDate}`).set(auth('patientA'));
    const sameSlot = after.body.data.slots.find((s: any) => s.scheduledAt === slotA.scheduledAt);
    expect(sameSlot.available).toBe(false);
    expect(sameSlot.reason).toBe('booked');

    // Double-booking the same slot is refused with a clear conflict.
    const clash = await api().post('/api/appointments').set(auth('patientB')).send({ doctorId, scheduledAt: slotA.scheduledAt });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toMatch(/taken|fully booked/i);

    // Doctor books their own time off on the following day.
    const leave = await api().post('/api/scheduling/leaves').set(auth('testDoctor')).send({ startDate: leaveDay, endDate: leaveDay, reason: 'Conference' });
    expect(leave.status).toBe(201);
    leaveId = leave.body.data.leave.id;

    const leaveSlots = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${leaveDay}`).set(auth('patientA'));
    expect(leaveSlots.status).toBe(200);
    expect(leaveSlots.body.data.leave).toBeTruthy();
    expect(leaveSlots.body.data.slots.every((s: any) => !s.available && s.reason === 'leave')).toBe(true);

    const onLeave = await api().post('/api/appointments').set(auth('patientA')).send({ doctorId, scheduledAt: dayAt(4, 11, 0).toISOString() });
    expect(onLeave.status).toBe(409);
    expect(onLeave.body.message).toMatch(/on leave/i);

    // A patient cannot create leave for someone else.
    const forged = await api().post('/api/scheduling/leaves').set(auth('patientA')).send({ doctorId, startDate: leaveDay, endDate: leaveDay });
    expect(forged.status).toBe(403);
  });

  test('reschedule moves a booking to a free slot and rejects bad requests', async () => {
    const target = dayAt(3, 10, 0);
    const targetDate = dayKey(target);
    const original = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentA } });

    const slotsRes = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${targetDate}&excludeId=${appointmentA}`).set(auth('patientA'));
    const free = slotsRes.body.data.slots.find((s: any) => s.available && s.scheduledAt !== original.scheduledAt.toISOString());
    expect(free).toBeTruthy();

    // Another patient cannot touch this appointment.
    const foreign = await api().post(`/api/appointments/${appointmentA}/reschedule`).set(auth('patientB')).send({ scheduledAt: free.scheduledAt });
    expect(foreign.status).toBe(403);

    // Patients cannot bypass validation with a raw PATCH.
    const patch = await api().patch(`/api/appointments/${appointmentA}`).set(auth('patientA')).send({ status: 'COMPLETED' });
    expect(patch.status).toBe(403);

    // Rescheduling into the past is refused.
    const past = await api().post(`/api/appointments/${appointmentA}/reschedule`).set(auth('patientA')).send({ scheduledAt: dayAt(-1, 10, 0).toISOString() });
    expect(past.status).toBe(400);

    // Patients cannot switch doctors on their own.
    const switchDoctor = await api().post(`/api/appointments/${appointmentA}/reschedule`).set(auth('patientA')).send({ scheduledAt: free.scheduledAt, doctorId: otherDoctorId });
    expect(switchDoctor.status).toBe(403);

    const moved = await api().post(`/api/appointments/${appointmentA}/reschedule`).set(auth('patientA')).send({ scheduledAt: free.scheduledAt });
    expect(moved.status).toBe(200);
    expect(moved.body.data.scheduledAt).toBe(free.scheduledAt);
    expect(moved.body.data.rescheduleCount).toBe(1);
    expect(moved.body.data.status).toBe('SCHEDULED');

    // Old slot is free again, the new one is taken.
    const after = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${targetDate}`).set(auth('patientA'));
    const oldSlot = after.body.data.slots.find((s: any) => s.scheduledAt === original.scheduledAt.toISOString());
    const newSlot = after.body.data.slots.find((s: any) => s.scheduledAt === free.scheduledAt);
    expect(oldSlot.available).toBe(true);
    expect(newSlot.available).toBe(false);

    // A second booking by patient B on the freed old slot is allowed.
    const second = await api().post('/api/appointments').set(auth('patientB')).send({ doctorId, scheduledAt: oldSlot.scheduledAt, reason: 'Second booking' });
    expect(second.status).toBe(201);

    // An appointment that is already checked in cannot be rescheduled.
    await prisma.appointment.update({ where: { id: appointmentA }, data: { status: 'CHECKED_IN' } });
    const checkedIn = await api().post(`/api/appointments/${appointmentA}/reschedule`).set(auth('patientA')).send({ scheduledAt: oldSlot.scheduledAt });
    expect(checkedIn.status).toBe(409);
    await prisma.appointment.update({ where: { id: appointmentA }, data: { status: 'SCHEDULED' } });
  });

  test('cancelling records a reason, offers the freed slot to the waitlist, and the waitlisted patient can book it', async () => {
    const target = dayAt(3, 10, 0);
    const targetDate = dayKey(target);
    const current = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentA } });

    const join = await api().post('/api/scheduling/waitlist').set(auth('patientB')).send({ doctorId, preferredDate: targetDate, reason: 'Need a follow-up soon' });
    expect(join.status).toBe(201);
    const entryId = join.body.data.id;

    const duplicate = await api().post('/api/scheduling/waitlist').set(auth('patientB')).send({ doctorId, preferredDate: targetDate, reason: 'Again' });
    expect(duplicate.status).toBe(409);

    // Patient B cannot cancel patient A's appointment.
    const foreignCancel = await api().delete(`/api/appointments/${appointmentA}`).set(auth('patientB')).send({ reason: 'Not mine' });
    expect(foreignCancel.status).toBe(403);

    // Patient A cancels their own appointment with a reason.
    const cancel = await api().delete(`/api/appointments/${appointmentA}`).set(auth('patientA')).send({ reason: 'Feeling better' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.appointment.status).toBe('CANCELLED');
    expect(cancel.body.data.appointment.cancelReason).toBe('Feeling better');
    const offered = cancel.body.data.offered;
    expect(offered.some((o: any) => o.id === entryId && o.status === 'OFFERED')).toBe(true);

    // Cancelling twice does not double-offer or fail.
    const again = await api().delete(`/api/appointments/${appointmentA}`).set(auth('patientA'));
    expect(again.status).toBe(200);
    expect(again.body.data.offered).toEqual([]);

    // The patient sees their own OFFERED entry; another patient's waitlist stays private.
    const myWaitlist = await api().get('/api/scheduling/waitlist').set(auth('patientB'));
    expect(myWaitlist.body.data.some((e: any) => e.id === entryId && e.status === 'OFFERED')).toBe(true);
    const othersWaitlist = await api().get('/api/scheduling/waitlist').set(auth('patientA'));
    expect(othersWaitlist.body.data.some((e: any) => e.id === entryId)).toBe(false);

    // Patient A cannot book patient B's waitlist entry.
    const foreignBook = await api().post(`/api/scheduling/waitlist/${entryId}/book`).set(auth('patientA')).send({ scheduledAt: current.scheduledAt.toISOString() });
    expect(foreignBook.status).toBe(403);

    // Patient B accepts the freed slot.
    const book = await api().post(`/api/scheduling/waitlist/${entryId}/book`).set(auth('patientB')).send({ scheduledAt: current.scheduledAt.toISOString() });
    expect(book.status).toBe(201);
    expect(book.body.data.appointment.patientId).toBe(patientB);
    expect(book.body.data.appointment.scheduledAt).toBe(current.scheduledAt.toISOString());

    const entry = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entryId } });
    expect(entry.status).toBe('BOOKED');
    expect(entry.appointmentId).toBe(book.body.data.appointment.id);

    // A booked entry cannot be booked or cancelled again.
    const rebook = await api().post(`/api/scheduling/waitlist/${entryId}/book`).set(auth('patientB')).send({ scheduledAt: current.scheduledAt.toISOString() });
    expect(rebook.status).toBe(409);
    const leaveWaitlist = await api().delete(`/api/scheduling/waitlist/${entryId}`).set(auth('patientB'));
    expect(leaveWaitlist.status).toBe(409);
  });

  test('front desk can book for a patient, and recording leave around booked appointments needs confirmation', async () => {
    const day = dayAt(5, 11, 0);
    const dateStr = dayKey(day);

    // Front desk books on behalf of a patient.
    const fdBook = await api().post('/api/appointments').set(auth('frontdesk')).send({ patientId: patientA, doctorId, scheduledAt: day.toISOString(), reason: 'Front desk booking' });
    expect(fdBook.status).toBe(201);
    const apptId = fdBook.body.data.id;
    expect(fdBook.body.data.patientId).toBe(patientA);

    // A front desk user must name a patient.
    const missingPatient = await api().post('/api/appointments').set(auth('frontdesk')).send({ doctorId, scheduledAt: dayAt(5, 15, 0).toISOString() });
    expect(missingPatient.status).toBe(400);

    // Doctors cannot book (only patients, front desk, admin).
    const doctorBook = await api().post('/api/appointments').set(auth('doctor')).send({ patientId: patientA, doctorId, scheduledAt: dayAt(5, 15, 0).toISOString() });
    expect(doctorBook.status).toBe(403);

    // Recording leave over a booked appointment is blocked until conflicts are acknowledged.
    const blocked = await api().post('/api/scheduling/leaves').set(auth('frontdesk')).send({ doctorId, startDate: dateStr, endDate: dateStr, reason: 'Training' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.details.code).toBe('LEAVE_CONFLICTS');
    expect(blocked.body.details.conflicts.some((c: any) => c.id === apptId)).toBe(true);

    // Confirming cancels the appointment and notifies the waitlist.
    const waitlisted = await prisma.waitlistEntry.create({ data: { patientId: patientB, doctorId, preferredDate: day, reason: 'Waiting for this day' } });
    const forced = await api().post('/api/scheduling/leaves').set(auth('frontdesk')).send({ doctorId, startDate: dateStr, endDate: dateStr, reason: 'Training', replaceConflicts: true });
    expect(forced.status).toBe(201);
    expect(forced.body.data.cancelledAppointments).toBe(1);
    expect(forced.body.data.offered.some((o: any) => o.id === waitlisted.id)).toBe(true);

    const cancelled = await prisma.appointment.findUniqueOrThrow({ where: { id: apptId } });
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelReason).toBe('Doctor on leave: Training');
    expect(cancelled.cancelledAt).not.toBeNull();

    // The booked day is now unbookable.
    const slots = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${dateStr}`).set(auth('patientA'));
    expect(slots.body.data.slots.every((s: any) => !s.available && s.reason === 'leave')).toBe(true);

    // Front desk lists and then cancels the leave; the day opens up again.
    const list = await api().get(`/api/scheduling/leaves?doctorId=${doctorId}`).set(auth('frontdesk'));
    expect(list.body.data.some((l: any) => l.id === forced.body.data.leave.id)).toBe(true);

    const otherDoctorCancel = await api().delete(`/api/scheduling/leaves/${forced.body.data.leave.id}`).set(auth('testOtherDoctor'));
    expect(otherDoctorCancel.status).toBe(403);

    const cancelLeave = await api().delete(`/api/scheduling/leaves/${forced.body.data.leave.id}`).set(auth('frontdesk'));
    expect(cancelLeave.status).toBe(200);
    const reopened = await api().get(`/api/appointments/slots?doctorId=${doctorId}&date=${dateStr}`).set(auth('patientA'));
    expect(reopened.body.data.leave).toBeNull();
    expect(reopened.body.data.slots.some((s: any) => s.available)).toBe(true);

    // Cleaning up this test's own leave entry id.
    leaveId = leaveId || forced.body.data.leave.id;
  });

  test('the same waitlist entry cannot be booked twice at once', async () => {
    const entry = await prisma.waitlistEntry.create({
      data: { patientId: patientA, doctorId, preferredDate: dayAt(7), reason: 'Concurrency check' },
    });
    const slotOne = dayAt(7, 10, 0).toISOString();
    const slotTwo = dayAt(7, 11, 0).toISOString();

    const [first, second] = await Promise.all([
      api().post(`/api/scheduling/waitlist/${entry.id}/book`).set(auth('patientA')).send({ scheduledAt: slotOne }),
      api().post(`/api/scheduling/waitlist/${entry.id}/book`).set(auth('patientA')).send({ scheduledAt: slotTwo }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);

    const created = await prisma.appointment.findMany({ where: { patientId: patientA, doctorId, scheduledAt: { in: [new Date(slotOne), new Date(slotTwo)] } } });
    expect(created).toHaveLength(1);
    const stored = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect(stored.status).toBe('BOOKED');
    expect(stored.appointmentId).toBe(created[0].id);
  });
});
