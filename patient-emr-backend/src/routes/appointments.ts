import { Router } from 'express';
import prisma from '../lib/prisma';
import {
  createAppointment,
  getAppointments,
  getAppointmentById,
  updateAppointment,
  deleteAppointment,
  rescheduleAppointment,
  getAvailableDoctors,
} from '../controllers/appointmentController';
import { authenticate } from '../middleware/auth';
import { listSlots } from '../utils/scheduling';

const router = Router();

router.use(authenticate);

// Get available doctors (all authenticated users)
router.get('/doctors/available', getAvailableDoctors);

// Available time slots for a doctor on a given date (YYYY-MM-DD). Pass excludeId when rescheduling so the current slot stays selectable.
router.get('/slots', async (req, res, next) => {
  try {
    const { doctorId, date, excludeId } = req.query as { doctorId?: string; date?: string; excludeId?: string };
    if (!doctorId || !date) {
      res.status(400).json({ success: false, message: 'doctorId and date (YYYY-MM-DD) are required.' });
      return;
    }
    const doctor = await prisma.user.findFirst({ where: { id: doctorId, role: 'DOCTOR', status: 'ACTIVE' } });
    if (!doctor) {
      res.status(404).json({ success: false, message: 'Doctor not found.' });
      return;
    }
    const data = await listSlots(doctorId, date, excludeId || undefined);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// Create appointment (patients for themselves; front desk / admin on behalf of a patient)
router.post('/', createAppointment);

// Get appointments (filtered by role)
router.get('/', getAppointments);

// Get appointment by ID
router.get('/:id', getAppointmentById);

// Reschedule (new time and optionally another doctor)
router.post('/:id/reschedule', rescheduleAppointment);

// Update appointment (status, notes)
router.patch('/:id', updateAppointment);

// Cancel appointment
router.delete('/:id', deleteAppointment);

export default router;
