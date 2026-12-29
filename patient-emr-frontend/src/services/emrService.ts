import apiClient from './apiClient';

// ── Shared types ────────────────────────────────────────────────────────────
export type Role = 'PATIENT' | 'NURSE' | 'DOCTOR' | 'ADMIN' | 'FRONT_DESK' | 'LAB_TECHNICIAN' | 'ACCOUNTS' | 'PHARMACIST';

export interface UserBrief {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string | null;
  role?: Role;
  dateOfBirth?: string | null;
  doctorProfile?: { specialization?: string; department?: string } | null;
  nurseProfile?: { department?: string } | null;
  patientProfile?: PatientProfileInfo | null;
  _count?: { patientAppointments?: number; receivedMessages?: number };
}

export interface PatientProfileInfo {
  id?: string;
  patientId: string;
  bloodType?: string | null;
  allergies?: string | null;
  emergencyContact?: string | null;
  emergencyPhone?: string | null;
  address?: string | null;
  insuranceNumber?: string | null;
  hmoProvider?: string | null;
  hmoPlan?: string | null;
  hmoMemberId?: string | null;
}

export interface AppointmentDoctor {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  doctorProfile?: { specialization?: string; department?: string } | null;
}

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  scheduledAt: string;
  duration: number;
  status: 'SCHEDULED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW' | string;
  reason?: string | null;
  notes?: string | null;
  patient?: UserBrief;
  doctor?: AppointmentDoctor;
  consultation?: { id: string; status?: string } | null;
  rescheduledAt?: string | null;
  rescheduleCount?: number;
  cancelledAt?: string | null;
  cancelledById?: string | null;
  cancelReason?: string | null;
  createdAt?: string;
}

export interface TimeSlot {
  label: string;
  scheduledAt: string;
  available: boolean;
  reason?: 'leave' | 'day-full' | 'booked' | 'past';
}

export interface SlotDay {
  doctorId: string;
  date: string;
  dayStart: string;
  dayEnd: string;
  leave: { id: string; reason?: string | null } | null;
  slots: TimeSlot[];
}

export interface DoctorLeave {
  id: string;
  doctorId: string;
  startDate: string;
  endDate: string;
  reason?: string | null;
  cancelledAt?: string | null;
  createdAt?: string;
  doctor?: { id: string; firstName: string; lastName: string; doctorProfile?: { specialization?: string | null } | null };
}

export type WaitlistStatus = 'WAITING' | 'OFFERED' | 'BOOKED' | 'CANCELLED';

export interface WaitlistEntry {
  id: string;
  patientId: string;
  doctorId?: string | null;
  preferredDate?: string | null;
  reason?: string | null;
  status: WaitlistStatus;
  offeredAt?: string | null;
  appointmentId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  patient?: { id: string; firstName: string; lastName: string; phone?: string | null };
  doctor?: { id: string; firstName: string; lastName: string; doctorProfile?: { specialization?: string | null } | null } | null;
}

export interface VitalSign {
  id: string;
  patientProfileId: string;
  nurseProfileId?: string | null;
  temperature?: number | null;
  systolicBP?: number | null;
  diastolicBP?: number | null;
  heartRate?: number | null;
  respiratoryRate?: number | null;
  oxygenSaturation?: number | null;
  weight?: number | null;
  height?: number | null;
  notes?: string | null;
  recordedAt: string;
  patientProfile?: { patientId?: string; user?: UserBrief } | null;
  nurseProfile?: { user?: UserBrief } | null;
}

export interface LabValue {
  value: string;
  flag?: 'normal' | 'high' | 'low' | string;
}

export type LabResultsMap = Record<string, LabValue>;

export interface LabResult {
  id: string;
  patientProfileId: string;
  doctorProfileId?: string | null;
  testName: string;
  testDate: string;
  status: 'PENDING' | 'COMPLETED' | 'REVIEWED' | string;
  results?: string | null;
  fileUrl?: string | null;
  notes?: string | null;
  createdAt?: string;
  labOrderId?: string | null;
  resultedAt?: string | null;
  resultedById?: string | null;
  reviewedAt?: string | null;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  resultedBy?: UserBrief | null;
  patientProfile?: { patientId?: string; user?: UserBrief } | null;
  doctorProfile?: { user?: UserBrief; specialization?: string } | null;
}

export interface PrescriptionDispenseState {
  id: string;
  status: 'PENDING' | 'PARTIAL' | 'DISPENSED' | 'CANCELLED';
  quantity: number;
  quantityDispensed: number;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
  paymentCleared: boolean;
  paymentReason: string | null;
}

export interface Prescription {
  id: string;
  patientProfileId: string;
  doctorProfileId?: string | null;
  visitId?: string | null;
  drugId?: string | null;
  quantity?: number;
  medicationName: string;
  dosage: string;
  frequency: string;
  startDate: string;
  endDate?: string | null;
  instructions?: string | null;
  isActive: boolean;
  createdAt?: string;
  sentToPharmacyAt?: string | null;
  drug?: { id: string; name: string; form: string; strength?: string | null; unitPriceKobo: number } | null;
  dispense?: PrescriptionDispenseState | null;
  patientProfile?: { patientId?: string; user?: UserBrief } | null;
  doctorProfile?: { user?: UserBrief; specialization?: string } | null;
}

export interface Message {
  id: string;
  senderId: string;
  receiverId: string;
  subject?: string | null;
  content: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
  sender?: UserBrief | null;
  receiver?: UserBrief | null;
}

export interface Contact {
  id: string;
  firstName: string;
  lastName: string;
  role: Role;
  doctorProfile?: { specialization?: string; department?: string } | null;
  nurseProfile?: { department?: string } | null;
}

export interface PatientRecord {
  id: string;
  patientProfileId: string;
  nurseProfileId?: string | null;
  chiefComplaint?: string | null;
  symptoms?: string | null;
  observations?: string | null;
  notes?: string | null;
  recordedAt: string;
  patientProfile?: { patientId?: string; user?: UserBrief } | null;
  nurseProfile?: { user?: UserBrief } | null;
}

export interface Consultation {
  id: string;
  patientProfileId: string;
  doctorProfileId: string;
  appointmentId?: string | null;
  chiefComplaint?: string | null;
  diagnosis?: string | null;
  notes?: string | null;
  followUpDate?: string | null;
  status: 'in_progress' | 'completed' | string;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string;
  patientProfile?: { patientId?: string; bloodType?: string; allergies?: string; user?: UserBrief } | null;
  doctorProfile?: { specialization?: string; user?: UserBrief } | null;
  reports?: Report[];
  appointment?: { id: string; scheduledAt?: string; status?: string } | null;
  visit?: { id: string; status?: VisitStatus } | null;
  labOrders?: LabOrder[];
}

export interface Report {
  id: string;
  consultationId?: string | null;
  doctorProfileId?: string | null;
  title: string;
  content: string;
  createdAt: string;
  doctorProfile?: { specialization?: string; user?: UserBrief } | null;
  consultation?: {
    id: string;
    status?: string;
    startedAt?: string | null;
    completedAt?: string | null;
    chiefComplaint?: string | null;
    diagnosis?: string | null;
    patientProfile?: { patientId?: string; user?: UserBrief } | null;
  } | null;
}

export interface PatientDashboardData {
  profile: PatientProfileInfo;
  upcomingAppointments: Appointment[];
  pastAppointments: Appointment[];
  latestVitals: VitalSign[];
  labResults: LabResult[];
  prescriptions: Prescription[];
  recentMessages: Message[];
  unreadMessages: number;
  records: PatientRecord[];
}

export interface DoctorDashboardData {
  doctorProfile: { doctorId?: string; specialization?: string; department?: string } | null;
  todayAppointments: Appointment[];
  upcomingAppointments: Appointment[];
  recentConsultations: Consultation[];
  totalPatients: number;
  consultationsToday: number;
  completedToday: number;
  recentReports: Report[];
  pendingLabs: number;
  unreadMessages: number;
}

export interface NurseDashboardData {
  nurseProfile: { nurseId?: string; department?: string } | null;
  todayAppointments: Appointment[];
  totalPatients: number;
  vitalsToday: number;
  recentVitals: VitalSign[];
  recentRecords: PatientRecord[];
  unreadMessages: number;
}

export interface ActivityLogItem {
  id: string;
  userId?: string | null;
  action: string;
  resource?: string | null;
  resourceId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  user?: { id?: string; firstName: string; lastName: string; role: Role } | null;
}

export interface AdminDashboardData {
  stats: {
    totalUsers: number;
    activeUsers: number;
    usersByRole: Partial<Record<Role, number>>;
    appointmentsToday: number;
    totalAppointments: number;
    eventsToday: number;
    failedLogins24h: number;
    activeSessions: number;
  };
  recentUsers: Array<{ id: string; firstName: string; lastName: string; email: string; role: Role; status: string; createdAt: string }>;
  recentActivity: ActivityLogItem[];
}

export interface SystemSettingValues {
  appointmentDuration: number;
  maxPerDay: number;
  advanceBookingDays: number;
  sessionTimeout: number;
  maxLoginAttempts: number;
  allowDoctorBillingView: boolean;
  allowFrontDeskBillingView: boolean;
}

export interface FeatureFlags {
  allowDoctorBillingView: boolean;
  allowFrontDeskBillingView: boolean;
}

export interface SystemServiceStatus {
  key: string;
  name: string;
  icon?: string;
  status: 'operational' | 'degraded' | 'down' | string;
  uptime: string;
  responseTime: string;
  detail?: string;
}

export interface SystemMonitorData {
  generatedAt: string;
  overall: string;
  services: SystemServiceStatus[];
  metrics: Record<string, any>;
  responseSeries: Array<{ hour: string; avgMs: number; count: number }>;
  sampleCount: number;
  sessions: Array<{ id: string; user: string; role: Role; loginTime: string; expiresAt: string; ip?: string }>;
}

export type AccessBasis = 'admin' | 'care_team' | 'emergency';

export interface PatientAccess {
  basis: AccessBasis;
  reason?: string | null;
  expiresAt?: string | null;
  grantId?: string | null;
}

export interface PatientLookupResult {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: string | null;
  patientProfile?: { patientId: string; hmoProvider?: string | null } | null;
}

export interface PatientAccessGrantItem {
  id: string;
  reason: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  active: boolean;
  patient?: { id: string; firstName: string; lastName: string; patientProfile?: { patientId?: string | null } | null };
  grantedTo?: { id: string; firstName: string; lastName: string; doctorProfile?: { specialization?: string | null } | null };
}

export interface PatientOverview {
  access?: PatientAccess;
  patient: UserBrief;
  assignedDoctor?: AppointmentDoctor | null;
  latestVitals?: VitalSign | null;
  vitals: VitalSign[];
  records: PatientRecord[];
  consultations: Consultation[];
  prescriptions: Prescription[];
  labs: LabResult[];
  appointments: Appointment[];
}

// ── Helpers ─────────────────────────────────────────────────────────────────
export const parseLabResults = (raw?: string | null): LabResultsMap => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: LabResultsMap = {};
      Object.entries(parsed).forEach(([key, val]) => {
        if (val && typeof val === 'object' && 'value' in (val as any)) {
          out[key] = { value: String((val as any).value), flag: (val as any).flag || 'normal' };
        } else {
          out[key] = { value: String(val), flag: 'normal' };
        }
      });
      return out;
    }
    return { Result: { value: String(parsed), flag: 'normal' } };
  } catch {
    return { Result: { value: raw, flag: 'normal' } };
  }
};

export const fullName = (u?: { firstName?: string; lastName?: string } | null, fallback = 'Unknown') =>
  u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || fallback : fallback;

export const apiMessage = (err: any, fallback = 'Something went wrong. Please try again.') =>
  err?.response?.data?.message || err?.message || fallback;

/** True when the API refused a chart because the caller has no care relationship with the patient. */
export const isNotInCareError = (err: any) =>
  err?.response?.status === 403 && err?.response?.data?.details?.code === 'PATIENT_NOT_IN_CARE';

// ── Endpoints ───────────────────────────────────────────────────────────────
export const dashboardService = {
  get: async () => (await apiClient.get('/dashboard')).data.data,
};

export const appointmentService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: Appointment[] }>('/appointments', { params })).data.data,
  doctors: async () =>
    (await apiClient.get<{ success: boolean; data: AppointmentDoctor[] }>('/appointments/doctors/available')).data.data,
  slots: async (doctorId: string, date: string, excludeId?: string) =>
    (await apiClient.get<{ success: boolean; data: SlotDay }>('/appointments/slots', { params: { doctorId, date, ...(excludeId ? { excludeId } : {}) } })).data.data,
  create: async (payload: { doctorId: string; scheduledAt: string; duration?: number; reason?: string; notes?: string; patientId?: string }) =>
    (await apiClient.post<{ success: boolean; message?: string; data: Appointment }>('/appointments', payload)).data,
  update: async (id: string, payload: Partial<{ duration: number; status: string; reason: string; notes: string }>) =>
    (await apiClient.patch(`/appointments/${id}`, payload)).data,
  reschedule: async (id: string, payload: { scheduledAt: string; doctorId?: string; reason?: string }) =>
    (await apiClient.post<{ success: boolean; message?: string; data: Appointment }>(`/appointments/${id}/reschedule`, payload)).data,
  cancel: async (id: string, reason?: string) =>
    (await apiClient.delete<{ success: boolean; message?: string; data?: { appointment: Appointment; offered: WaitlistEntry[] } }>(`/appointments/${id}`, { data: reason ? { reason } : undefined })).data,
};

export const schedulingService = {
  leaves: async (doctorId?: string) =>
    (await apiClient.get<{ success: boolean; data: DoctorLeave[] }>('/scheduling/leaves', { params: doctorId ? { doctorId } : {} })).data.data,
  createLeave: async (payload: { doctorId?: string; startDate: string; endDate?: string; reason?: string; replaceConflicts?: boolean }) =>
    (await apiClient.post<{ success: boolean; message: string; data: { leave: DoctorLeave; cancelledAppointments: number; offered: WaitlistEntry[] } }>('/scheduling/leaves', payload)).data,
  cancelLeave: async (id: string) =>
    (await apiClient.delete<{ success: boolean; message: string }>(`/scheduling/leaves/${id}`)).data,
  waitlist: async (params?: { status?: string; doctorId?: string }) =>
    (await apiClient.get<{ success: boolean; data: WaitlistEntry[] }>('/scheduling/waitlist', { params })).data.data,
  joinWaitlist: async (payload: { patientId?: string; doctorId?: string | null; preferredDate?: string | null; reason?: string }) =>
    (await apiClient.post<{ success: boolean; message: string; data: WaitlistEntry }>('/scheduling/waitlist', payload)).data,
  leaveWaitlist: async (id: string) =>
    (await apiClient.delete<{ success: boolean; message: string }>(`/scheduling/waitlist/${id}`)).data,
  bookWaitlist: async (id: string, payload: { scheduledAt: string; doctorId?: string; reason?: string }) =>
    (await apiClient.post<{ success: boolean; message: string; data: { appointment: Appointment; entry: WaitlistEntry } }>(`/scheduling/waitlist/${id}/book`, payload)).data,
};

export const vitalService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { vitals: VitalSign[] } }>('/vitals', { params })).data.data.vitals,
  create: async (payload: {
    patientId: string;
    temperature?: number | null;
    systolicBP?: number | null;
    diastolicBP?: number | null;
    heartRate?: number | null;
    respiratoryRate?: number | null;
    oxygenSaturation?: number | null;
    weight?: number | null;
    height?: number | null;
    notes?: string | null;
  }) => (await apiClient.post('/vitals', payload)).data,
};

export const recordService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { records: PatientRecord[] } }>('/records', { params })).data.data.records,
  create: async (payload: { patientId: string; chiefComplaint?: string; symptoms?: string; observations?: string; notes?: string }) =>
    (await apiClient.post('/records', payload)).data,
};

export const labService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { labs: LabResult[] } }>('/labs', { params })).data.data.labs,
  create: async (payload: { patientId: string; testName: string; results?: string; notes?: string; testDate?: string; status?: string }) =>
    (await apiClient.post('/labs', payload)).data,
  update: async (id: string, payload: Partial<{ testName: string; results: string; notes: string; status: string; testDate: string }>) =>
    (await apiClient.patch(`/labs/${id}`, payload)).data,
};

export interface PrescribePayload {
  patientId: string;
  /** When set, the prescription is linked to a formulary drug; name/dosage default from the drug. */
  drugId?: string;
  quantity?: number;
  visitId?: string;
  medicationName?: string;
  dosage?: string;
  frequency: string;
  instructions?: string;
  startDate?: string;
  endDate?: string;
  isActive?: boolean;
}

export const prescriptionService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { prescriptions: Prescription[] } }>('/prescriptions', { params })).data.data.prescriptions,
  /** All active drugs in stock (with stock on hand) for the prescriber's picker. */
  formulary: async () =>
    (await apiClient.get<{ success: boolean; data: { drugs: FormularyDrug[] } }>('/prescriptions/formulary')).data.data.drugs,
  create: async (payload: PrescribePayload) =>
    (await apiClient.post<{ success: boolean; message?: string; data: { prescription: Prescription } }>('/prescriptions', payload)).data,
  /** Raise the medication charge and send the prescription to the pharmacy queue. */
  sendToPharmacy: async (id: string, unitPriceKobo?: number) =>
    (
      await apiClient.post<{ success: boolean; message?: string; data: { dispense: PrescriptionDispenseState } }>(
        `/prescriptions/${id}/send-to-pharmacy`,
        unitPriceKobo === undefined ? {} : { unitPriceKobo }
      )
    ).data,
  update: async (id: string, payload: Partial<{ dosage: string; frequency: string; instructions: string; endDate: string | null; isActive: boolean }>) =>
    (await apiClient.patch(`/prescriptions/${id}`, payload)).data,
};

export const consultationService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { consultations: Consultation[] } }>('/consultations', { params })).data.data.consultations,
  get: async (id: string) => (await apiClient.get<{ success: boolean; data: { consultation: Consultation } }>(`/consultations/${id}`)).data.data.consultation,
  create: async (payload: {
    patientId: string;
    visitId?: string;
    appointmentId?: string;
    chiefComplaint?: string;
    diagnosis?: string;
    notes?: string;
    followUpDate?: string;
    status?: 'in_progress' | 'completed';
  }) => (await apiClient.post<{ success: boolean; message?: string; data: { consultation: Consultation } }>('/consultations', payload)).data,
  update: async (id: string, payload: Partial<{ chiefComplaint: string; diagnosis: string; notes: string; followUpDate: string | null; status: string }>) =>
    (await apiClient.patch(`/consultations/${id}`, payload)).data,
};

export const reportService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { reports: Report[] } }>('/reports', { params })).data.data.reports,
  create: async (payload: { title: string; content: string; consultationId?: string; patientId?: string }) =>
    (await apiClient.post('/reports', payload)).data,
  update: async (id: string, payload: Partial<{ title: string; content: string }>) => (await apiClient.patch(`/reports/${id}`, payload)).data,
  remove: async (id: string) => (await apiClient.delete(`/reports/${id}`)).data,
};

export const messageService = {
  list: async () => (await apiClient.get<{ success: boolean; data: { messages: Message[]; unreadCount: number } }>('/messages')).data.data,
  contacts: async () => (await apiClient.get<{ success: boolean; data: { contacts: Contact[] } }>('/messages/contacts')).data.data.contacts,
  send: async (payload: { receiverId: string; subject?: string; content: string }) => (await apiClient.post('/messages', payload)).data,
  markRead: async (id: string) => (await apiClient.patch(`/messages/${id}/read`)).data,
  markAllRead: async () => (await apiClient.patch('/messages/read-all')).data,
};

export interface AppNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  refId?: string | null;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export const notificationService = {
  list: async (params?: { limit?: number; unread?: boolean }) => {
    const query = new URLSearchParams();
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.unread) query.set('unread', 'true');
    const qs = query.toString();
    return (await apiClient.get<{ success: boolean; data: { notifications: AppNotification[]; unreadCount: number } }>(`/notifications${qs ? `?${qs}` : ''}`)).data.data;
  },
  unreadCount: async () => (await apiClient.get<{ success: boolean; data: { unreadCount: number } }>('/notifications/unread-count')).data.data.unreadCount,
  // Short-lived ticket exchanged for the SSE stream URL; the session JWT never goes in a query string.
  streamTicket: async () => (await apiClient.post<{ success: boolean; data: { ticket: string; expiresInSeconds: number } }>('/notifications/stream-ticket')).data.data,
  markRead: async (id: string) => (await apiClient.patch(`/notifications/${id}/read`)).data,
  markAllRead: async () => (await apiClient.patch('/notifications/read-all')).data,
  dismiss: async (id: string) => (await apiClient.delete(`/notifications/${id}`)).data,
};

export interface PatientAuditEvent {
  id: string;
  action: string;
  resource?: string | null;
  resourceId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  user?: { id: string; firstName: string; lastName: string; role: Role } | null;
}

export interface PatientAuditGrant {
  id: string;
  reason: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  grantedTo: { id: string; firstName: string; lastName: string; role: Role };
}

export interface PatientAuditData {
  patient: { id: string; firstName: string; lastName: string; chartNumber?: string | null };
  events: PatientAuditEvent[];
  grants: PatientAuditGrant[];
  total: number;
}

export const patientService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { patients: UserBrief[] } }>('/patients', { params })).data.data.patients,
  overview: async (id: string) => (await apiClient.get<{ success: boolean; data: PatientOverview }>(`/patients/${id}/overview`)).data.data,
  audit: async (id: string, limit = 150) =>
    (await apiClient.get<{ success: boolean; data: PatientAuditData }>(`/patients/${id}/audit`, { params: { limit } })).data.data,
  lookup: async (q: string) =>
    (await apiClient.get<{ success: boolean; data: { patients: PatientLookupResult[] } }>('/patients/lookup', { params: { q } })).data.data.patients,
  requestEmergencyAccess: async (id: string, reason: string) =>
    (await apiClient.post<{ success: boolean; data: { access: PatientAccess } }>(`/patients/${id}/access`, { reason })).data.data.access,
  endEmergencyAccess: async (id: string) => (await apiClient.delete(`/patients/${id}/access`)).data,
  accessGrants: async () =>
    (await apiClient.get<{ success: boolean; data: { grants: PatientAccessGrantItem[] } }>('/patients/access-grants')).data.data.grants,
  revokeAccessGrant: async (grantId: string) => (await apiClient.delete(`/patients/access-grants/${grantId}`)).data,
};

export const activityLogService = {
  list: async (params?: { limit?: number; offset?: number }) =>
    (await apiClient.get<{ success: boolean; data: { logs: ActivityLogItem[]; total: number } }>('/activity-logs', { params })).data.data,
};

export const settingsService = {
  get: async () => (await apiClient.get<{ success: boolean; data: { settings: SystemSettingValues } }>('/settings')).data.data.settings,
  // Feature switches any signed-in user may read (used to shape role navigation).
  features: async () => (await apiClient.get<{ success: boolean; data: FeatureFlags }>('/settings/features')).data.data,
  update: async (payload: Partial<SystemSettingValues>) =>
    (await apiClient.put<{ success: boolean; message: string; data: { settings: SystemSettingValues } }>('/settings', payload)).data,
};

export interface OrganisationInfo {
  id: string;
  name: string;
  slug: string;
  plan: string;
  createdAt?: string;
  displayName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  currency?: string;
  billingEmail?: string | null;
  dataRetentionDays?: number;
}

export interface OrganisationUpdate {
  name?: string;
  displayName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string;
}

export const organisationService = {
  get: async () =>
    (await apiClient.get<{ success: boolean; data: { organisation: OrganisationInfo } }>('/organisation')).data.data.organisation,
  update: async (payload: string | OrganisationUpdate) =>
    (await apiClient.patch<{ success: boolean; data: { organisation: OrganisationInfo } }>(
      '/organisation',
      typeof payload === 'string' ? { name: payload } : payload
    )).data,
  exportData: async (): Promise<{ blob: Blob; filename: string }> => {
    const response = await apiClient.get('/organisation/export', { responseType: 'blob', timeout: 120000 });
    const disposition = String(response.headers?.['content-disposition'] || '');
    const match = /filename="([^"]+)"/i.exec(disposition);
    return {
      blob: response.data as Blob,
      filename: match?.[1] || 'clinic-export.json',
    };
  },
};

export const systemService = {
  monitor: async () => (await apiClient.get<{ success: boolean; data: SystemMonitorData }>('/system/monitor')).data.data,
  revokeSession: async (id: string) => (await apiClient.post(`/system/sessions/${id}/logout`)).data,
};

export const userService = {
  list: async (params?: Record<string, string | number>) =>
    (await apiClient.get<{ success: boolean; data: { users: any[]; total?: number } }>('/users', { params })).data.data,
  create: async (payload: { email: string; firstName: string; lastName: string; role: Role; phone?: string; dateOfBirth?: string }) =>
    (await apiClient.post('/users', payload)).data,
  update: async (id: string, payload: Partial<{ firstName: string; lastName: string; phone: string | null; dateOfBirth: string | null; status: string }>) =>
    (await apiClient.put(`/users/${id}`, payload)).data,
  activate: async (id: string) => (await apiClient.post(`/users/${id}/activate`)).data,
  deactivate: async (id: string) => (await apiClient.post(`/users/${id}/deactivate`)).data,
  resetPassword: async (id: string) => (await apiClient.post(`/users/${id}/reset-password`)).data,
  resetMfa: async (id: string) => (await apiClient.post(`/users/${id}/reset-mfa`)).data,
};

// ── Staff invitations ────────────────────────────────────────────────────────
export type InviteStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface StaffInvite {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  status: InviteStatus;
  expiresAt: string;
  acceptedAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
  invitedBy?: string | null;
}

export interface InviteLinkResponse {
  invite: StaffInvite;
  inviteUrl: string;
  /** Dev only: inbox preview of the email (Ethereal test inbox); null when real SMTP is used. */
  emailPreviewUrl?: string | null;
  expiresInHours: number;
}

export interface InviteTokenInfo {
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  roleLabel: string;
  expiresAt: string;
  /** True when this email already belongs to an account, so the invite cannot be accepted. */
  accountExists?: boolean;
}

export const inviteService = {
  list: async () =>
    (await apiClient.get<{ success: boolean; data: { invites: StaffInvite[] } }>('/invites')).data.data.invites,
  create: async (payload: { email: string; firstName: string; lastName: string; role: Role; phone?: string }) =>
    (await apiClient.post<{ success: boolean; message: string; data: InviteLinkResponse }>('/invites', payload)).data,
  revoke: async (id: string) => (await apiClient.post(`/invites/${id}/revoke`)).data,
  resend: async (id: string) =>
    (await apiClient.post<{ success: boolean; message: string; data: InviteLinkResponse }>(`/invites/${id}/resend`)).data,
  getByToken: async (token: string) =>
    (await apiClient.get<{ success: boolean; data: { invite: InviteTokenInfo } }>(`/invites/token/${encodeURIComponent(token)}`)).data.data.invite,
  accept: async (payload: { token: string; password: string; confirmPassword: string }) =>
    (await apiClient.post<{ success: boolean; message: string; data: { user: { id: string; email: string; firstName: string; lastName: string; role: Role } } }>('/invites/accept', payload)).data,
};

// ── Visit / clinical workflow types ─────────────────────────────────────────
export type VisitStatus =
  | 'WAITING'
  | 'TRIAGED'
  | 'ASSIGNED'
  | 'IN_CONSULTATION'
  | 'IN_LAB'
  | 'AWAITING_REVIEW'
  | 'AWAITING_PHARMACY'
  | 'COMPLETED'
  | 'CANCELLED';

export type LabOrderStatus = 'ORDERED' | 'SAMPLE_COLLECTED' | 'RESULT_READY' | 'REVIEWED' | 'CANCELLED';

export interface LabOrder {
  id: string;
  visitId?: string | null;
  patientProfileId: string;
  orderedById: string;
  sampleCollectedById?: string | null;
  resultedById?: string | null;
  reviewedById?: string | null;
  status: LabOrderStatus;
  tests: string[];
  clinicalNotes?: string | null;
  sampleType?: string | null;
  orderedAt: string;
  sampleCollectedAt?: string | null;
  resultedAt?: string | null;
  reviewedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  patientProfile?: {
    patientId?: string;
    hmoProvider?: string | null;
    user?: UserBrief | null;
  } | null;
  visit?: {
    id: string;
    status: VisitStatus;
    reason?: string | null;
    doctorId?: string | null;
    doctor?: { id: string; firstName: string; lastName: string } | null;
  } | null;
  orderedBy?: UserBrief | null;
  sampleCollectedBy?: UserBrief | null;
  resultedBy?: UserBrief | null;
  reviewedBy?: UserBrief | null;
  results: LabResult[];
}

export interface Visit {
  id: string;
  patientId: string;
  doctorId?: string | null;
  appointmentId?: string | null;
  status: VisitStatus;
  reason?: string | null;
  checkedInAt: string;
  checkedInById?: string | null;
  triagedAt?: string | null;
  assignedAt?: string | null;
  assignedById?: string | null;
  startedAt?: string | null;
  labSentAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  patient?: {
    id: string;
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string | null;
    dateOfBirth?: string | null;
    patientProfile?: PatientProfileInfo | null;
  } | null;
  doctor?: { id: string; firstName: string; lastName: string; doctorProfile?: { specialization?: string; department?: string } | null } | null;
  appointment?: { id: string; scheduledAt: string; status: string; duration?: number; reason?: string | null } | null;
  consultation?: { id: string; status?: string; diagnosis?: string | null; chiefComplaint?: string | null; notes?: string | null; followUpDate?: string | null; startedAt?: string; completedAt?: string | null } | null;
  vitalSigns?: VitalSign[];
  labOrders?: LabOrder[];
}

export interface ExistingPatient {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  dateOfBirth?: string | null;
  patientProfile?: {
    patientId?: string;
    hmoProvider?: string | null;
    hmoPlan?: string | null;
    hmoMemberId?: string | null;
    bloodType?: string | null;
  } | null;
}

export interface PatientRegistrationPayload {
  firstName: string;
  lastName: string;
  phone?: string;
  email?: string;
  dateOfBirth?: string;
  address?: string;
  hmoProvider?: string;
  hmoPlan?: string;
  hmoMemberId?: string;
  insuranceNumber?: string;
  reason?: string;
}

export interface TriagePayload {
  temperature?: number | null;
  systolicBP?: number | null;
  diastolicBP?: number | null;
  heartRate?: number | null;
  respiratoryRate?: number | null;
  oxygenSaturation?: number | null;
  weight?: number | null;
  height?: number | null;
  notes?: string | null;
}

export interface CreateLabOrderPayload {
  visitId: string;
  tests: string[];
  clinicalNotes?: string;
  sampleType?: string;
}

export const visitStatusLabel: Record<VisitStatus, string> = {
  WAITING: 'Waiting for vitals',
  TRIAGED: 'Ready for doctor',
  ASSIGNED: 'Assigned to doctor',
  IN_CONSULTATION: 'With doctor',
  IN_LAB: 'In laboratory',
  AWAITING_REVIEW: 'Results ready for review',
  AWAITING_PHARMACY: 'At pharmacy',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export const labOrderStatusLabel: Record<LabOrderStatus, string> = {
  ORDERED: 'Awaiting sample',
  SAMPLE_COLLECTED: 'In progress',
  RESULT_READY: 'Awaiting doctor review',
  REVIEWED: 'Reviewed',
  CANCELLED: 'Cancelled',
};

export const visitService = {
  list: async (params?: { date?: string; active?: string; status?: string; doctorId?: string }) =>
    (await apiClient.get<{ success: boolean; data: { visits: Visit[] } }>('/visits', { params })).data.data.visits,
  get: async (id: string) =>
    (await apiClient.get<{ success: boolean; data: { visit: Visit } }>(`/visits/${id}`)).data.data.visit,
  checkIn: async (payload: { patientId: string; appointmentId?: string; reason?: string }) =>
    (await apiClient.post<{ success: boolean; message: string; data: { visit: Visit } }>('/visits', payload)).data,
  registerPatient: async (payload: PatientRegistrationPayload) =>
    (await apiClient.post<{ success: boolean; message: string; data: { patient: ExistingPatient; visit: Visit } }>('/visits/patients', payload)).data,
  searchPatients: async (q: string) =>
    (await apiClient.get<{ success: boolean; data: { patients: ExistingPatient[] } }>('/visits/patients/search', { params: { q } })).data.data.patients,
  triage: async (id: string, payload: TriagePayload) =>
    (await apiClient.post<{ success: boolean; message: string; data: { visit: Visit } }>(`/visits/${id}/triage`, payload)).data,
  assign: async (id: string, doctorId: string) =>
    (await apiClient.post<{ success: boolean; message: string; data: { visit: Visit } }>(`/visits/${id}/assign`, { doctorId })).data,
  start: async (id: string) =>
    (await apiClient.post<{ success: boolean; message?: string; data: { visit: Visit; consultation: { id: string } } }>(`/visits/${id}/start`)).data,
  complete: async (id: string, payload: { diagnosis?: string; notes?: string; followUpDate?: string | null }) =>
    (await apiClient.post<{ success: boolean; message: string; data: { visit: Visit } }>(`/visits/${id}/complete`, payload)).data,
  cancel: async (id: string, reason?: string) =>
    (await apiClient.post<{ success: boolean; message: string; data: { visit: Visit } }>(`/visits/${id}/cancel`, { reason })).data,
};

export const labOrderService = {
  list: async (params?: { active?: string; status?: string; visitId?: string }) =>
    (await apiClient.get<{ success: boolean; data: { orders: LabOrder[] } }>('/lab-orders', { params })).data.data.orders,
  create: async (payload: CreateLabOrderPayload) =>
    (await apiClient.post<{ success: boolean; message: string; data: { order: LabOrder } }>('/lab-orders', payload)).data,
  collectSample: async (id: string, sampleType?: string) =>
    (await apiClient.post<{ success: boolean; message: string; data: { order: LabOrder } }>(`/lab-orders/${id}/sample`, { sampleType })).data,
  enterResult: async (resultId: string, payload: { results: string; notes?: string; file?: File | null }) => {
    const form = new FormData();
    form.append('results', payload.results);
    if (payload.notes) form.append('notes', payload.notes);
    if (payload.file) form.append('file', payload.file);
    return (await apiClient.patch<{ success: boolean; message: string; data: { order: LabOrder } }>(`/lab-orders/results/${resultId}`, form)).data;
  },
  review: async (id: string) =>
    (await apiClient.post<{ success: boolean; message: string; data: { order: LabOrder } }>(`/lab-orders/${id}/review`)).data,
  cancel: async (id: string, reason?: string) =>
    (await apiClient.post<{ success: boolean; message: string; data: { order: LabOrder } }>(`/lab-orders/${id}/cancel`, { reason })).data,
  fetchResultFile: async (resultId: string) =>
    (await apiClient.get<Blob>(`/lab-orders/results/${resultId}/file`, { responseType: 'blob' })).data,
};

// ── Billing ─────────────────────────────────────────────────────────────────
export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';
export type PaymentMethod = 'CASH' | 'TRANSFER' | 'CARD' | 'PAYSTACK' | 'HMO';
export type ClaimStatus = 'NONE' | 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SETTLED';
export type BillingItemCategory = 'CONSULTATION' | 'LAB' | 'MEDICATION' | 'PROCEDURE' | 'OTHER';

export interface InvoiceItem {
  id: string;
  description: string;
  category: string;
  quantity: number;
  unitPriceKobo: number;
  totalKobo: number;
}

export interface InvoicePayment {
  id: string;
  amountKobo: number;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  receivedAt: string;
  receivedBy: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  currency: string;
  subtotalKobo: number;
  discountKobo: number;
  totalKobo: number;
  amountPaidKobo: number;
  balanceKobo: number;
  notes: string | null;
  issuedAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  isHmo: boolean;
  hmoProvider: string | null;
  hmoMemberId: string | null;
  claimStatus: ClaimStatus;
  claimNumber: string | null;
  claimSubmittedAt: string | null;
  claimApprovedAmountKobo: number | null;
  claimNote: string | null;
  visitId: string | null;
  /** Set when this invoice carries pharmacy medication charges; such invoices must be paid (or HMO-approved) before dispensing. */
  pharmacyVisitId?: string | null;
  patient: {
    id: string;
    name: string;
    patientId: string | null;
    email: string;
    hmoProvider: string | null;
    hmoMemberId: string | null;
  };
  issuedBy: { id: string; firstName: string; lastName: string } | null;
  items: InvoiceItem[];
  payments: InvoicePayment[];
}

export interface BillingSummary {
  totalInvoicedKobo: number;
  outstandingKobo: number;
  openInvoiceCount: number;
  unpaidInvoiceCount: number;
  todayCollectedKobo: number;
  todayPaymentCount: number;
  hmoClaimsPending: number;
  hmoApprovedPendingSettlement: number;
  hmoApprovedAmountKobo: number;
  recentPayments: Array<{
    id: string;
    amountKobo: number;
    method: PaymentMethod;
    receivedAt: string;
    invoiceNumber: string;
    patientName: string;
  }>;
}

export interface CreateInvoicePayload {
  patientId: string;
  visitId?: string;
  items: Array<{ description: string; category: BillingItemCategory; quantity: number; unitPriceKobo: number }>;
  discountKobo?: number;
  notes?: string;
  isHmo?: boolean;
  hmoProvider?: string;
  hmoMemberId?: string;
}

export const billingService = {
  summary: async () =>
    (await apiClient.get<{ success: boolean; data: { summary: BillingSummary } }>('/billing/summary')).data.data.summary,
  list: async (params?: { status?: string; search?: string; patientId?: string; limit?: number; offset?: number }) =>
    (await apiClient.get<{ success: boolean; data: { invoices: Invoice[]; total: number } }>('/billing/invoices', { params })).data.data,
  get: async (id: string) =>
    (await apiClient.get<{ success: boolean; data: { invoice: Invoice } }>(`/billing/invoices/${id}`)).data.data.invoice,
  create: async (payload: CreateInvoicePayload) =>
    (await apiClient.post<{ success: boolean; message?: string; data: { invoice: Invoice } }>('/billing/invoices', payload)).data,
  recordPayment: async (
    id: string,
    payload: { amountKobo: number; method: PaymentMethod; reference?: string; notes?: string },
    idempotencyKey?: string
  ) =>
    (
      await apiClient.post<{ success: boolean; message?: string; data: { invoice: Invoice; duplicate: boolean } }>(
        `/billing/invoices/${id}/payments`,
        payload,
        { headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined }
      )
    ).data,
  voidInvoice: async (id: string, reason: string) =>
    (await apiClient.post<{ success: boolean; data: { invoice: Invoice } }>(`/billing/invoices/${id}/void`, { reason })).data.data.invoice,
  claims: async (params?: { status?: string; limit?: number; offset?: number }) =>
    (await apiClient.get<{ success: boolean; data: { claims: Invoice[]; total: number } }>('/billing/claims', { params })).data.data,
  claimAction: async (
    id: string,
    payload: { action: 'submit' | 'approve' | 'reject'; approvedAmountKobo?: number; claimNote?: string; claimNumber?: string }
  ) =>
    (await apiClient.post<{ success: boolean; data: { invoice: Invoice } }>(`/billing/invoices/${id}/claim`, payload)).data.data.invoice,
  settleClaim: async (id: string) =>
    (await apiClient.post<{ success: boolean; data: { invoice: Invoice; duplicate: boolean } }>(`/billing/invoices/${id}/claim/settle`)).data.data.invoice,
  paystackLink: async (id: string) =>
    (await apiClient.post<{ success: boolean; data: { authorizationUrl: string; reference: string } }>(`/billing/invoices/${id}/paystack-link`)).data.data,
};

/** Format an integer kobo amount as Naira, e.g. 500000 → ₦5,000.00 */
export const formatNaira = (kobo?: number | null): string => {
  const value = (kobo ?? 0) / 100;
  return `₦${value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** Parse a Naira amount typed by a user into integer kobo; null when invalid. */
export const koboFromNaira = (input: string | number): number | null => {
  const cleaned = String(input).replace(/[₦,\s]/g, '');
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
};

// ── Pharmacy ────────────────────────────────────────────────────────────────
export type DrugForm = 'TABLET' | 'CAPSULE' | 'SYRUP' | 'INJECTION' | 'CREAM' | 'OTHER';
export type DispenseStatus = 'PENDING' | 'PARTIAL' | 'DISPENSED' | 'CANCELLED';

export const DRUG_FORM_LABEL: Record<DrugForm, string> = {
  TABLET: 'Tablet',
  CAPSULE: 'Capsule',
  SYRUP: 'Syrup',
  INJECTION: 'Injection',
  CREAM: 'Cream',
  OTHER: 'Other',
};

export const DISPENSE_STATUS_LABEL: Record<DispenseStatus, string> = {
  PENDING: 'Awaiting dispensing',
  PARTIAL: 'Partly dispensed',
  DISPENSED: 'Dispensed',
  CANCELLED: 'Cancelled',
};

export interface StockBatch {
  id: string;
  drugId: string;
  batchNumber: string;
  expiryDate: string;
  quantityReceived: number;
  quantityOnHand: number;
  receivedAt?: string;
  createdAt?: string;
  expired?: boolean;
  expiringSoon?: boolean;
}

export interface Drug {
  id: string;
  name: string;
  genericName?: string | null;
  strength?: string | null;
  form: DrugForm;
  unitPriceKobo: number;
  reorderLevel: number;
  isActive: boolean;
  createdAt?: string;
  batches?: StockBatch[];
  totalStock?: number;
  expiredUnits?: number;
  expiringSoonUnits?: number;
  inventoryValueKobo?: number;
  lowStock?: boolean;
}

/** A drug as offered to prescribers: active items with in-date stock on hand. */
export interface FormularyDrug {
  id: string;
  name: string;
  genericName?: string | null;
  strength?: string | null;
  form: DrugForm;
  unitPriceKobo: number;
  stockOnHand: number;
}

export interface DispenseItem {
  id: string;
  drugName: string;
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
  unitPriceKobo: number;
  createdAt?: string;
}

export interface PharmacyDispense {
  id: string;
  status: DispenseStatus;
  quantity: number;
  quantityDispensed: number;
  remaining: number;
  visitId: string | null;
  createdAt: string;
  dispensedAt: string | null;
  notes: string | null;
  patient: { id: string; name: string; patientId: string | null; hmoProvider: string | null; hmoMember: boolean } | null;
  doctor: string | null;
  medication: { name: string; dosage: string; frequency: string; instructions: string | null; formularyItem: boolean };
  stockOnHand: number | null;
  payment: {
    invoiceId: string | null;
    invoiceNumber: string | null;
    invoiceStatus: InvoiceStatus | null;
    isHmo: boolean;
    claimStatus: ClaimStatus | null;
    cleared: boolean;
    reason: string | null;
  };
  items: DispenseItem[];
}

export interface PharmacyAlerts {
  lowStock: Array<{ id: string; name: string; totalStock: number; reorderLevel: number }>;
  expiringSoon: Array<{ id: string; name: string; units: number; earliestExpiry: string | null }>;
  expired: Array<{ id: string; name: string; units: number }>;
}

export interface PharmacyReport {
  generatedAt: string;
  stock: PharmacyAlerts & { formularyCount: number; totalUnits: number; inventoryValueKobo: number };
  activity: {
    pendingDispenses: number;
    unitsDispensedToday: number;
    unitsDispensed30Days: number;
    topDispensed: Array<{ drugName: string; quantity: number }>;
  };
  finance: { revenueTodayKobo: number; revenue30DaysKobo: number };
  recentDispenses: Array<{
    id: string;
    status: DispenseStatus;
    quantity: number;
    quantityDispensed: number;
    dispensedAt: string | null;
    medicationName: string;
    dosage: string;
    patientName: string;
    patientId: string | null;
  }>;
}

export interface DrugPayload {
  name?: string;
  genericName?: string | null;
  strength?: string | null;
  form?: DrugForm;
  unitPriceKobo?: number;
  reorderLevel?: number;
  isActive?: boolean;
}

export const pharmacyService = {
  /** Prescriptions waiting to be dispensed (pending or partly dispensed). */
  queue: async () =>
    (await apiClient.get<{ success: boolean; data: { dispenses: PharmacyDispense[] } }>('/pharmacy/queue')).data.data.dispenses,
  /** Dispensing history, optionally filtered by status (e.g. 'DISPENSED'). */
  dispenses: async (params?: { status?: string; limit?: number }) =>
    (await apiClient.get<{ success: boolean; data: { dispenses: PharmacyDispense[] } }>('/pharmacy/dispenses', { params })).data.data.dispenses,
  getDispense: async (id: string) =>
    (await apiClient.get<{ success: boolean; data: { dispense: PharmacyDispense } }>(`/pharmacy/dispenses/${id}`)).data.data.dispense,
  dispenseNow: async (id: string, payload?: { quantity?: number; notes?: string }) =>
    (
      await apiClient.post<{ success: boolean; message?: string; data: { dispense: PharmacyDispense; visitCompleted: boolean } }>(
        `/pharmacy/dispenses/${id}/dispense`,
        payload ?? {}
      )
    ).data,
  inventory: async (search?: string) =>
    (
      await apiClient.get<{ success: boolean; data: { drugs: Drug[]; alerts: PharmacyAlerts } }>('/pharmacy/inventory', {
        params: search ? { search } : undefined,
      })
    ).data.data,
  addDrug: async (payload: DrugPayload & { name: string }) =>
    (await apiClient.post<{ success: boolean; message?: string; data: { drug: Drug } }>('/pharmacy/drugs', payload)).data,
  updateDrug: async (id: string, payload: DrugPayload) =>
    (await apiClient.patch<{ success: boolean; message?: string; data: { drug: Drug } }>(`/pharmacy/drugs/${id}`, payload)).data,
  receiveStock: async (id: string, payload: { batchNumber: string; quantity: number; expiryDate: string }) =>
    (await apiClient.post<{ success: boolean; message?: string; data: { drug: Drug } }>(`/pharmacy/drugs/${id}/stock`, payload)).data,
  reports: async () =>
    (await apiClient.get<{ success: boolean; data: PharmacyReport }>('/pharmacy/reports')).data.data,
};

// ── Formatting helpers ──────────────────────────────────────────────────────
export const formatDate = (value?: string | null): string => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

export const formatDateTime = (value?: string | null): { date: string; time: string } => {
  if (!value) return { date: '—', time: '' };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '' };
  return {
    date: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
    time: d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
  };
};

export const relativeTime = (value?: string | null): string => {
  if (!value) return '';
  const diff = Math.max(0, Date.now() - new Date(value).getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(value);
};

/** Formats a Date as `YYYY-MM-DD` in local time (for slot queries and date inputs). */
export const toDateInput = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
