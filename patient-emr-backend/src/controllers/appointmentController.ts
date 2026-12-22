import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';
import { AppointmentStatus } from '@prisma/client';
import { logActivity } from '../middleware/activityLogger';
import { assertSlotBookable, listSlots, offerWaitlistForDoctor } from '../utils/scheduling';
import {
  notifyAppointmentBooked,
  notifyAppointmentCancelled,
  notifyAppointmentRescheduled,
  notifyWaitlistOffers,
} from '../utils/notifications';

const appointmentInclude = {
  patient: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
  doctor: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      doctorProfile: { select: { specialization: true, department: true } },
    },
  },
} as const;

const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  SCHEDULED: ['CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CHECKED_IN: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: ['SCHEDULED'],
};

/**
 * POST /api/appointments
 * Create a new appointment
 */
export const createAppointment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { doctorId, scheduledAt, duration, reason, notes } = req.body;
    const role = req.user!.role;

    // Patients book for themselves; reception/admin can book on behalf of a patient.
    const patientId = role === 'PATIENT' ? req.user!.userId : req.body.patientId ? String(req.body.patientId) : '';
    if (!['PATIENT', 'FRONT_DESK', 'ADMIN'].includes(role)) {
      throw new ApiError(403, 'Only patients, front desk or an admin can book appointments.');
    }
    if (!patientId) throw new ApiError(400, 'A patient is required to book an appointment.');
    if (!doctorId || !scheduledAt) {
      throw new ApiError(400, 'Doctor ID and scheduled time are required');
    }

    const [doctor, patient] = await Promise.all([
      prisma.user.findFirst({ where: { id: String(doctorId), role: 'DOCTOR', status: 'ACTIVE' } }),
      prisma.user.findFirst({ where: { id: patientId, role: 'PATIENT' }, include: { patientProfile: true } }),
    ]);
    if (!doctor) throw new ApiError(404, 'Doctor not found');
    if (!patient || !patient.patientProfile) throw new ApiError(404, 'Patient not found');
    if (patient.status !== 'ACTIVE') throw new ApiError(409, 'This patient account is not active.');

    const { scheduled, duration: slotDuration } = await assertSlotBookable({
      doctorId: doctor.id,
      patientId: patient.id,
      scheduledAt: new Date(scheduledAt),
      duration: typeof duration === 'number' ? duration : undefined,
    });

    const appointment = await prisma.appointment.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        scheduledAt: scheduled,
        duration: slotDuration,
        reason: reason ? String(reason).trim().slice(0, 500) : undefined,
        notes: notes ? String(notes).trim().slice(0, 1000) : undefined,
        status: AppointmentStatus.SCHEDULED,
      },
      include: appointmentInclude,
    });

    await logActivity(req.user!.userId, 'APPOINTMENT_BOOKED', 'appointments', appointment.id, {
      patientId: patient.id,
      doctorId: doctor.id,
      scheduledAt: scheduled.toISOString(),
      bookedByRole: role,
    }, req);
    await notifyAppointmentBooked(
      { ...appointment, doctor: appointment.doctor ? { ...appointment.doctor, role: 'DOCTOR' } : null, patient: { ...appointment.patient, role: 'PATIENT' } },
      req.user!.userId,
      role
    );

    res.status(201).json({
      success: true,
      message: 'Appointment created successfully',
      data: appointment,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/appointments
 * Get appointments (filtered by role)
 */
export const getAppointments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const { status, startDate, endDate } = req.query;

    let whereClause: any = {};

    // Filter by role
    if (userRole === 'PATIENT') {
      whereClause.patientId = userId;
    } else if (userRole === 'DOCTOR') {
      whereClause.doctorId = userId;
    } else if (['ADMIN', 'NURSE', 'FRONT_DESK'].includes(userRole)) {
      // Admin, nurses and front desk can see all appointments
    } else {
      throw new ApiError(403, 'Unauthorized to view appointments');
    }

    // Filter by status
    if (status) {
      if (!Object.values(AppointmentStatus).includes(status as AppointmentStatus)) {
        throw new ApiError(400, 'Invalid appointment status');
      }
      whereClause.status = status as AppointmentStatus;
    }

    // Filter by date range
    if (startDate || endDate) {
      whereClause.scheduledAt = {};
      if (startDate) {
        whereClause.scheduledAt.gte = new Date(startDate as string);
      }
      if (endDate) {
        whereClause.scheduledAt.lte = new Date(endDate as string);
      }
    }

    const appointments = await prisma.appointment.findMany({
      where: whereClause,
      include: {
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        doctor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            doctorProfile: {
              select: {
                specialization: true,
                department: true,
              },
            },
          },
        },
      },
      orderBy: {
        scheduledAt: 'asc',
      },
    });

    res.json({
      success: true,
      data: appointments,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/appointments/:id
 * Get appointment by ID
 */
export const getAppointmentById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;
    const userRole = req.user!.role;

    const appointment = await prisma.appointment.findUnique({
      where: { id },
      include: {
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            patientProfile: true,
          },
        },
        doctor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            doctorProfile: true,
          },
        },
        consultation: true,
      },
    });

    if (!appointment) {
      throw new ApiError(404, 'Appointment not found');
    }

    // Check authorization
    if (
      userRole !== 'ADMIN' &&
      userRole !== 'NURSE' &&
      userRole !== 'FRONT_DESK' &&
      appointment.patientId !== userId &&
      appointment.doctorId !== userId
    ) {
      throw new ApiError(403, 'You do not have permission to view this appointment');
    }

    res.json({
      success: true,
      data: appointment,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/appointments/:id
 * Update appointment
 */
export const updateAppointment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const { scheduledAt, duration, status, reason, notes } = req.body;

    const appointment = await prisma.appointment.findUnique({
      where: { id },
    });

    if (!appointment) {
      throw new ApiError(404, 'Appointment not found');
    }

    // Check authorization
    if (status && !Object.values(AppointmentStatus).includes(status)) {
      throw new ApiError(400, 'Invalid appointment status');
    }

    if (userRole === 'PATIENT' || userRole === 'LAB_TECHNICIAN') {
      throw new ApiError(403, 'Use reschedule or cancel to change your appointment.');
    }
    const canUpdate =
      userRole === 'ADMIN' ||
      userRole === 'NURSE' ||
      userRole === 'FRONT_DESK' ||
      appointment.doctorId === userId;
    if (!canUpdate) {
      throw new ApiError(403, 'You do not have permission to update this appointment');
    }
    if (scheduledAt !== undefined || duration !== undefined) {
      throw new ApiError(400, 'Use the reschedule endpoint to move an appointment.');
    }
    if (status && status !== appointment.status && !ALLOWED_TRANSITIONS[appointment.status].includes(status)) {
      throw new ApiError(409, `An appointment that is ${appointment.status.toLowerCase().replace(/_/g, ' ')} cannot be marked ${String(status).toLowerCase().replace(/_/g, ' ')}.`);
    }

    const updatedAppointment = await prisma.appointment.update({
      where: { id },
      data: {
        ...(status && { status }),
        ...(status === 'CANCELLED' && { cancelledAt: new Date(), cancelledById: userId }),
        ...(status && status !== 'CANCELLED' && { cancelledAt: null, cancelledById: null, cancelReason: null }),
        ...(reason !== undefined && { reason }),
        ...(notes !== undefined && { notes }),
      },
      include: {
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        doctor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            doctorProfile: {
              select: {
                specialization: true,
                department: true,
              },
            },
          },
        },
      },
    });

    await logActivity(userId, 'APPOINTMENT_UPDATED', 'appointments', id, {
      from: appointment.status,
      to: updatedAppointment.status,
    }, req);

    if (updatedAppointment.status === 'CANCELLED' && appointment.status !== 'CANCELLED') {
      await notifyAppointmentCancelled(updatedAppointment, userId);
    }
    const offered = updatedAppointment.status === 'CANCELLED' && appointment.status !== 'CANCELLED'
      ? await offerWaitlistForDoctor(updatedAppointment.doctorId)
      : [];
    if (offered.length > 0) await notifyWaitlistOffers(offered, updatedAppointment.doctor);

    res.json({
      success: true,
      message: 'Appointment updated successfully',
      data: { ...updatedAppointment, offered },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/appointments/:id
 * Cancel/delete appointment
 */
export const deleteAppointment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const cancelReason = req.body?.reason ? String(req.body.reason).trim().slice(0, 300) : null;

    const appointment = await prisma.appointment.findUnique({
      where: { id },
      include: { patient: { select: { id: true, firstName: true, lastName: true } }, doctor: { select: { id: true, firstName: true, lastName: true } } },
    });
    if (!appointment) throw new ApiError(404, 'Appointment not found');

    const canDelete =
      userRole === 'ADMIN' ||
      userRole === 'FRONT_DESK' ||
      appointment.patientId === userId ||
      appointment.doctorId === userId;
    if (!canDelete) throw new ApiError(403, 'You do not have permission to cancel this appointment');

    if (appointment.status === 'CANCELLED') {
      res.json({ success: true, message: 'Appointment is already cancelled.', data: { offered: [] } });
      return;
    }
    if (appointment.status === 'COMPLETED' || appointment.status === 'CHECKED_IN') {
      throw new ApiError(409, `An appointment that is ${appointment.status.toLowerCase().replace('_', ' ')} cannot be cancelled.`);
    }

    const defaultReason = userRole === 'PATIENT' ? 'Cancelled by patient' : userRole === 'DOCTOR' ? 'Cancelled by doctor' : 'Cancelled by front desk';
    const cancelled = await prisma.appointment.update({
      where: { id },
      data: {
        status: AppointmentStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledById: userId,
        cancelReason: cancelReason || defaultReason,
      },
    });

    await logActivity(userId, 'APPOINTMENT_CANCELLED', 'appointments', id, {
      patientId: appointment.patientId,
      doctorId: appointment.doctorId,
      scheduledAt: appointment.scheduledAt.toISOString(),
      reason: cancelled.cancelReason,
      cancelledByRole: userRole,
    }, req);
    await notifyAppointmentCancelled({ ...cancelled, patient: appointment.patient, doctor: appointment.doctor }, userId);

    const offered = await offerWaitlistForDoctor(appointment.doctorId);
    if (offered.length > 0) await notifyWaitlistOffers(offered, appointment.doctor);

    res.json({
      success: true,
      message: 'Appointment cancelled successfully',
      data: { appointment: cancelled, offered },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/appointments/:id/reschedule
 * Move an appointment to a new time (and optionally another doctor). Validates the new slot like a fresh booking.
 */
export const rescheduleAppointment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const { scheduledAt, doctorId, duration, reason } = req.body;

    if (!scheduledAt) throw new ApiError(400, 'A new scheduled time is required.');
    const appointment = await prisma.appointment.findUnique({ where: { id } });
    if (!appointment) throw new ApiError(404, 'Appointment not found');

    const isPatient = userRole === 'PATIENT' && appointment.patientId === userId;
    const isDoctor = userRole === 'DOCTOR' && appointment.doctorId === userId;
    const isStaff = ['ADMIN', 'FRONT_DESK'].includes(userRole);
    if (!isPatient && !isDoctor && !isStaff) {
      throw new ApiError(403, 'You do not have permission to reschedule this appointment');
    }
    if (!['SCHEDULED', 'CONFIRMED'].includes(appointment.status)) {
      throw new ApiError(409, `An appointment that is ${appointment.status.toLowerCase().replace('_', ' ')} cannot be rescheduled.`);
    }
    const targetDoctorId = doctorId && String(doctorId) !== appointment.doctorId ? String(doctorId) : appointment.doctorId;
    if (targetDoctorId !== appointment.doctorId && !isStaff) {
      throw new ApiError(403, 'Only front desk or an admin can move an appointment to a different doctor.');
    }
    if (targetDoctorId !== appointment.doctorId) {
      const doctor = await prisma.user.findFirst({ where: { id: targetDoctorId, role: 'DOCTOR', status: 'ACTIVE' } });
      if (!doctor) throw new ApiError(404, 'Doctor not found');
    }

    const { scheduled, duration: newDuration } = await assertSlotBookable({
      doctorId: targetDoctorId,
      patientId: appointment.patientId,
      scheduledAt: new Date(scheduledAt),
      duration: typeof duration === 'number' ? duration : isStaff ? appointment.duration : undefined,
      excludeAppointmentId: appointment.id,
    });

    const updated = await prisma.appointment.update({
      where: { id },
      data: {
        doctorId: targetDoctorId,
        scheduledAt: scheduled,
        duration: newDuration,
        status: AppointmentStatus.SCHEDULED,
        rescheduledAt: new Date(),
        rescheduleCount: { increment: 1 },
        ...(reason !== undefined ? { reason: reason ? String(reason).trim().slice(0, 500) : null } : {}),
      },
      include: appointmentInclude,
    });

    await logActivity(userId, 'APPOINTMENT_RESCHEDULED', 'appointments', id, {
      patientId: appointment.patientId,
      from: appointment.scheduledAt.toISOString(),
      to: scheduled.toISOString(),
      fromDoctorId: appointment.doctorId,
      toDoctorId: targetDoctorId,
      byRole: userRole,
    }, req);
    await notifyAppointmentRescheduled(
      { ...updated, doctor: updated.doctor ? { ...updated.doctor, role: 'DOCTOR' } : null, patient: { ...updated.patient, role: 'PATIENT' } },
      userId,
      { scheduledAt: appointment.scheduledAt, doctorId: appointment.doctorId }
    );

    res.status(200).json({ success: true, message: 'Appointment rescheduled successfully', data: updated });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/appointments/doctors/available
 * Get available doctors for appointments
 */
export const getAvailableDoctors = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const doctors = await prisma.user.findMany({
      where: {
        role: 'DOCTOR',
        status: 'ACTIVE',
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        doctorProfile: {
          select: {
            specialization: true,
            department: true,
            licenseNumber: true,
          },
        },
      },
      orderBy: {
        lastName: 'asc',
      },
    });

    res.json({
      success: true,
      data: doctors,
    });
  } catch (error) {
    next(error);
  }
};
