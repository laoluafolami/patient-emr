import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ObservabilityPayload } from '../../services/saasService';

let mockRole = 'PLATFORM_OWNER';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });
jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', role: mockRole, email: 'owner@example.com' } }),
}));
jest.mock('../../services/saasService', () => {
  const actual = jest.requireActual('../../services/saasService');
  return {
    ...actual,
    platformService: {
      observability: jest.fn(),
      testAlert: jest.fn(),
      backups: jest.fn(),
      runBackup: jest.fn(),
    },
  };
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { platformService } = require('../../services/saasService') as {
  platformService: { observability: jest.Mock; testAlert: jest.Mock; backups: jest.Mock; runBackup: jest.Mock };
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PlatformSystemHealth } = require('./PlatformSystemHealth') as typeof import('./PlatformSystemHealth');

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
    }),
  });
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = Observer;
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = Observer;
});

const win = (ok: number, fail = 0, code: string | null = null) => ({
  ok, fail, failRate: ok + fail === 0 ? 0 : Math.round((fail / (ok + fail)) * 1000) / 10,
  avgMs: 120, lastFailureAt: fail ? '2026-12-18T10:00:00.000Z' : null, lastFailureCode: fail ? code : null,
});
const windowStats = (requests: number, errors = 0) => ({
  requests, errors, clientErrors: 0, errorRate: requests ? Math.round((errors / requests) * 1000) / 10 : 0, avgMs: 120, p95Ms: 240, maxMs: 480,
});

const buildPayload = (overrides: Partial<ObservabilityPayload> = {}): ObservabilityPayload => ({
  generatedAt: '2026-12-18T10:05:00.000Z',
  snapshot: {
    generatedAt: '2026-12-18T10:05:00.000Z',
    range: '1h',
    series: Array.from({ length: 12 }, (_, i) => ({
      time: new Date(Date.UTC(2026, 11, 18, 9, i * 5)).toISOString(), requests: 10 + i, errors: i === 3 ? 2 : 0, clientErrors: 0, avgMs: 100 + i, p95Ms: 200 + i * 5, failures: 0,
    })),
    summary: { last5m: windowStats(40, 0), last1h: windowStats(240, 2), last24h: windowStats(1200, 4) },
    requestsSinceStart: { total: 5400, errors: 6, clientErrors: 2, avgMs: 118 },
    business: {
      signup: { last15m: win(1), last1h: win(3) },
      login: { last15m: win(20), last1h: win(85) },
      patient_registration: { last15m: win(12), last1h: win(50) },
      lab_upload: { last15m: win(0), last1h: win(0) },
      paystack_webhook: { last15m: win(2), last1h: win(7) },
      email: { last15m: win(6), last1h: win(14) },
      background_job: { last15m: win(1), last1h: win(4) },
      backup: { last15m: win(0), last1h: win(1) },
    },
    routes: [{ method: 'GET', route: '/api/patients', count: 120, errors: 0, avgMs: 90, maxMs: 300, lastAt: '2026-12-18T10:04:00.000Z' }],
    system: {
      startedAt: '2026-12-17T10:00:00.000Z', uptimeSeconds: 86500, nodeVersion: 'v22.11.0', environment: 'production', platform: 'linux', cpus: 1,
      memory: { rssMb: 180, heapUsedMb: 90, heapTotalMb: 140, heapLimitMb: 512, systemTotalMb: 1024, systemUsedPct: 42, heapUsedPct: 18 },
      eventLoopLagMs: 12.5,
    },
    lifetime: { businessEvents: 900, businessFailures: 2 },
  },
  database: { ok: true, latencyMs: 14, checkedAt: '2026-12-18T10:05:00.000Z' },
  backup: { configured: true, lastSuccessAt: '2026-12-18T06:00:00.000Z', ageHours: 4, maxAgeHours: 26, stale: false },
  alerts: [],
  alertHistory: [],
  connectors: { appInsights: true, metricsToken: true, alertEmail: true, alertWebhook: false, alertWebhookSecret: false, backupHeartbeat: true, cooldownMinutes: 30, azureMonitorUrl: 'https://portal.azure.com/#resource/test' },
  ...overrides,
});

describe('PlatformSystemHealth', () => {
  beforeEach(() => {
    mockRole = 'PLATFORM_OWNER';
    platformService.observability.mockReset();
    platformService.testAlert.mockReset();
    platformService.backups.mockReset();
    platformService.runBackup.mockReset();
    platformService.backups.mockResolvedValue({
      configured: true, missingSetting: null, cooldownMinutes: 10, nextAllowedAt: null, ref: 'main',
      runs: [{ id: 'r1', status: 'SUCCESS', startedAt: '2026-12-18T03:11:20.000Z', finishedAt: '2026-12-18T03:12:00.000Z', durationSeconds: 40, fileName: 'daily/medicore-20261218T031120Z.dump', sizeBytes: 128352, checksumSha256: 'c277d5c8495b2e37f826cd8681a42d72473f912f4f41cfd131592c9558d959a9', storageUrl: null, errorMessage: null }],
    });
  });

  it('shows an operational overview with real KPIs, journeys and no active alerts', async () => {
    platformService.observability.mockResolvedValue(buildPayload());
    render(<PlatformSystemHealth />);

    expect(await screen.findByText('All systems operational')).toBeInTheDocument();
    expect(platformService.observability).toHaveBeenCalledWith('1h');
    expect(screen.getAllByText('240 ms').length).toBeGreaterThan(0);
    expect(screen.getByText('All clear')).toBeInTheDocument();
    expect(screen.getByText('Database')).toBeInTheDocument();
    expect(screen.getByText('Online')).toBeInTheDocument();
    expect(screen.getByText('Fresh')).toBeInTheDocument();
    expect(screen.getAllByText('Patient registration').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /send test alert/i })).toBeInTheDocument();
  });

  it('requests a new range when the owner switches to 24h', async () => {
    platformService.observability.mockResolvedValue(buildPayload());
    render(<PlatformSystemHealth />);
    await screen.findByText('All systems operational');

    platformService.observability.mockResolvedValue(buildPayload({ generatedAt: '2026-12-18T10:06:00.000Z' }));
    await userEvent.click(screen.getByRole('button', { name: '24h' }));
    await waitFor(() => expect(platformService.observability).toHaveBeenLastCalledWith('24h'));
  });

  it('renders degraded alerts with guidance and opens a journey fly-out with failure detail', async () => {
    const base = buildPayload();
    base.snapshot.business.patient_registration = { last15m: win(8, 2, 'P2028'), last1h: win(40, 7, 'P2028') };
    base.alerts = [{
      id: 'http_error_rate', title: 'Elevated 5xx error rate', severity: 'warning', area: 'api',
      message: '1.2% of requests failed in the last 15 minutes.', value: '1.2%', threshold: '> 1%',
      suggestedAction: 'Open App Insights failures and filter on the failing route.', actionLabel: 'Open App Insights',
    }];
    platformService.observability.mockResolvedValue(base);
    render(<PlatformSystemHealth />);

    expect(await screen.findByText('Degraded — needs attention')).toBeInTheDocument();
    expect(screen.getByText('Elevated 5xx error rate')).toBeInTheDocument();
    expect(screen.getByText(/Open App Insights failures/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Azure Monitor/i })).toHaveAttribute('href', 'https://portal.azure.com/#resource/test');

    await userEvent.click(screen.getByRole('button', { name: /patient registration/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Registration failures caused by the chart-number sequence were fixed/i)).toBeInTheDocument();
    expect(within(dialog).getByText('P2028')).toBeInTheDocument();
    expect(within(dialog).getByText(/Review backend logs for this route/)).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('marks a critical state when the database probe fails and hides test alert for support staff', async () => {
    mockRole = 'PLATFORM_SUPPORT';
    platformService.observability.mockResolvedValue(buildPayload({
      database: { ok: false, latencyMs: 4000, checkedAt: '2026-12-18T10:05:00.000Z', errorCode: 'P1001' },
    }));
    render(<PlatformSystemHealth />);

    expect(await screen.findByText('Critical incident in progress')).toBeInTheDocument();
    expect(screen.getByText('Down')).toBeInTheDocument();
    expect(screen.getByText(/Error code: P1001/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send test alert/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Only the platform owner can send test alerts/i)).toBeInTheDocument();
  });

  it('sends a test alert to the address entered by the owner and shows delivery results', async () => {
    platformService.observability.mockResolvedValue(buildPayload());
    platformService.testAlert.mockResolvedValue({ email: 'sent', webhook: 'skipped' });
    render(<PlatformSystemHealth />);
    await screen.findByText('All systems operational');

    await userEvent.click(screen.getByRole('button', { name: /send test alert/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByPlaceholderText('owner@clinic.example'), 'oncall@clinic.example');
    await userEvent.click(within(dialog).getByRole('button', { name: /send test alert/i }));

    await waitFor(() => expect(platformService.testAlert).toHaveBeenCalledWith('oncall@clinic.example'));
    expect(await within(dialog).findByText('Email: sent')).toBeInTheDocument();
    expect(within(dialog).getByText('Webhook: skipped')).toBeInTheDocument();
  });

  it('rejects an invalid test-alert email without calling the API', async () => {
    platformService.observability.mockResolvedValue(buildPayload());
    render(<PlatformSystemHealth />);
    await screen.findByText('All systems operational');

    await userEvent.click(screen.getByRole('button', { name: /send test alert/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByPlaceholderText('owner@clinic.example'), 'not-an-email');
    await userEvent.click(within(dialog).getByRole('button', { name: /send test alert/i }));

    expect(await within(dialog).findByText(/Enter a valid email address/)).toBeInTheDocument();
    expect(platformService.testAlert).not.toHaveBeenCalled();
  });

  it('shows backup history and starts a manual backup from the fly-out', async () => {
    platformService.observability.mockResolvedValue(buildPayload());
    platformService.runBackup.mockResolvedValue({ dispatched: true, ref: 'main', workflow: 'database-backup.yml', actionsUrl: 'https://github.com/laoluafolami/patient-emr/actions', nextAllowedAt: '2026-12-18T10:20:00.000Z' });
    render(<PlatformSystemHealth />);
    await screen.findByText('All systems operational');

    await userEvent.click(screen.getByRole('button', { name: /backups & run now/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/daily\/medicore-20261218T031120Z\.dump/)).toBeInTheDocument();
    expect(within(dialog).getByText(/125\.3 KB/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /run backup now/i }));
    await waitFor(() => expect(platformService.runBackup).toHaveBeenCalledTimes(1));
    expect(await within(dialog).findByText('Backup workflow started.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Watch progress/i })).toHaveAttribute('href', 'https://github.com/laoluafolami/patient-emr/actions');
  });

  it('disables manual backup and explains the missing setting when not configured', async () => {
    platformService.observability.mockResolvedValue(buildPayload());
    platformService.backups.mockResolvedValue({ configured: false, missingSetting: 'GITHUB_BACKUP_TOKEN', cooldownMinutes: 10, nextAllowedAt: null, ref: 'main', runs: [] });
    render(<PlatformSystemHealth />);
    await screen.findByText('All systems operational');

    await userEvent.click(screen.getByRole('button', { name: /backups & run now/i }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('GITHUB_BACKUP_TOKEN')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /run backup now/i })).toBeDisabled();
  });
});
