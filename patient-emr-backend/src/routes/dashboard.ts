import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { startOfDay, endOfDay } from '../utils/clinical';
import { ApiError } from '../middleware/errorHandler';
import { carePatientProfileIds } from '../utils/access';

const router = Router();
router.use(authenticate);

const appointmentInclude = {
  patient: { select: { id: true, firstName: true, lastName: true, patientProfile: { select: { patientId: true } } } },
  doctor: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      doctorProfile: { select: { specialization: true, department: true } },
    },
  },
  consultation: { select: { id: true, status: true } },
} as const;

const patientDashboard = async (userId: string) => {
  const profile = await prisma.patientProfile.findUnique({ where: { userId } });
  if (!profile) throw new ApiError(404, 'Patient profile not found.');
  const now = new Date();

  const [upcomingAppointments, pastAppointments, latestVitals, labResults, prescriptions, recentMessages, unreadMessages, records] =
    await Promise.all([
      prisma.appointment.findMany({
        where: { patientId: userId, scheduledAt: { gte: now }, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
        orderBy: { scheduledAt: 'asc' },
        take: 5,
        include: appointmentInclude,
      }),
      prisma.appointment.findMany({
        where: { patientId: userId, OR: [{ scheduledAt: { lt: now } }, { status: { in: ['COMPLETED', 'CANCELLED', 'NO_SHOW'] } }] },
        orderBy: { scheduledAt: 'desc' },
        take: 5,
        include: appointmentInclude,
      }),
      prisma.vitalSign.findMany({
        where: { patientProfileId: profile.id },
        orderBy: { recordedAt: 'desc' },
        take: 10,
      }),
      prisma.labResult.findMany({
        where: { patientProfileId: profile.id, status: { in: ['COMPLETED', 'REVIEWED'] } },
        orderBy: { testDate: 'desc' },
        take: 5,
        include: { doctorProfile: { select: { user: { select: { firstName: true, lastName: true } } } } },
      }),
      prisma.prescription.findMany({
        where: { patientProfileId: profile.id },
        orderBy: { startDate: 'desc' },
        take: 10,
        include: { doctorProfile: { select: { user: { select: { firstName: true, lastName: true } } } } },
      }),
      prisma.message.findMany({
        where: { OR: [{ senderId: userId }, { receiverId: userId }] },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          sender: { select: { id: true, firstName: true, lastName: true, role: true } },
          receiver: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
      }),
      prisma.message.count({ where: { receiverId: userId, isRead: false } }),
      prisma.patientRecord.findMany({
        where: { patientProfileId: profile.id },
        orderBy: { recordedAt: 'desc' },
        take: 5,
      }),
    ]);

  return {
    profile: {
      patientId: profile.patientId,
      bloodType: profile.bloodType,
      allergies: profile.allergies,
      emergencyContact: profile.emergencyContact,
      emergencyPhone: profile.emergencyPhone,
      address: profile.address,
    },
    upcomingAppointments,
    pastAppointments,
    latestVitals,
    labResults,
    prescriptions,
    recentMessages,
    unreadMessages,
    records,
  };
};

const doctorDashboard = async (userId: string) => {
  const doctorProfile = await prisma.doctorProfile.findUnique({ where: { userId } });
  if (!doctorProfile) throw new ApiError(403, 'A doctor profile is required.');
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const careProfileIds = (await carePatientProfileIds(userId, 'DOCTOR')) || [];

  const [todayAppointments, upcomingAppointments, consultations, appointmentPatients, recentReports, pendingLabs, unreadMessages] =
    await Promise.all([
      prisma.appointment.findMany({
        where: { doctorId: userId, scheduledAt: { gte: todayStart, lte: todayEnd } },
        orderBy: { scheduledAt: 'asc' },
        include: appointmentInclude,
      }),
      prisma.appointment.findMany({
        where: { doctorId: userId, scheduledAt: { gte: now }, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
        orderBy: { scheduledAt: 'asc' },
        take: 5,
        include: appointmentInclude,
      }),
      prisma.consultation.findMany({
        where: { patientProfileId: { in: careProfileIds } },
        orderBy: { startedAt: 'desc' },
        take: 20,
        include: {
          patientProfile: { select: { patientId: true, user: { select: { id: true, firstName: true, lastName: true } } } },
        },
      }),
      prisma.appointment.findMany({ where: { doctorId: userId }, select: { patientId: true }, distinct: ['patientId'] }),
      prisma.report.findMany({
        where: { consultation: { patientProfileId: { in: careProfileIds } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          consultation: {
            select: { patientProfile: { select: { user: { select: { firstName: true, lastName: true } } } } },
          },
        },
      }),
      prisma.labResult.count({ where: { patientProfileId: { in: careProfileIds } } }),
      prisma.message.count({ where: { receiverId: userId, isRead: false } }),
    ]);

  const patientIds = new Set<string>(appointmentPatients.map((a) => a.patientId));
  consultations.forEach((c) => patientIds.add(c.patientProfile.user.id));

  return {
    doctorProfile: { doctorId: doctorProfile.doctorId, specialization: doctorProfile.specialization, department: doctorProfile.department },
    todayAppointments,
    upcomingAppointments,
    recentConsultations: consultations.slice(0, 5),
    totalPatients: patientIds.size,
    consultationsToday: consultations.filter((c) => c.startedAt >= todayStart && c.startedAt <= todayEnd).length,
    completedToday: consultations.filter((c) => c.status === 'completed' && c.completedAt && c.completedAt >= todayStart && c.completedAt <= todayEnd).length,
    recentReports,
    pendingLabs,
    unreadMessages,
  };
};

const nurseDashboard = async (userId: string) => {
  const nurseProfile = await prisma.nurseProfile.findUnique({ where: { userId } });
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const careProfileIds = (await carePatientProfileIds(userId, 'NURSE')) || [];

  const [todayAppointments, totalPatients, vitalsToday, recentVitals, recentRecords, unreadMessages] = await Promise.all([
    prisma.appointment.findMany({
      where: { scheduledAt: { gte: todayStart, lte: todayEnd }, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
      orderBy: { scheduledAt: 'asc' },
      include: appointmentInclude,
    }),
    prisma.user.count({ where: { role: 'PATIENT', status: 'ACTIVE' } }),
    prisma.vitalSign.count({ where: { recordedAt: { gte: todayStart, lte: todayEnd } } }),
    prisma.vitalSign.findMany({
      where: { patientProfileId: { in: careProfileIds } },
      orderBy: { recordedAt: 'desc' },
      take: 6,
      include: {
        patientProfile: { select: { patientId: true, user: { select: { firstName: true, lastName: true } } } },
        nurseProfile: { select: { user: { select: { firstName: true, lastName: true } } } },
      },
    }),
    prisma.patientRecord.findMany({
      where: { patientProfileId: { in: careProfileIds } },
      orderBy: { recordedAt: 'desc' },
      take: 5,
      include: {
        patientProfile: { select: { patientId: true, user: { select: { firstName: true, lastName: true } } } },
        nurseProfile: { select: { user: { select: { firstName: true, lastName: true } } } },
      },
    }),
    prisma.message.count({ where: { receiverId: userId, isRead: false } }),
  ]);

  return {
    nurseProfile: nurseProfile ? { nurseId: nurseProfile.nurseId, department: nurseProfile.department } : null,
    todayAppointments,
    totalPatients,
    vitalsToday,
    recentVitals,
    recentRecords,
    unreadMessages,
  };
};

const adminDashboard = async (organisationId: string) => {
  const now = new Date();
  const todayStart = startOfDay(now);
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    activeUsers,
    usersByRole,
    appointmentsToday,
    totalAppointments,
    eventsToday,
    failedLogins24h,
    recentUsers,
    recentActivity,
    activeSessions,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { status: 'ACTIVE' } }),
    prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
    prisma.appointment.count({ where: { scheduledAt: { gte: todayStart } } }),
    prisma.appointment.count(),
    prisma.activityLog.count({ where: { createdAt: { gte: todayStart } } }),
    prisma.activityLog.count({ where: { action: 'LOGIN_FAILED', createdAt: { gte: last24h } } }),
    prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, firstName: true, lastName: true, email: true, role: true, status: true, createdAt: true },
    }),
    prisma.activityLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { user: { select: { firstName: true, lastName: true, role: true } } },
    }),
    prisma.session.count({ where: { expiresAt: { gt: now }, user: { organisationId } } }),
  ]);

  return {
    stats: {
      totalUsers,
      activeUsers,
      usersByRole: usersByRole.reduce((acc, row) => ({ ...acc, [row.role]: row._count._all }), {} as Record<string, number>),
      appointmentsToday,
      totalAppointments,
      eventsToday,
      failedLogins24h,
      activeSessions,
    },
    recentUsers,
    recentActivity,
  };
};

// GET /api/dashboard — role-aware aggregate dashboard payload
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    let data: unknown;
    switch (req.user!.role) {
      case 'PATIENT':
        data = await patientDashboard(req.user!.userId);
        break;
      case 'DOCTOR':
        data = await doctorDashboard(req.user!.userId);
        break;
      case 'NURSE':
        data = await nurseDashboard(req.user!.userId);
        break;
      case 'ADMIN':
        data = await adminDashboard(req.user!.organisationId);
        break;
      default:
        throw new ApiError(403, 'Unsupported role.');
    }
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export default router;
