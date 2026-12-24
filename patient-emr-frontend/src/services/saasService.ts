import apiClient from './apiClient';

export type Currency = 'NGN' | 'USD';
export type Cycle = 'MONTHLY' | 'YEARLY';

export interface PublicPlan {
  code: string;
  name: string;
  tagline: string | null;
  description: string | null;
  price: Record<Currency, { monthly: number; yearly: number }>;
  limits: { doctors: number | null; staff: number | null; patients: number | null };
  features: string[];
  sortOrder: number;
}

export interface PublicPlansResponse {
  plans: PublicPlan[];
  trialDays: number;
  defaultCurrency: Currency;
  usdRateNgn: number;
}

export interface ClinicBranding {
  id: string;
  name: string;
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string;
}

export interface SignupPayload {
  clinicName: string;
  adminFirstName: string;
  adminLastName: string;
  email: string;
  password: string;
  phone?: string;
  /** Optional clinic subdomain; the server derives one from the clinic name when omitted. */
  slug?: string;
  planCode: string;
  cycle: Cycle;
  currency: Currency;
  acceptedTerms: boolean;
}

export interface SignupResponse {
  token: string;
  expiresAt: string;
  organisation: {
    id: string;
    name: string;
    displayName: string | null;
    slug: string;
    plan: string;
    status: string;
    trialEndsAt: string | null;
    primaryColor: string | null;
  };
  user: { id: string; email: string; firstName: string; lastName: string; role: string; status: string };
}

export interface SubscriptionOverview {
  organisation: {
    id: string; name: string; displayName: string; slug: string; plan: string; status: string; isActive: boolean;
    currency: Currency; trialEndsAt: string | null; graceEndsAt: string | null; dataRetentionDays: number; billingEmail: string | null;
  };
  accessError: string | null;
  subscription: {
    id: string; planCode: string; cycle: Cycle; currency: Currency; amount: number; status: string;
    periodStart: string | null; periodEnd: string | null; trialEndsAt: string | null; cancelAtPeriodEnd: boolean; cancelledAt: string | null;
  } | null;
  currentPlan: PublicPlan | null;
  plans: PublicPlan[];
  usage: Record<'doctors' | 'staff' | 'patients', { used: number; limit: number | null }>;
  features: string[];
  payments: Array<{
    id: string; reference: string; amount: number; currency: Currency; status: string; channel: string | null;
    paidAt: string | null; createdAt: string; receiptNumber: string | null; notes: string | null;
  }>;
  trialDays: number;
  graceDays: number;
  retentionOptions: number[];
  checkoutEnabled: boolean;
  supportEmail: string;
  platformName: string;
}

const unwrap = <T,>(p: Promise<{ data: { data: T } }>): Promise<T> => p.then((r) => r.data.data);

/** Pull a human message out of an axios error so forms can show the server's reason. */
export const apiErrorMessage = (error: unknown, fallback = 'Something went wrong. Please try again.'): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || fallback;
};

export const formatMoney = (minor: number, currency: Currency): string => {
  const major = minor / 100;
  return new Intl.NumberFormat(currency === 'NGN' ? 'en-NG' : 'en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: major >= 1000 ? 0 : 2,
  }).format(major);
};

export const formatDate = (value?: string | null): string =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const formatDateTime = (value?: string | null): string =>
  value ? new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const publicService = {
  getPlans: () => unwrap<PublicPlansResponse>(apiClient.get('/public/plans')),
  getPlatform: () => unwrap<{ platformName: string; supportEmail: string; defaultCurrency: Currency; usdRateNgn: number; trialDays: number }>(apiClient.get('/public/platform')),
  getBranding: (slug: string) => unwrap<ClinicBranding | null>(apiClient.get(`/public/branding/${encodeURIComponent(slug)}`)),
  signup: (payload: SignupPayload) => apiClient.post('/public/signup', payload).then((r) => r.data.data as SignupResponse),
};

export const subscriptionService = {
  overview: () => unwrap<SubscriptionOverview>(apiClient.get('/subscription')),
  checkout: (planCode: string, cycle: Cycle, currency: Currency) =>
    unwrap<{ authorizationUrl: string; reference: string; accessCode: string | null; amount: number; currency: Currency }>(
      apiClient.post('/subscription/checkout', { planCode, cycle, currency })
    ),
  verify: (reference: string) =>
    unwrap<{ status: string; overview: SubscriptionOverview }>(apiClient.post('/subscription/verify', { reference })),
  cancel: () => unwrap<SubscriptionOverview>(apiClient.post('/subscription/cancel')),
  setRetention: (days: number) => unwrap<SubscriptionOverview>(apiClient.patch('/subscription/retention', { dataRetentionDays: days })),
};

export const platformService = {
  overview: () => unwrap<any>(apiClient.get('/platform/overview')),
  clinics: (params?: Record<string, string | number>) =>
    unwrap<{ rows: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(apiClient.get('/platform/clinics', { params })),
  clinic: (id: string) => unwrap<any>(apiClient.get(`/platform/clinics/${id}`)),
  extendTrial: (id: string, days: number) => unwrap<any>(apiClient.post(`/platform/clinics/${id}/extend-trial`, { days })),
  suspend: (id: string, reason: string) => unwrap<any>(apiClient.post(`/platform/clinics/${id}/suspend`, { reason })),
  reactivate: (id: string) => unwrap<any>(apiClient.post(`/platform/clinics/${id}/reactivate`)),
  setRetention: (id: string, days: number) => unwrap<any>(apiClient.patch(`/platform/clinics/${id}/retention`, { days })),
  changePlan: (id: string, planCode: string, cycle: Cycle, currency: Currency = 'NGN') => unwrap<any>(apiClient.post(`/platform/clinics/${id}/change-plan`, { planCode, cycle, currency })),
  resetAdminMfa: (clinicId: string, userId: string, password: string) =>
    unwrap<{ message: string; emailSent: boolean; emailPreviewUrl: string | null }>(apiClient.post(`/platform/clinics/${clinicId}/admins/${userId}/reset-mfa`, { password })),
  plans: () => unwrap<any[]>(apiClient.get('/platform/plans')),
  updatePlan: (id: string, payload: Record<string, unknown>) => unwrap<any>(apiClient.patch(`/platform/plans/${id}`, payload)),
  billingSummary: () => unwrap<any>(apiClient.get('/platform/billing/summary')),
  subscriptions: (params?: Record<string, string | number>) =>
    unwrap<{ rows: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(apiClient.get('/platform/subscriptions', { params })),
  payments: (params?: Record<string, string | number>) =>
    unwrap<{ rows: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(apiClient.get('/platform/payments', { params })),
  manualPayment: (payload: { organisationId: string; planCode: string; cycle: Cycle; currency: Currency; amount: number; notes?: string }) =>
    unwrap<any>(apiClient.post('/platform/payments/manual', payload)),
  webhooks: (limit = 40) => unwrap<any[]>(apiClient.get('/platform/webhooks', { params: { limit } })),
  staff: () => unwrap<any[]>(apiClient.get('/platform/staff')),
  createStaff: (payload: { email: string; firstName: string; lastName: string; role: string; password: string }) =>
    unwrap<any>(apiClient.post('/platform/staff', payload)),
  updateStaff: (id: string, payload: Record<string, unknown>) => unwrap<any>(apiClient.patch(`/platform/staff/${id}`, payload)),
  settings: () => unwrap<{ settings: any; retentionOptions: number[] }>(apiClient.get("/platform/settings")),
  updateSettings: (payload: Record<string, unknown>) => unwrap<{ settings: any }>(apiClient.put('/platform/settings', payload)),
  audit: (params?: Record<string, string | number>) =>
    unwrap<{ rows: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(apiClient.get('/platform/audit', { params })),
  dataRequests: () => unwrap<{ exports: PlatformExportRow[]; closures: PlatformClosureRow[] }>(apiClient.get('/platform/data/requests')),
  restoreClosure: (id: string, reason: string) => unwrap<{ id: string }>(apiClient.post(`/platform/data/clinics/${id}/restore`, { reason })),
  setLegalHold: (id: string, legalHold: boolean, note: string) => unwrap<{ id: string; legalHold: boolean }>(apiClient.patch(`/platform/data/clinics/${id}/legal-hold`, { legalHold, note })),
  purgeClinic: (id: string, confirmName: string) => unwrap<any>(apiClient.post(`/platform/data/clinics/${id}/purge`, { confirmName })),
  exportForClinic: (id: string, note: string) => unwrap<{ id: string; status: string }>(apiClient.post(`/platform/data/clinics/${id}/exports`, { note })),
};

export interface PlatformExportRow {
  id: string; organisationId: string; organisationName: string; requestedByName: string | null; requestedByEmail: string | null;
  status: 'PROCESSING' | 'READY' | 'FAILED' | 'EXPIRED'; fileSizeBytes: number; errorMessage: string | null;
  createdAt: string; completedAt: string | null; expiresAt: string | null; downloadCount: number;
}

export interface PlatformClosureRow {
  id: string; clinicName: string; slug: string; status: string; dataRetentionDays: number; billingEmail: string | null;
  closureRequestedAt: string | null; closureReason: string | null; closurePurgeAfter: string | null; legalHold: boolean; purgedAt: string | null;
  purgeDue: boolean; purgeBlocked: string | null;
}

export interface DataExportRow {
  id: string;
  status: 'PROCESSING' | 'READY' | 'FAILED' | 'EXPIRED';
  fileSizeBytes: number;
  recordCounts: Record<string, number> | null;
  errorMessage: string | null;
  expiresAt: string | null;
  downloadedAt: string | null;
  downloadCount: number;
  createdAt: string;
  completedAt: string | null;
  requestedByName?: string | null;
  requestedByEmail?: string | null;
  downloadUrl: string | null;
}

/** Clinic admin: own-data export and clinic closure (Data & Privacy). */
export const dataPrivacyService = {
  exports: () =>
    unwrap<{
      exports: DataExportRow[];
      ttlHours: number;
      organisation: {
        displayName: string | null; name: string; dataRetentionDays: number;
        closureRequestedAt: string | null; closureReason: string | null; closurePurgeAfter: string | null; legalHold: boolean;
      } | null;
    }>(apiClient.get('/data-exports')),
  requestExport: (password: string) => unwrap<{ export: DataExportRow }>(apiClient.post('/data-exports', { password })),
  requestClosure: (password: string, reason: string) =>
    unwrap<{ closureRequestedAt: string; closurePurgeAfter: string; dataRetentionDays: number }>(
      apiClient.post('/data-exports/closure', { password, reason })
    ),
  withdrawClosure: (password: string) =>
    unwrap<{ message: string }>(apiClient.delete('/data-exports/closure', { data: { password } })),
  /** Fetch the zip as a Blob; a JSON error body arrives inside the blob, so read it back out. */
  downloadExport: async (id: string): Promise<Blob> => {
    try {
      const response = await apiClient.get(`/data-exports/${id}/download`, { responseType: 'blob' });
      return response.data as Blob;
    } catch (error: any) {
      const body = error?.response?.data;
      if (body instanceof Blob) {
        try {
          const parsed = JSON.parse(await body.text());
          throw new Error(parsed?.message || 'The export could not be downloaded.');
        } catch (inner: any) {
          if (inner instanceof Error && inner.message && !inner.message.includes('JSON')) throw inner;
        }
      }
      throw error;
    }
  },
};
