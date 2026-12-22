import { Router, Request, Response, NextFunction } from 'express';
import { AppointmentStatus, UserRole, WaitlistStatus } from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { assertSlotBookable, offerWaitlistForDoctor, parseDayWindow } from '../utils/scheduling';
import {
  notifyAppointmentBooked,
  notifyDoctorLeave,
  notifyWaitlistOffers,
} from '../utils/notifications';

const router = Router();
router.use(authenticate);

const LEAVE_STAFF = authorize(UserRole.ADMIN, UserRole.FRONT_DESK, UserRole.DOCTOR);

const briefUser = { select: { id: true, firstName: true, lastName: true, email: true, phone: true } } as const;

const canManageSchedule = (role: string) => role === 'ADMIN' || role === 'FRONT_DESK';

// ---------- Doctor leave ----------

// GET /api/scheduling/leaves — upcoming and current time off
router.get('/leaves', LEAVE_STAFF, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const doctorId = role === 'DOCTOR' ? req.user!.userId : req.query.doctorId ? String(req.query.doctorId) : undefined;
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const leaves = await prisma.doctorLeave.findMany({
      where: {
        cancelledAt: null,
        endDate: { gte: dayStart },
        ...(doctorId ? { doctorId } : {}),
      },
      orderBy: { startDate: 'asc' },
      include: { doctor: { select: { id: true, firstName: true, lastName: true, doctorProfile: { select: { specialization: true } } } } },
    });
    res.json({ success: true, data: leaves });
  } catch (error) {
    next(error);
  }
});

// POST /api/scheduling/leaves — a doctor books their own time off; front desk/admin can record leave for any doctor
router.post('/leaves', LEAVE_STAFF, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const doctorId = role === 'DOCTOR' ? req.user!.userId : req.body.doctorId ? String(req.body.doctorId) : '';
    if (!doctorId) throw new ApiError(400, 'Choose a doctor.');
    if (role !== 'DOCTOR' && !canManageSchedule(role)) throw new ApiError(403, 'Not allowed.');

    const doctor = await prisma.user.findFirst({ where: { id: doctorId, role: 'DOCTOR', status: 'ACTIVE' } });
    if (!doctor) throw new ApiError(404, 'Doctor not found.');

    const { dayStart: startDate } = parseDayWindow(req.body.startDate, 'startDate');
    const { dayStart: endDayStart, dayEnd: endDate } = parseDayWindow(req.body.endDate ?? req.body.startDate, 'endDate');
    if (endDayStart < startDate) throw new ApiError(400, 'The end date cannot be before the start date.');
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    if (endDate < todayStart) throw new ApiError(400, 'Time off cannot be entirely in the past.');
    const reason = req.body.reason ? String(req.body.reason).trim().slice(0, 300) : null;
    const replaceConflicts = req.body.replaceConflicts === true;

    const overlapping = await prisma.doctorLeave.findFirst({
      where: { doctorId, cancelledAt: null, startDate: { lte: endDate }, endDate: { gte: startDate } },
    });
    if (overlapping) throw new ApiError(409, 'That period overlaps time off already recorded for this doctor.');

    const conflicts = await prisma.appointment.findMany({
      where: {
        doctorId,
        status: { in: ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN'] },
        scheduledAt: { gte: startDate, lte: endDate },
      },
      orderBy: { scheduledAt: 'asc' },
      include: { patient: { select: { id: true, firstName: true, lastName: true } } },
    });

    if (conflicts.length > 0 && !replaceConflicts) {
      throw new ApiError(
        409,
        `${conflicts.length} booked appointment${conflicts.length === 1 ? '' : 's'} fall${conflicts.length === 1 ? 's' : ''} within this period. Cancel them and offer the waitlist, or choose other dates.`,
        {
          code: 'LEAVE_CONFLICTS',
          conflicts: conflicts.map((c) => ({
            id: c.id,
            scheduledAt: c.scheduledAt,
            status: c.status,
            patientName: `${c.patient.firstName} ${c.patient.lastName}`.trim(),
          })),
        }
      );
    }

    const cancelReason = reason ? `Doctor on leave: ${reason}` : 'Doctor on leave';
    const leave = await prisma.$transaction(async (tx) => {
      const created = await tx.doctorLeave.create({
        data: { doctorId, startDate, endDate, reason, createdById: req.user!.userId },
        include: { doctor: { select: { id: true, firstName: true, lastName: true } } },
      });
      if (conflicts.length > 0) {
        await tx.appointment.updateMany({
          where: { id: { in: conflicts.map((c) => c.id) } },
          data: { status: AppointmentStatus.CANCELLED, cancelledAt: new Date(), cancelledById: req.user!.userId, cancelReason },
        });
      }
      return created;
    });

    const offered = conflicts.length > 0 ? await offerWaitlistForDoctor(doctorId, 3) : [];
    await notifyDoctorLeave(leave, doctor, conflicts, req.user!.userId);
    if (offered.length > 0) await notifyWaitlistOffers(offered, { id: doctor.id, firstName: doctor.firstName, lastName: doctor.lastName });

    await logActivity(req.user!.userId, 'DOCTOR_LEAVE_SET', 'doctor_leaves', leave.id, {
      doctorId,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      cancelledAppointments: conflicts.length,
    }, req);

    res.status(201).json({
      success: true,
      message: conflicts.length > 0
        ? `Time off recorded. ${conflicts.length} appointment${conflicts.length === 1 ? '' : 's'} cancelled and the waitlist notified.`
        : 'Time off recorded. Those days are now unbookable.',
      data: { leave, cancelledAppointments: conflicts.length, offered },
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/scheduling/leaves/:id — cancel time off (opens the days up again)
router.delete('/leaves/:id', LEAVE_STAFF, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const leave = await prisma.doctorLeave.findUnique({ where: { id: req.params.id } });
    if (!leave || leave.cancelledAt) throw new ApiError(404, 'Time off not found.');
    if (role === 'DOCTOR' && leave.doctorId !== req.user!.userId) throw new ApiError(403, 'You can only cancel your own time off.');
    const updated = await prisma.doctorLeave.update({ where: { id: leave.id }, data: { cancelledAt: new Date() } });
    await logActivity(req.user!.userId, 'DOCTOR_LEAVE_CANCELLED', 'doctor_leaves', leave.id, { doctorId: leave.doctorId }, req);
    res.json({ success: true, message: 'Time off cancelled. Those days can be booked again.', data: updated });
  } catch (error) {
    next(error);
  }
});

// ---------- Waitlist ----------

const waitlistInclude = {
  patient: { select: { id: true, firstName: true, lastName: true, phone: true } },
  doctor: { select: { id: true, firstName: true, lastName: true, doctorProfile: { select: { specialization: true } } } },
} as const;

// GET /api/scheduling/waitlist — patients see their own entries; staff see all (doctors see their own list and "any doctor" requests)
router.get('/waitlist', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const where: any = {};
    if (role === 'PATIENT') where.patientId = req.user!.userId;
    else if (role === 'DOCTOR') where.OR = [{ doctorId: req.user!.userId }, { doctorId: null }];
    else if (role === 'LAB_TECHNICIAN') throw new ApiError(403, 'Not allowed.');

    const status = req.query.status ? String(req.query.status).toUpperCase() : '';
    if (status) {
      const statuses = status.split(',').map((s) => s.trim());
      for (const s of statuses) {
        if (!Object.values(WaitlistStatus).includes(s as WaitlistStatus)) throw new ApiError(400, `Invalid waitlist status: ${s}`);
      }
      where.status = { in: statuses as WaitlistStatus[] };
    } else {
      where.status = { in: ['WAITING', 'OFFERED'] as WaitlistStatus[] };
    }
    if (req.query.doctorId && role !== 'PATIENT') where.doctorId = String(req.query.doctorId);

    const entries = await prisma.waitlistEntry.findMany({
      where,
      orderBy: [{ preferredDate: 'asc' }, { createdAt: 'asc' }],
      take: 200,
      include: waitlistInclude,
    });
    res.json({ success: true, data: entries });
  } catch (error) {
    next(error);
  }
});

// POST /api/scheduling/waitlist — patient joins for themselves; front desk/admin can add a patient
router.post('/waitlist', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const patientId = role === 'PATIENT' ? req.user!.userId : req.body.patientId ? String(req.body.patientId) : '';
    if (!['PATIENT', 'ADMIN', 'FRONT_DESK'].includes(role)) throw new ApiError(403, 'Not allowed.');
    if (!patientId) throw new ApiError(400, 'Choose a patient.');

    const patient = await prisma.user.findFirst({ where: { id: patientId, role: 'PATIENT' } });
    if (!patient) throw new ApiError(404, 'Patient not found.');
    if (patient.status !== 'ACTIVE') throw new ApiError(409, 'This patient account is not active.');

    const doctorId = req.body.doctorId ? String(req.body.doctorId) : null;
    if (doctorId) {
      const doctor = await prisma.user.findFirst({ where: { id: doctorId, role: 'DOCTOR', status: 'ACTIVE' } });
      if (!doctor) throw new ApiError(404, 'Doctor not found.');
    }

    const preferredDate = req.body.preferredDate ? parseDayWindow(req.body.preferredDate, 'preferredDate').dayStart : null;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    if (preferredDate && preferredDate < todayStart) throw new ApiError(400, 'Preferred date cannot be in the past.');
    const reason = req.body.reason ? String(req.body.reason).trim().slice(0, 500) : null;
    if (role === 'PATIENT' && !reason) throw new ApiError(400, 'Tell us briefly why you need an appointment.');

    const duplicate = await prisma.waitlistEntry.findFirst({
      where: { patientId, doctorId, status: { in: ['WAITING', 'OFFERED'] } },
    });
    if (duplicate) throw new ApiError(409, 'This patient is already on the waitlist for that doctor.');

    const entry = await prisma.waitlistEntry.create({
      data: { patientId, doctorId, preferredDate, reason },
      include: waitlistInclude,
    });
    await logActivity(req.user!.userId, 'WAITLIST_JOINED', 'waitlist_entries', entry.id, { patientId, doctorId }, req);
    res.status(201).json({ success: true, message: 'Added to the waitlist. We will offer the next freed slot.', data: entry });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/scheduling/waitlist/:id — leave the waitlist
router.delete('/waitlist/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const entry = await prisma.waitlistEntry.findUnique({ where: { id: req.params.id } });
    if (!entry) throw new ApiError(404, 'Waitlist entry not found.');
    const allowed = (role === 'PATIENT' && entry.patientId === req.user!.userId) || ['ADMIN', 'FRONT_DESK', 'NURSE'].includes(role);
    if (!allowed) throw new ApiError(403, 'You cannot change this waitlist entry.');
    if (entry.status === 'BOOKED') throw new ApiError(409, 'This waitlist entry has already been booked.');
    if (entry.status !== 'CANCELLED') {
      await prisma.waitlistEntry.update({ where: { id: entry.id }, data: { status: 'CANCELLED' } });
      await logActivity(req.user!.userId, 'WAITLIST_CANCELLED', 'waitlist_entries', entry.id, { patientId: entry.patientId }, req);
    }
    res.json({ success: true, message: 'Removed from the waitlist.' });
  } catch (error) {
    next(error);
  }
});

// POST /api/scheduling/waitlist/:id/book — turn a waitlist entry (typically an OFFERED one) into a real appointment
router.post('/waitlist/:id/book', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const entry = await prisma.waitlistEntry.findUnique({ where: { id: req.params.id } });
    if (!entry) throw new ApiError(404, 'Waitlist entry not found.');
    const isOwner = role === 'PATIENT' && entry.patientId === req.user!.userId;
    if (!isOwner && !canManageSchedule(role)) throw new ApiError(403, 'You cannot book this waitlist entry.');
    if (!['WAITING', 'OFFERED'].includes(entry.status)) throw new ApiError(409, `This waitlist entry is ${entry.status.toLowerCase()}.`);

    const doctorId = req.body.doctorId ? String(req.body.doctorId) : entry.doctorId;
    if (!doctorId) throw new ApiError(400, 'Choose a doctor for this appointment.');
    if (!req.body.scheduledAt) throw new ApiError(400, 'A scheduled time is required.');
    const doctor = await prisma.user.findFirst({ where: { id: doctorId, role: 'DOCTOR', status: 'ACTIVE' } });
    if (!doctor) throw new ApiError(404, 'Doctor not found.');
    const patient = await prisma.user.findFirst({ where: { id: entry.patientId, role: 'PATIENT' } });
    if (!patient || patient.status !== 'ACTIVE') throw new ApiError(409, 'This patient account is not active.');

    const { scheduled, duration } = await assertSlotBookable({
      doctorId,
      patientId: entry.patientId,
      scheduledAt: new Date(req.body.scheduledAt),
    });

    const appointment = await prisma.$transaction(async (tx) => {
      const claim = await tx.waitlistEntry.updateMany({
        where: { id: entry.id, status: { in: ['WAITING', 'OFFERED'] } },
        data: { status: 'BOOKED', doctorId },
      });
      if (claim.count === 0) throw new ApiError(409, 'This waitlist entry has already been booked or cancelled.');
      const created = await tx.appointment.create({
        data: {
          patientId: entry.patientId,
          doctorId,
          scheduledAt: scheduled,
          duration,
          status: 'SCHEDULED',
          reason: req.body.reason ? String(req.body.reason).trim().slice(0, 500) : entry.reason,
        },
        include: { patient: briefUser, doctor: { select: { id: true, firstName: true, lastName: true } } },
      });
      await tx.waitlistEntry.update({ where: { id: entry.id }, data: { appointmentId: created.id } });
      return created;
    });

    await logActivity(req.user!.userId, 'WAITLIST_BOOKED', 'waitlist_entries', entry.id, {
      appointmentId: appointment.id,
      patientId: entry.patientId,
      doctorId,
      scheduledAt: scheduled.toISOString(),
    }, req);
    await notifyAppointmentBooked({ ...appointment, doctor: { ...doctor, role: 'DOCTOR' } }, req.user!.userId, role);

    res.status(201).json({ success: true, message: 'Waitlist patient booked.', data: { appointment, entry: { ...entry, status: 'BOOKED', appointmentId: appointment.id } } });
  } catch (error) {
    next(error);
  }
});

export default router;
