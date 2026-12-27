import dotenv from 'dotenv';
import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

dotenv.config();


// Import routes
import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import activityLogRoutes from './routes/activityLogs';
import patientRoutes from './routes/patients';
import vitalsRoutes from './routes/vitals';
import recordsRoutes from './routes/records';
import appointmentRoutes from './routes/appointments';
import schedulingRoutes from './routes/scheduling';
import labRoutes from './routes/labs';
import labOrderRoutes from './routes/labOrders';
import prescriptionRoutes from './routes/prescriptions';
import pharmacyRoutes from './routes/pharmacy';
import consultationRoutes from './routes/consultations';
import reportRoutes from './routes/reports';
import messageRoutes from './routes/messages';
import notificationRoutes from './routes/notifications';
import dashboardRoutes from './routes/dashboard';
import settingsRoutes from './routes/settings';
import systemRoutes from './routes/system';
import visitRoutes from './routes/visits';
import inviteRoutes from './routes/invites';
import organisationRoutes from './routes/organisation';
import billingRoutes from './routes/billing';
import billingWebhookRoutes from './routes/billingWebhook';
import fhirRoutes from './routes/fhir';
import publicRoutes from './routes/public';
import subscriptionRoutes from './routes/subscription';
import platformRoutes from './routes/platform';
import observabilityRoutes from './routes/observability';

// Import middleware
import { errorHandler } from './middleware/errorHandler';
import { metricsMiddleware } from './middleware/metrics';
import { observabilityMiddleware } from './observability/middleware';
import { publicAppUrl } from './utils/appUrl';

// Initialize Express app
const app: Express = express();

// Trust proxy — required for correct IP detection behind Render/Netlify/etc.
app.set('trust proxy', 1);

// ============================================================================
// MIDDLEWARE CONFIGURATION
// ============================================================================

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// CORS middleware — CORS_ORIGIN takes one origin or a comma-separated list, so a
// deployment can allow both the apex and www host (e.g. "https://task-app.online,https://www.task-app.online").
const allowedOriginsFrom = (raw: string | undefined): string[] =>
  (raw || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
const corsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // Requests without an Origin header (curl, health probes) are not browser CORS requests.
    if (!origin || allowedOriginsFrom(process.env.CORS_ORIGIN).includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
  optionsSuccessStatus: 200,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Background', 'X-App-Origin'],
  exposedHeaders: ['X-Session-Expires-At', 'X-Session-Timeout', 'X-Request-Id'],
};
app.use(cors(corsOptions));

// Correlation IDs, rolling request metrics and business outcome metrics.
app.use(observabilityMiddleware);

// Liveness/readiness probes, Prometheus scrape endpoint, request logging
morgan.token('requestId', (req) => (req as Request & { requestId?: string }).requestId || '-');
const morganFormat =
  process.env.NODE_ENV === 'production'
    ? ':remote-addr - :remote-user [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent" rid=:requestId latency=:response-time'
    : 'dev';
app.use(morgan(morganFormat));
app.use(observabilityRoutes);

// Body parsing
app.use(express.json({
  limit: '10mb',
  // Keep the raw body so webhook signatures (Paystack) can be verified byte-for-byte.
  verify: (req: any, _res, buf) => { req.rawBody = buf; },
}));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ============================================================================
// HEALTH CHECK
// ============================================================================

app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// ============================================================================
// API ROUTES
// ============================================================================

app.use(metricsMiddleware);
app.use('/api/public', publicRoutes); // pricing, branding, self-serve signup — no session
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/activity-logs', activityLogRoutes);
app.use('/api/patients', patientRoutes);
app.use('/api/vitals', vitalsRoutes);
app.use('/api/records', recordsRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/scheduling', schedulingRoutes);
app.use('/api/labs', labRoutes);
app.use('/api/lab-orders', labOrderRoutes);
app.use('/api/prescriptions', prescriptionRoutes);
app.use('/api/pharmacy', pharmacyRoutes);
app.use('/api/consultations', consultationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/visits', visitRoutes);
app.use('/api/invites', inviteRoutes);
app.use('/api/organisation', organisationRoutes);
app.use('/api/billing/paystack', billingWebhookRoutes); // signed webhook, no user session
app.use('/api/billing', billingRoutes);
app.use('/api/fhir', fhirRoutes);
app.use('/api/subscription', subscriptionRoutes); // clinic admin: plan, usage, card checkout, retention
app.use('/api/platform', platformRoutes); // platform owner & support console

// ============================================================================
// ERROR HANDLING
// ============================================================================

// Invite and password-reset links belong to the web app. If one is opened on the API host
// (e.g. an older link built from the API's port), send the visitor to the app with the query intact.
app.get(['/accept-invite', '/reset-password'], (req: Request, res: Response) => {
  const queryIndex = req.originalUrl.indexOf('?');
  const search = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
  res.redirect(302, `${publicAppUrl(req)}${req.path}${search}`);
});

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'Not Found',
    message: `Endpoint ${_req.method} ${_req.path} does not exist`,
    timestamp: new Date().toISOString(),
  });
});

// Global error handler
app.use(errorHandler);

export default app;
