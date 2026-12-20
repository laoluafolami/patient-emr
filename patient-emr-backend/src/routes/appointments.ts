import { Router } from 'express';
import prisma from '../lib/prisma';
import {
  createAppointment,
  getAppointments,
  getAppointmentById,
  updateAppointment,
  deleteAppointment,
  getAvailableDoctors,
} from '../controllers/appointmentController';
import { authenticate, patientOnly, doctorOnly, staffOnly } from '../middleware/auth';
import { loadSettings } from '../utils/settings';

const router = Router();

// All routes require authentication
router.use(authenticate);

// Get available doctors (all authenticated users)
router.get('/doctors/available', getAvailableDoctors);

// Available time slots for a doctor on a given date (YYYY-MM-DD)
router.get('/slots', async (req, res, next) => {
  try {
    const { doctorId, date } = req.query as { doctorId?: string; date?: string };
    if (!doctorId || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ success: false, message: 'doctorId and date (YYYY-MM-DD) are required.' });
      return;
    }

    const doctor = await prisma.user.findFirst({ where: { id: doctorId, role: 'DOCTOR', status: 'ACTIVE' } });
    if (!doctor) {
      res.status(404).json({ success: false, message: 'Doctor not found.' });
      return;
    }

    const { appointmentDuration, maxPerDay, advanceBookingDays } = await loadSettings();
    const dayStart = new Date(`${date}T00:00:00`);
    const dayEnd = new Date(`${date}T23:59:59.999`);
    if (dayStart.getTime() > Date.now() + advanceBookingDays * 86400000) {
      res.status(400).json({ success: false, message: `Appointments can only be booked up to ${advanceBookingDays} days ahead.` });
      return;
    }
    const booked = await prisma.appointment.findMany({
      where: { doctorId, status: { not: 'CANCELLED' }, scheduledAt: { gte: dayStart, lte: dayEnd } },
      select: { scheduledAt: true, duration: true },
    });

    const now = new Date();
    const slots: Array<{ label: string; scheduledAt: string; available: boolean }> = [];

    const dayFull = booked.length >= maxPerDay;
    for (const [startHour, endHour] of [[9, 12], [14, 17]] as Array<[number, number]>) {
      for (let minutes = startHour * 60; minutes < endHour * 60; minutes += appointmentDuration) {
        const slotStart = new Date(`${date}T00:00:00`);
        slotStart.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
        const slotEnd = new Date(slotStart.getTime() + appointmentDuration * 60000);

        const overlaps = booked.some((apt) => {
          const aptStart = new Date(apt.scheduledAt);
          const aptEnd = new Date(aptStart.getTime() + (apt.duration || 30) * 60000);
          return slotStart < aptEnd && slotEnd > aptStart;
        });
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        const label = `${hours % 12 === 0 ? 12 : hours % 12}:${String(mins).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
        slots.push({
          label,
          scheduledAt: slotStart.toISOString(),
          available: !dayFull && !overlaps && slotStart.getTime() > now.getTime(),
        });
      }
    }

    res.json({ success: true, data: { doctorId, date, slots } });
  } catch (error) {
    next(error);
  }
});

// Create appointment (patients only)
router.post('/', patientOnly, createAppointment);

// Get appointments (filtered by role)
router.get('/', getAppointments);

// Get appointment by ID
router.get('/:id', getAppointmentById);

// Update appointment
router.patch('/:id', updateAppointment);

// Cancel appointment
router.delete('/:id', deleteAppointment);

export default router;
