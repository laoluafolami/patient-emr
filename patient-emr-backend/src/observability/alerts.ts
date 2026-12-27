import crypto from 'crypto';
import { escapeHtml, sendEmail } from '../utils/email';
import type { AlertSeverity, ObservabilitySnapshot } from './store';

export interface DatabaseStatus {
  ok: boolean;
  latencyMs: number;
  checkedAt: string;
  errorCode?: string;
}

export interface BackupStatus {
  configured: boolean;
  lastSuccessAt: string | null;
  ageHours: number | null;
  maxAgeHours: number;
  stale: boolean;
}

export interface ObservabilityAlert {
  id: string;
  title: string;
  severity: AlertSeverity;
  area: 'database' | 'api' | 'runtime' | 'clinic_flow' | 'billing' | 'comms' | 'backup';
  message: string;
  value: string;
  threshold: string;
  suggestedAction: string;
  actionLabel: string;
}

export interface AlertHistoryEntry {
  id: string;
  ruleId: string;
  title: string;
  severity: AlertSeverity;
  status: 'alert' | 'reminder' | 'resolved' | 'test';
  at: string;
  channels: string[];
}

interface ActiveNotification {
  firstSeenAt: number;
  lastNotifiedAt: number;
  severity: AlertSeverity;
  title: string;
}

const activeNotifications = new Map<string, ActiveNotification>();
const alertHistory: AlertHistoryEntry[] = [];
let syncInFlight = false;

export const getAlertHistory = (): AlertHistoryEntry[] => alertHistory.slice(0, 60);

export const resetAlertState = (): void => {
  activeNotifications.clear();
  alertHistory.length = 0;
  syncInFlight = false;
};

const pushHistory = (entry: AlertHistoryEntry): void => {
  alertHistory.unshift(entry);
  if (alertHistory.length > 100) alertHistory.length = 100;
};

const DURATION_BOUNDS = [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000];

export const getBackupStatus = (now = Date.now(), recordedLastSuccessAt?: Date | string | null): BackupStatus => {
  const maxAgeHours = Number(process.env.BACKUP_MAX_AGE_HOURS) > 0 ? Number(process.env.BACKUP_MAX_AGE_HOURS) : 26;
  // A successful run recorded in the database is the primary heartbeat; the environment
  // value remains as a fallback for simple/manual setups.
  const raw = recordedLastSuccessAt instanceof Date
    ? recordedLastSuccessAt.toISOString()
    : recordedLastSuccessAt || process.env.BACKUP_LAST_SUCCESS_AT;
  if (!raw) return { configured: false, lastSuccessAt: null, ageHours: null, maxAgeHours, stale: false };
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return { configured: false, lastSuccessAt: null, ageHours: null, maxAgeHours, stale: false };
  const ageHours = Number(((now - parsed.getTime()) / 3_600_000).toFixed(1));
  return {
    configured: true,
    lastSuccessAt: parsed.toISOString(),
    ageHours,
    maxAgeHours,
    stale: ageHours > maxAgeHours,
  };
};

export const evaluateAlerts = (snapshot: ObservabilitySnapshot, db: DatabaseStatus, backup = getBackupStatus()): ObservabilityAlert[] => {
  const alerts: ObservabilityAlert[] = [];
  const add = (alert: ObservabilityAlert) => alerts.push(alert);
  const last5m = snapshot.summary.last5m;
  const business = snapshot.business;
  const memory = snapshot.system.memory;

  if (!db.ok) {
    add({
      id: 'db_unavailable',
      title: 'Database unreachable',
      severity: 'critical',
      area: 'database',
      message: `The readiness probe could not reach PostgreSQL${db.errorCode ? ` (${db.errorCode})` : ''}. Sign-ins, registrations and clinical actions are failing.`,
      value: 'Down',
      threshold: 'Reachable',
      suggestedAction: 'Check the Azure Database for PostgreSQL server health in Azure Portal and review recent App Service restarts before retrying.',
      actionLabel: 'Open Azure DB health',
    });
  }

  if (last5m.requests >= 5 && last5m.errors >= 3 && last5m.errorRate >= 5) {
    const critical = last5m.errorRate >= 25 || last5m.errors >= 25;
    add({
      id: 'http_error_rate',
      title: 'Elevated server error rate',
      severity: critical ? 'critical' : 'warning',
      area: 'api',
      message: `${last5m.errors} of ${last5m.requests} API requests failed with a 5xx response in the last 5 minutes.`,
      value: `${last5m.errorRate}%`,
      threshold: '5% over 5 min',
      suggestedAction: 'Open Application Insights Failures, pick the top failing route, and check the backend log stream for stack traces.',
      actionLabel: 'Inspect failing requests',
    });
  }

  if (last5m.requests >= 10 && last5m.p95Ms >= 1_500) {
    const critical = last5m.p95Ms >= 4_000;
    add({
      id: 'api_latency',
      title: 'API responses are slow',
      severity: critical ? 'critical' : 'warning',
      area: 'api',
      message: `95% of requests finished in ${last5m.p95Ms} ms or less over the last 5 minutes (${last5m.requests} requests).`,
      value: `${last5m.p95Ms} ms p95`,
      threshold: '1,500 ms p95',
      suggestedAction: 'Check the slowest routes below and the App Service CPU/memory charts; scale up the plan if CPU stays saturated.',
      actionLabel: 'Review slow routes',
    });
  }

  if (memory.heapUsedPct >= 90) {
    add({
      id: 'memory_pressure',
      title: 'Backend memory pressure',
      severity: memory.heapUsedPct >= 96 ? 'critical' : 'warning',
      area: 'runtime',
      message: `The Node.js heap is using ${memory.heapUsedPct}% of its limit (${memory.heapUsedMb} MB of ${memory.heapLimitMb} MB).`,
      value: `${memory.heapUsedPct}%`,
      threshold: '90% heap used',
      suggestedAction: 'Restart the App Service from Azure Portal, then confirm memory returns to normal in the live metrics.',
      actionLabel: 'Restart App Service',
    });
  }

  if (snapshot.system.eventLoopLagMs >= 200) {
    add({
      id: 'event_loop_lag',
      title: 'Event loop blocked',
      severity: snapshot.system.eventLoopLagMs >= 500 ? 'critical' : 'warning',
      area: 'runtime',
      message: `The event loop stalled for ${snapshot.system.eventLoopLagMs} ms while serving this check, delaying every request.`,
      value: `${snapshot.system.eventLoopLagMs} ms`,
      threshold: '200 ms',
      suggestedAction: 'Look for a long synchronous operation around the alert time and restart the App Service if latency stays high.',
      actionLabel: 'Restart App Service',
    });
  }

  const clinicRule = (area: keyof typeof business, id: string, title: string, warnAt: number, critAt: number, action: string) => {
    const win = business[area].last15m;
    if (win.fail < warnAt) return;
    add({
      id,
      title,
      severity: win.fail >= critAt ? 'critical' : 'warning',
      area: 'clinic_flow',
      message: `${win.fail} failed and ${win.ok} succeeded in the last 15 minutes${win.lastFailureCode ? `; latest error code ${win.lastFailureCode}` : ''}.`,
      value: `${win.fail} failed`,
      threshold: `${warnAt} failures / 15 min`,
      suggestedAction: action,
      actionLabel: 'View audit log',
    });
  };

  clinicRule('patient_registration', 'patient_registration_failures', 'Patient registration failing', 2, 5, 'Open Activity/Audit Logs filtered to patient registrations and verify the patient number sequence exists.');
  clinicRule('lab_upload', 'lab_upload_failures', 'Lab uploads failing', 2, 5, 'Check the maximum upload size, storage connectivity and the latest lab upload activity entry.');
  clinicRule('signup', 'signup_failures', 'Clinic sign-ups failing', 3, 8, 'Check billing plan configuration, sign-up rate limiting and the backend log stream.');
  clinicRule('login', 'login_failure_spike', 'Unusual sign-in failure spike', 10, 25, 'Review Account Locked and Login Failed audit entries; if this is not expected, block the source IP in Azure.');
  clinicRule('email', 'email_failures', 'Outbound email failing', 3, 10, 'Verify the Resend domain, SMTP credentials and App Service environment settings.');
  clinicRule('background_job', 'background_job_failures', 'Background job failing', 1, 3, 'Check the subscription renewal sweep log lines in the App Service log stream.');

  const webhookFails = business.paystack_webhook.last15m.fail;
  if (webhookFails >= 1) {
    add({
      id: 'paystack_webhook_failures',
      title: 'Paystack webhook failing',
      severity: webhookFails >= 3 ? 'critical' : 'warning',
      area: 'billing',
      message: `${webhookFails} Paystack webhook delivery attempt(s) failed in the last 15 minutes. Subscription payments may not be activated.`,
      value: `${webhookFails} failed`,
      threshold: '1 failure / 15 min',
      suggestedAction: 'Verify the Paystack signature secret and retry the failed webhook deliveries from the Paystack dashboard.',
      actionLabel: 'Open billing records',
    });
  }

  if (backup.configured && backup.stale) {
    const limit = backup.maxAgeHours;
    add({
      id: 'backup_stale',
      title: 'Database backup is overdue',
      severity: backup.ageHours !== null && backup.ageHours >= limit * 2 ? 'critical' : 'warning',
      area: 'backup',
      message: `The last successful backup heartbeat was ${backup.ageHours} hours ago; the target is at most ${limit} hours.`,
      value: backup.ageHours !== null ? `${backup.ageHours} h ago` : 'Unknown',
      threshold: `Every ${limit} h`,
      suggestedAction: 'Run the "Database backup" workflow in GitHub Actions, then check Azure Blob Storage and the Azure PostgreSQL built-in backups.',
      actionLabel: 'Open backup settings',
    });
  }

  const order: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity]);
};

export interface NotificationConfig {
  webhookUrl: string | null;
  webhookSecret: string | null;
  emailRecipient: string | null;
  emailEnabled: boolean;
}

export const getNotificationConfig = (): NotificationConfig => {
  const rawWebhook = process.env.ALERT_WEBHOOK_URL?.trim() || '';
  let webhookUrl: string | null = null;
  if (rawWebhook) {
    try {
      const parsed = new URL(rawWebhook);
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal)) webhookUrl = parsed.toString();
    } catch {
      webhookUrl = null;
    }
  }
  const emailRecipient = process.env.ALERT_EMAIL?.trim() || null;
  const emailEnabled = Boolean(emailRecipient && process.env.SMTP_HOST);
  return {
    webhookUrl,
    webhookSecret: process.env.ALERT_WEBHOOK_SECRET?.trim() || null,
    emailRecipient,
    emailEnabled,
  };
};

/** Configuration booleans safe to show in the owner dashboard (never secret values). */
export const getObservabilityConnectors = (backupHeartbeatFromDatabase = false) => {
  const config = getNotificationConfig();
  let azureMonitorUrl: string | null = null;
  const rawMonitor = process.env.AZURE_MONITOR_URL?.trim();
  if (rawMonitor) {
    try {
      const parsed = new URL(rawMonitor);
      if (parsed.protocol === 'https:' && /^https:\/\/portal\.azure\.com\//i.test(parsed.toString())) azureMonitorUrl = parsed.toString();
    } catch {
      azureMonitorUrl = null;
    }
  }
  return {
    appInsights: Boolean(process.env.APPLICATIONINSIGHTS_CONNECTION_STRING?.trim()),
    metricsToken: Boolean(process.env.METRICS_TOKEN?.trim()),
    alertEmail: config.emailEnabled,
    alertWebhook: Boolean(config.webhookUrl),
    alertWebhookSecret: Boolean(config.webhookSecret),
    backupHeartbeat: backupHeartbeatFromDatabase || Boolean(process.env.BACKUP_LAST_SUCCESS_AT?.trim()),
    cooldownMinutes: Math.max(5, Number(process.env.ALERT_COOLDOWN_MINUTES) || 30),
    azureMonitorUrl,
  };
};

const createWebhookPayload = (event: 'alert' | 'reminder' | 'resolved' | 'test', alerts: ObservabilityAlert[]) => ({
  source: 'MediCore EMR',
  event,
  environment: process.env.NODE_ENV || 'development',
  sentAt: new Date().toISOString(),
  alerts: alerts.map((a) => ({
    id: a.id,
    title: a.title,
    severity: a.severity,
    area: a.area,
    message: a.message,
    value: a.value,
    threshold: a.threshold,
    suggestedAction: a.suggestedAction,
  })),
});

const postWebhook = async (payload: unknown, config: NotificationConfig): Promise<void> => {
  if (!config.webhookUrl) return;
  const body = JSON.stringify(payload);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'user-agent': 'MediCore-EMR-Alerts/1.0' };
    if (config.webhookSecret) {
      headers['x-medicore-signature'] = `sha256=${crypto.createHmac('sha256', config.webhookSecret).update(body).digest('hex')}`;
    }
    const response = await fetch(config.webhookUrl, { method: 'POST', headers, body, signal: controller.signal });
    if (!response.ok) throw new Error(`webhook returned ${response.status}`);
  } finally {
    clearTimeout(timer);
  }
};

const sendAlertEmail = async (alerts: ObservabilityAlert[], kind: 'alert' | 'reminder' | 'test', recipient?: string | null): Promise<void> => {
  const config = getNotificationConfig();
  const to = recipient || config.emailRecipient;
  if (!to || !process.env.SMTP_HOST) return;
  const env = process.env.NODE_ENV || 'development';
  const rows = alerts
    .map(
      (a) =>
        `<tr><td style="padding:8px 12px;border-top:1px solid #e5e7eb;font-weight:700;color:${a.severity === 'critical' ? '#b91c1c' : '#b45309'}">${escapeHtml(a.severity.toUpperCase())}</td>` +
        `<td style="padding:8px 12px;border-top:1px solid #e5e7eb"><strong>${escapeHtml(a.title)}</strong><br/>${escapeHtml(a.message)}<br/><span style="color:#475569">Value: ${escapeHtml(a.value)} · Threshold: ${escapeHtml(a.threshold)}</span><br/><em>Next: ${escapeHtml(a.suggestedAction)}</em></td></tr>`,
    )
    .join('');
  const subjectPrefix = kind === 'test' ? 'Test alert' : kind === 'reminder' ? 'Still active' : 'Alert';
  await sendEmail({
    to,
    subject: `[MediCore EMR][${env}] ${subjectPrefix}: ${alerts.length} active issue${alerts.length === 1 ? '' : 's'}`,
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a"><h2 style="margin:0 0 8px">MediCore EMR observability</h2><p style="color:#475569;margin-top:0">Environment: <strong>${escapeHtml(env)}</strong> · ${new Date().toUTCString()}</p><table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%">${rows}</table><p style="color:#64748b;font-size:12px">This message contains operational metadata only — no patient information.</p></div>`,
  });
};

export interface SyncResult {
  notified: number;
  resolved: number;
  channels: string[];
  skipped?: boolean;
}

/** Sends new alerts, reminders after the cooldown, and recovery notices for resolved alerts. */
export const syncAlertNotifications = async (alerts: ObservabilityAlert[]): Promise<SyncResult> => {
  if (syncInFlight) return { notified: 0, resolved: 0, channels: [], skipped: true };
  syncInFlight = true;
  const config = getNotificationConfig();
  const channels: string[] = [];
  const cooldownMs = Math.max(5, Number(process.env.ALERT_COOLDOWN_MINUTES) || 30) * 60_000;
  const now = Date.now();
  let notified = 0;
  let resolved = 0;
  try {
    const currentIds = new Set(alerts.map((a) => a.id));
    for (const alert of alerts) {
      const existing = activeNotifications.get(alert.id);
      let event: 'alert' | 'reminder' | null = null;
      if (!existing) {
        activeNotifications.set(alert.id, { firstSeenAt: now, lastNotifiedAt: now, severity: alert.severity, title: alert.title });
        event = 'alert';
      } else if (alert.severity === 'critical' && existing.severity !== 'critical') {
        existing.lastNotifiedAt = now;
        existing.severity = alert.severity;
        existing.title = alert.title;
        event = 'reminder';
      } else if (now - existing.lastNotifiedAt >= cooldownMs) {
        existing.lastNotifiedAt = now;
        existing.severity = alert.severity;
        existing.title = alert.title;
        event = 'reminder';
      }
      if (!event) continue;
      const sentChannels: string[] = [];
      if (config.webhookUrl) {
        try {
          await postWebhook(createWebhookPayload(event, [alert]), config);
          sentChannels.push('webhook');
        } catch (error) {
          console.error('Alert webhook delivery failed:', (error as Error)?.message);
        }
      }
      if (config.emailEnabled) {
        try {
          await sendAlertEmail([alert], event);
          sentChannels.push('email');
        } catch (error) {
          console.error('Alert email delivery failed:', (error as Error)?.message);
        }
      }
      notified += 1;
      sentChannels.forEach((c) => { if (!channels.includes(c)) channels.push(c); });
      pushHistory({ id: `${alert.id}-${now}`, ruleId: alert.id, title: alert.title, severity: alert.severity, status: event, at: new Date(now).toISOString(), channels: sentChannels });
    }

    // Resolved alerts: remove active state and send one recovery webhook (email recovery is intentionally omitted to avoid noise).
    for (const [ruleId, state] of Array.from(activeNotifications.entries())) {
      if (currentIds.has(ruleId)) continue;
      activeNotifications.delete(ruleId);
      resolved += 1;
      const sentChannels: string[] = [];
      if (config.webhookUrl) {
        try {
          const recovery: ObservabilityAlert = {
            id: ruleId,
            title: state.title,
            severity: state.severity,
            area: 'api',
            message: 'This alert is no longer firing.',
            value: 'Recovered',
            threshold: '',
            suggestedAction: 'No action needed.',
            actionLabel: '',
          };
          await postWebhook(createWebhookPayload('resolved', [recovery]), config);
          sentChannels.push('webhook');
        } catch (error) {
          console.error('Alert recovery webhook failed:', (error as Error)?.message);
        }
      }
      pushHistory({ id: `${ruleId}-resolved-${now}`, ruleId, title: state.title, severity: state.severity, status: 'resolved', at: new Date(now).toISOString(), channels: sentChannels });
    }
    return { notified, resolved, channels };
  } finally {
    syncInFlight = false;
  }
};

export interface TestNotificationResult {
  webhook: 'sent' | 'skipped' | 'failed';
  email: 'sent' | 'skipped' | 'failed';
  detail?: string;
}

/** Sends a test through configured channels; an optional recipient lets the owner verify email delivery. */
export const sendTestNotification = async (recipient?: string | null): Promise<TestNotificationResult> => {
  const config = getNotificationConfig();
  const testAlert: ObservabilityAlert = {
    id: 'test_alert',
    title: 'Test alert from MediCore EMR',
    severity: 'info',
    area: 'api',
    message: 'This is a delivery test of the owner observability alert channels. No action is required.',
    value: 'Test',
    threshold: 'n/a',
    suggestedAction: 'Nothing to do — alerts are wired correctly.',
    actionLabel: '',
  };
  const result: TestNotificationResult = { webhook: 'skipped', email: 'skipped' };
  if (config.webhookUrl) {
    try {
      await postWebhook(createWebhookPayload('test', [testAlert]), config);
      result.webhook = 'sent';
    } catch (error) {
      result.webhook = 'failed';
      result.detail = (error as Error)?.message?.slice(0, 160);
    }
  }
  const emailTo = recipient || config.emailRecipient;
  if (emailTo && process.env.SMTP_HOST) {
    try {
      await sendAlertEmail([testAlert], 'test', emailTo);
      result.email = 'sent';
    } catch (error) {
      result.email = 'failed';
      result.detail = result.detail || (error as Error)?.message?.slice(0, 160);
    }
  }
  pushHistory({ id: `test-${Date.now()}`, ruleId: 'test_alert', title: testAlert.title, severity: 'info', status: 'test', at: new Date().toISOString(), channels: [result.webhook, result.email].filter((s) => s === 'sent') });
  return result;
};
