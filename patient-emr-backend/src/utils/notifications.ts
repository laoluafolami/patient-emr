import prisma from '../lib/prisma';
import { emitToUser } from '../lib/realtime';
import { emailBrandName, sendEmail } from './email';

export type NotificationType =
  | 'APPOINTMENT_BOOKED'
  | 'APPOINTMENT_RESCHEDULED'
  | 'APPOINTMENT_CANCELLED'
  | 'WAITLIST_OFFER'
  | 'NEW_MESSAGE'
  | 'LAB_ORDER_CREATED'
  | 'LAB_RESULT_READY'
  | 'LAB_RESULT_REVIEWED'
  | 'DOCTOR_LEAVE'
  | 'PHARMACY_PRESCRIPTION_SENT'
  | 'PHARMACY_PAYMENT_REQUIRED'
  | 'MEDICATION_DISPENSED';

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  refId: string | null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
}

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string | null;
  refId?: string | null;
  /** Also send an email to the recipient. Skipped when the recipient has no address or is online in the app. */
  email?: boolean;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

type EmailSender = (message: EmailMessage) => Promise<void>;

export const roleBasePath = (role: string): string => {
  switch (role) {
    case 'DOCTOR':
      return '/doctor';
    case 'NURSE':
      return '/nurse';
    case 'FRONT_DESK':
      return '/frontdesk';
    case 'LAB_TECHNICIAN':
      return '/lab';
    case 'PHARMACIST':
      return '/pharmacy';
    case 'ACCOUNTS':
      return '/accounts';
    case 'ADMIN':
      return '/admin';
    default:
      return '/patient';
  }
};

/** Portal page a notification click should land on for each role (only patients and doctors have a messages page). */
export const roleMessagesPath = (role: string): string => {
  switch (role) {
    case 'DOCTOR':
      return '/doctor/messages';
    case 'NURSE':
      return '/nurse/dashboard';
    case 'FRONT_DESK':
      return '/frontdesk/queue';
    case 'LAB_TECHNICIAN':
      return '/lab/bench';
    case 'PHARMACIST':
      return '/pharmacy/queue';
    case 'ACCOUNTS':
      return '/accounts/billing';
    case 'ADMIN':
      return '/admin/dashboard';
    default:
      return '/patient/messages';
  }
};

/** Human-readable local time used in notification titles, bodies and emails. */
export const formatWhen = (date: Date | string): string => {
  const d = new Date(date);
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const renderEmail = (title: string, body: string, link: string | null, clinicName = 'MediCore EMR'): string => {
  const appUrl = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
  const url = link && appUrl ? `${appUrl}${link}` : '';
  const brand = escapeHtml(clinicName);
  return `
    <div style="font-family:Segoe UI,Helvetica,Arial,sans-serif;background:#f5f7fa;padding:24px">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb">
        <div style="height:6px;background:linear-gradient(90deg,#0ea5e9,#22d3ee)"></div>
        <div style="padding:24px">
          <p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#64748b">${brand}</p>
          <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a">${escapeHtml(title)}</h2>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155">${escapeHtml(body)}</p>
          ${url ? `<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#0ea5e9;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600">Open in ${brand}</a>` : ''}
          <p style="margin:20px 0 0;font-size:12px;color:#94a3b8">This is an automated message from ${brand}. Please do not reply to this email.</p>
        </div>
      </div>
    </div>`;
};

const defaultEmailSender: EmailSender = async (message) => {
  if (!process.env.SMTP_HOST && process.env.NODE_ENV !== 'production') {
    // No SMTP server configured in development: log a trace instead of creating an Ethereal mailbox per notification.
    if (process.env.NODE_ENV !== 'test') {
      console.log(`📧 [notification email not sent — SMTP_HOST unset] to=${message.to} subject="${message.subject}"`);
    }
    return;
  }
  await sendEmail(message);
};

let emailSender: EmailSender = defaultEmailSender;

/** Test hook: capture outgoing notification emails instead of sending them. */
export const setEmailSenderForTests = (sender: EmailSender): void => {
  emailSender = sender;
};

export const resetEmailSender = (): void => {
  emailSender = defaultEmailSender;
};

/**
 * Creates an in-app notification, pushes it to any open realtime connection for that user,
 * and optionally emails them. Never throws: a failed notification must not undo the clinical
 * action that triggered it.
 */
export const createNotification = async (input: CreateNotificationInput): Promise<NotificationRecord | null> => {
  try {
    const notification = await prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title.slice(0, 200),
        body: input.body.slice(0, 1000),
        link: input.link ?? null,
        refId: input.refId ?? null,
      },
    });
    emitToUser(input.userId, 'notification', notification);

    if (input.email) {
      const recipient = await prisma.user.findUnique({
        where: { id: input.userId },
        select: { email: true, organisationId: true },
      });
      if (recipient?.email) {
        const organisation = await prisma.organisation.findUnique({
          where: { id: recipient.organisationId },
          select: { name: true, displayName: true },
        });
        const brand = emailBrandName(organisation);
        const text = `${input.title}\n\n${input.body}\n\n— ${brand}`;
        try {
          await emailSender({
            to: recipient.email,
            subject: input.title,
            text,
            html: renderEmail(input.title, input.body, input.link ?? null, brand),
          });
        } catch (error) {
          console.error('Notification email failed:', error);
        }
      }
    }
    return notification;
  } catch (error) {
    console.error('Failed to create notification:', error);
    return null;
  }
};

/** Creates each notification in turn; failures are already swallowed inside createNotification. */
export const notify = async (inputs: CreateNotificationInput[]): Promise<void> => {
  await Promise.all(inputs.map((input) => createNotification(input)));
};

interface PersonRef {
  id: string;
  firstName: string;
  lastName: string;
  role?: string;
}

interface AppointmentNotifyShape {
  id: string;
  scheduledAt: Date | string;
  doctorId: string;
  patientId: string;
  patient?: PersonRef | null;
  doctor?: PersonRef | null;
  cancelReason?: string | null;
}

const fullName = (person: PersonRef | null | undefined, fallback = 'A patient'): string =>
  person ? `${person.firstName} ${person.lastName}`.trim() || fallback : fallback;

export const notifyAppointmentBooked = async (appointment: AppointmentNotifyShape, actorId: string, actorRole: string): Promise<void> => {
  const when = formatWhen(appointment.scheduledAt);
  const doctorName = fullName(appointment.doctor, 'your doctor');
  const inputs: CreateNotificationInput[] = [];

  if (appointment.doctorId !== actorId) {
    inputs.push({
      userId: appointment.doctorId,
      type: 'APPOINTMENT_BOOKED',
      title: `New appointment: ${fullName(appointment.patient)}`,
      body: `${fullName(appointment.patient)} booked ${when}.`,
      link: `${roleBasePath(appointment.doctor?.role || 'DOCTOR')}/schedule`,
      refId: appointment.id,
      email: true,
    });
  }
  if (appointment.patientId !== actorId) {
    inputs.push({
      userId: appointment.patientId,
      type: 'APPOINTMENT_BOOKED',
      title: 'Appointment confirmed',
      body: `Your appointment with Dr. ${doctorName} is confirmed for ${when}.`,
      link: `${roleBasePath(appointment.patient?.role || 'PATIENT')}/appointments`,
      refId: appointment.id,
      email: true,
    });
  } else if (actorRole === 'PATIENT') {
    // Self-booked: still confirm in-app so it shows in the bell.
    inputs.push({
      userId: appointment.patientId,
      type: 'APPOINTMENT_BOOKED',
      title: 'Appointment confirmed',
      body: `Your appointment with Dr. ${doctorName} is confirmed for ${when}.`,
      link: '/patient/appointments',
      refId: appointment.id,
    });
  }
  await notify(inputs);
};

export const notifyAppointmentRescheduled = async (
  appointment: AppointmentNotifyShape,
  actorId: string,
  previous: { scheduledAt: Date | string; doctorId: string }
): Promise<void> => {
  const when = formatWhen(appointment.scheduledAt);
  const doctorName = fullName(appointment.doctor, 'the doctor');
  const inputs: CreateNotificationInput[] = [];

  if (appointment.doctorId !== actorId) {
    inputs.push({
      userId: appointment.doctorId,
      type: 'APPOINTMENT_RESCHEDULED',
      title: `${fullName(appointment.patient)} rescheduled`,
      body: `Moved to ${when} with Dr. ${doctorName}.`,
      link: `${roleBasePath(appointment.doctor?.role || 'DOCTOR')}/schedule`,
      refId: appointment.id,
      email: true,
    });
  }
  // A doctor who moved the appointment elsewhere should still be told it was taken off their list.
  if (previous.doctorId !== appointment.doctorId && previous.doctorId !== actorId) {
    inputs.push({
      userId: previous.doctorId,
      type: 'APPOINTMENT_RESCHEDULED',
      title: 'Appointment moved to another doctor',
      body: `${fullName(appointment.patient)} was moved to Dr. ${doctorName} (${when}).`,
      link: '/doctor/schedule',
      refId: appointment.id,
    });
  }
  if (appointment.patientId !== actorId) {
    inputs.push({
      userId: appointment.patientId,
      type: 'APPOINTMENT_RESCHEDULED',
      title: 'Appointment rescheduled',
      body: `Your appointment with Dr. ${doctorName} is now ${when}.`,
      link: '/patient/appointments',
      refId: appointment.id,
      email: true,
    });
  }
  await notify(inputs);
};

export const notifyAppointmentCancelled = async (appointment: AppointmentNotifyShape, actorId: string): Promise<void> => {
  const when = formatWhen(appointment.scheduledAt);
  const reason = appointment.cancelReason ? ` Reason: ${appointment.cancelReason}.` : '';
  const inputs: CreateNotificationInput[] = [];

  if (appointment.doctorId !== actorId) {
    inputs.push({
      userId: appointment.doctorId,
      type: 'APPOINTMENT_CANCELLED',
      title: `Appointment cancelled: ${fullName(appointment.patient)}`,
      body: `The appointment on ${when} was cancelled.${reason}`,
      link: '/doctor/schedule',
      refId: appointment.id,
      email: true,
    });
  }
  if (appointment.patientId !== actorId) {
    inputs.push({
      userId: appointment.patientId,
      type: 'APPOINTMENT_CANCELLED',
      title: 'Appointment cancelled',
      body: `Your appointment on ${when} was cancelled.${reason} You can book a new time or join the waitlist.`,
      link: '/patient/appointments',
      refId: appointment.id,
      email: true,
    });
  }
  await notify(inputs);
};

export const notifyWaitlistOffers = async (
  offered: { id: string; patientId: string; patient?: PersonRef | null }[],
  doctor: { id: string; firstName: string; lastName: string } | null | undefined
): Promise<void> => {
  const doctorName = fullName(doctor, 'your doctor');
  await notify(
    offered.map((entry) => ({
      userId: entry.patientId,
      type: 'WAITLIST_OFFER' as const,
      title: 'A slot has opened up',
      body: `Good news — a slot with Dr. ${doctorName} became available. Book it now before it goes.`,
      link: '/patient/appointments',
      refId: entry.id,
      email: true,
    }))
  );
};

export const notifyDoctorLeave = async (
  leave: { id: string; doctorId: string; startDate: Date | string; endDate: Date | string; reason?: string | null },
  doctor: { id: string; firstName: string; lastName: string } | null | undefined,
  cancelled: AppointmentNotifyShape[],
  actorId: string
): Promise<void> => {
  const start = formatWhen(leave.startDate);
  const end = formatWhen(leave.endDate);
  const doctorName = fullName(doctor, 'The doctor');
  const inputs: CreateNotificationInput[] = [];
  const leaveReason = leave.reason ? ` (${leave.reason})` : '';

  if (leave.doctorId !== actorId) {
    inputs.push({
      userId: leave.doctorId,
      type: 'DOCTOR_LEAVE',
      title: 'Time off recorded',
      body: `Time off was recorded for you from ${start} to ${end}${leaveReason}.`,
      link: '/doctor/schedule',
      refId: leave.id,
      email: true,
    });
  }
  for (const appointment of cancelled) {
    inputs.push({
      userId: appointment.patientId,
      type: 'APPOINTMENT_CANCELLED',
      title: 'Appointment cancelled — doctor on leave',
      body: `Dr. ${doctorName} is unavailable on ${formatWhen(appointment.scheduledAt)}. Your appointment was cancelled and the waitlist has been notified. Please book another time.`,
      link: '/patient/appointments',
      refId: appointment.id,
      email: true,
    });
  }
  await notify(inputs);
};

export const notifyLabOrderCreated = async (
  order: { id: string; tests?: string[]; patientName?: string }
): Promise<void> => {
  try {
    // The lab bench is shared by every active technician; notify them all.
    const technicians = await prisma.user.findMany({
      where: { role: 'LAB_TECHNICIAN', status: 'ACTIVE' },
      select: { id: true },
    });
    if (technicians.length === 0) return;
    const tests = order.tests && order.tests.length > 0 ? order.tests.join(', ') : 'Lab tests';
    const patient = order.patientName ? ` for ${order.patientName}` : '';
    await notify(
      technicians.map((tech) => ({
        userId: tech.id,
        type: 'LAB_ORDER_CREATED' as const,
        title: 'New lab order',
        body: `${tests}${patient} ordered. Sample collection is pending.`,
        link: '/lab/bench',
        refId: order.id,
      }))
    );
  } catch (error) {
    console.error('Failed to notify lab technicians:', error);
  }
};

export const notifyLabResultReady = async (order: { id: string; orderedById: string; patientName?: string }): Promise<void> => {
  await notify([
    {
      userId: order.orderedById,
      type: 'LAB_RESULT_READY',
      title: 'Lab results ready for review',
      body: `Results${order.patientName ? ` for ${order.patientName}` : ''} have been entered and are waiting for your review.`,
      link: '/doctor/lab-results',
      refId: order.id,
      email: true,
    },
  ]);
};

export const notifyLabResultReviewed = async (order: { id: string; patientId: string | null; doctor?: PersonRef | null }): Promise<void> => {
  if (!order.patientId) return;
  await notify([
    {
      userId: order.patientId,
      type: 'LAB_RESULT_REVIEWED',
      title: 'Your results have been reviewed',
      body: `Dr. ${fullName(order.doctor, 'your doctor')} has reviewed your lab results. You can view them in your records.`,
      link: '/patient/lab-results',
      refId: order.id,
      email: true,
    },
  ]);
};

export const notifyNewMessage = async (input: {
  receiverId: string;
  receiverRole?: string;
  sender: PersonRef;
  message: { id: string; subject?: string | null; content: string };
}): Promise<void> => {
  const senderName = fullName(input.sender, 'Someone');
  const preview = input.message.content.length > 140 ? `${input.message.content.slice(0, 137)}…` : input.message.content;
  await notify([
    {
      userId: input.receiverId,
      type: 'NEW_MESSAGE',
      title: `New message from ${senderName}`,
      body: input.message.subject ? `${input.message.subject} — ${preview}` : preview,
      link: roleMessagesPath(input.receiverRole || 'PATIENT'),
      refId: input.message.id,
    },
  ]);
};

export const notifyPharmacyPrescriptionSent = async (input: {
  dispenseId: string;
  patientName: string;
  medicationName: string;
  quantity: number;
}): Promise<void> => {
  try {
    const pharmacists = await prisma.user.findMany({
      where: { role: 'PHARMACIST', status: 'ACTIVE' },
      select: { id: true },
    });
    if (pharmacists.length === 0) return;
    await notify(
      pharmacists.map((pharmacist) => ({
        userId: pharmacist.id,
        type: 'PHARMACY_PRESCRIPTION_SENT' as const,
        title: 'New prescription to dispense',
        body: `${input.medicationName} x ${input.quantity} for ${input.patientName}. Confirm payment (or HMO approval), then dispense.`,
        link: '/pharmacy/queue',
        refId: input.dispenseId,
      }))
    );
  } catch (error) {
    console.error('Failed to notify pharmacists:', error);
  }
};

export const notifyPharmacyPaymentRequired = async (input: {
  patientUserId: string;
  invoiceId: string;
  medicationName: string;
  amountLabel: string;
}): Promise<void> => {
  try {
    await createNotification({
      userId: input.patientUserId,
      type: 'PHARMACY_PAYMENT_REQUIRED',
      title: 'Medication awaiting payment',
      body: `${input.medicationName} is waiting at the pharmacy. Pay ${input.amountLabel} at Accounts or the front desk to collect it.`,
      link: '/patient/billing',
      refId: input.invoiceId,
      email: true,
    });
  } catch (error) {
    console.error('Failed to notify patient of pharmacy payment:', error);
  }
};

export const notifyMedicationDispensed = async (input: {
  patientUserId: string;
  patientName: string;
  doctorUserId?: string | null;
  medicationName: string;
  quantity: number;
  visitComplete: boolean;
}): Promise<void> => {
  try {
    const inputs: CreateNotificationInput[] = [
      {
        userId: input.patientUserId,
        type: 'MEDICATION_DISPENSED',
        title: 'Medication dispensed',
        body: `${input.medicationName} x ${input.quantity} has been handed out by the pharmacy.`,
        link: '/patient/prescriptions',
      },
    ];
    if (input.doctorUserId) {
      inputs.push({
        userId: input.doctorUserId,
        type: 'MEDICATION_DISPENSED',
        title: 'Prescription dispensed',
        body: `${input.patientName}: ${input.medicationName} x ${input.quantity} was dispensed by the pharmacy.`,
        link: '/doctor/prescriptions',
      });
    }
    await notify(inputs);
  } catch (error) {
    console.error('Failed to notify medication dispensed:', error);
  }
};
