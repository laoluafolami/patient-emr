import dotenv from 'dotenv';
dotenv.config();

import app from './app';
import { startSubscriptionRenewals } from './utils/subscriptionRenewal';
import { validateStartupEnv } from './utils/startupConfig';
import { initApplicationInsights } from './observability/appInsights';
import { startObservabilityMonitor } from './observability/monitor';

const PORT = process.env.PORT || 3001;

// Refuse to boot in production with missing JWT_SECRET / FRONTEND_URL / DATABASE_URL.
validateStartupEnv();
initApplicationInsights();

// ============================================================================
// SERVER STARTUP
// ============================================================================

app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║         Patient EMR System — Backend API                   ║
╚════════════════════════════════════════════════════════════╝

  ✓ Server running on port ${PORT}
  ✓ Environment: ${process.env.NODE_ENV || 'development'}
  ✓ CORS enabled for: ${process.env.CORS_ORIGIN || 'http://localhost:3000'}
  ✓ Health check: GET http://localhost:${PORT}/health

  Ready to accept requests...
  `);

  // Card renewals, grace-period suspensions and cancellations for platform subscriptions.
  startSubscriptionRenewals();
  // Database health, runtime probes and alert notification dispatch.
  startObservabilityMonitor();
});
