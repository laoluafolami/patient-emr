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

export type ObservabilityRange = '1h' | '6h' | '24h';

export interface ObservabilityWindow {
  requests: number;
  errors: number;
  clientErrors: number;
  errorRate: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

export interface BusinessWindow {
  ok: number;
  fail: number;
  failRate: number;
  avgMs: number;
  lastFailureAt: string | null;
  lastFailureCode: string | null;
}

export type ObservabilityBusinessArea =
  | 'signup' | 'login' | 'patient_registration' | 'lab_upload'
  | 'paystack_webhook' | 'email' | 'background_job' | 'backup';

export interface ObservabilityAlert {
  id: string;
  title: string;
  severity: 'critical' | 'warning' | 'info';
  area: 'database' | 'api' | 'runtime' | 'clinic_flow' | 'billing' | 'comms' | 'backup';
  message: string;
  value: string;
  threshold: string;
  suggestedAction: string;
  actionLabel: string;
}

export interface ObservabilityAlertHistoryEntry {
  id: string; ruleId: string; title: string; severity: 'critical' | 'warning' | 'info';
  status: 'alert' | 'reminder' | 'resolved' | 'test'; at: string; channels: string[];
}

export interface ObservabilityPayload {
  generatedAt: string;
  snapshot: {
    generatedAt: string;
    range: ObservabilityRange;
    series: Array<{ time: string; requests: number; errors: number; clientErrors: number; avgMs: number; p95Ms: number; failures: number }>;
    summary: { last5m: ObservabilityWindow; last1h: ObservabilityWindow; last24h: ObservabilityWindow };
    requestsSinceStart: { total: number; errors: number; clientErrors: number; avgMs: number };
    business: Record<ObservabilityBusinessArea, { last15m: BusinessWindow; last1h: BusinessWindow }>;
    routes: Array<{ method: string; route: string; count: number; errors: number; avgMs: number; maxMs: number; lastAt: string }>;
    system: {
      startedAt: string; uptimeSeconds: number; nodeVersion: string; environment: string; platform: string; cpus: number;
      memory: {
        rssMb: number; heapUsedMb: number; heapTotalMb: number; heapLimitMb: number;
        systemTotalMb: number; systemUsedPct: number; heapUsedPct: number;
      };
      eventLoopLagMs: number;
    };
    lifetime: { businessEvents: number; businessFailures: number };
  };
  database: { ok: boolean; latencyMs: number; checkedAt: string; errorCode?: string };
  backup: { configured: boolean; lastSuccessAt: string | null; ageHours: number | null; maxAgeHours: number; stale: boolean };
  alerts: ObservabilityAlert[];
  alertHistory: ObservabilityAlertHistoryEntry[];
  connectors: {
    appInsights: boolean; metricsToken: boolean; alertEmail: boolean; alertWebhook: boolean;
    alertWebhookSecret: boolean; backupHeartbeat: boolean; cooldownMinutes: number; azureMonitorUrl: string | null;
  };
}

export interface TestAlertResult {
  webhook: 'sent' | 'skipped' | 'failed';
  email: 'sent' | 'skipped' | 'failed';
  detail?: string;
}

export interface BackupRun {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string;
  durationSeconds: number;
  fileName: string | null;
  sizeBytes: number | null;
  checksumSha256: string | null;
  storageUrl: string | null;
  errorMessage: string | null;
}

export interface BackupHistory {
  configured: boolean;
  missingSetting: string | null;
  cooldownMinutes: number;
  nextAllowedAt: string | null;
  ref: string;
  runs: BackupRun[];
}

export interface BackupDispatchResult {
  dispatched: boolean;
  ref: string;
  workflow: string;
  actionsUrl: string;
  nextAllowedAt: string;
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
  observability: (range: ObservabilityRange = '1h') =>
    unwrap<ObservabilityPayload>(apiClient.get('/platform/observability', { params: { range } })),
  testAlert: (recipient?: string) =>
    unwrap<TestAlertResult>(apiClient.post('/platform/observability/test-alert', recipient ? { recipient } : {})),
  backups: () => unwrap<BackupHistory>(apiClient.get('/platform/backups')),
  runBackup: () => unwrap<BackupDispatchResult>(apiClient.post('/platform/backups/run')),
  clinics: (params?: Record<string, string | number>) =>
    unwrap<{ rows: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(apiClient.get('/platform/clinics', { params })),
  clinic: (id: string) => unwrap<any>(apiClient.get(`/platform/clinics/${id}`)),
  extendTrial: (id: string, days: number) => unwrap<any>(apiClient.post(`/platform/clinics/${id}/extend-trial`, { days })),
  suspend: (id: string, reason: string) => unwrap<any>(apiClient.post(`/platform/clinics/${id}/suspend`, { reason })),
  reactivate: (id: string) => unwrap<any>(apiClient.post(`/platform/clinics/${id}/reactivate`)),
  setRetention: (id: string, days: number) => unwrap<any>(apiClient.patch(`/platform/clinics/${id}/retention`, { days })),
  changePlan: (id: string, planCode: string, cycle: Cycle, currency: Currency = 'NGN') => unwrap<any>(apiClient.post(`/platform/clinics/${id}/change-plan`, { planCode, cycle, currency })),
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
  resetStaffMfa: (id: string) => unwrap<{ message: string }>(apiClient.post(`/platform/staff/${id}/reset-mfa`)),
  settings: () => unwrap<{ settings: any; retentionOptions: number[] }>(apiClient.get("/platform/settings")),
  updateSettings: (payload: Record<string, unknown>) => unwrap<{ settings: any }>(apiClient.put('/platform/settings', payload)),
  audit: (params?: Record<string, string | number>) =>
    unwrap<{ rows: any[]; pagination: { page: number; limit: number; total: number; pages: number } }>(apiClient.get('/platform/audit', { params })),
};
