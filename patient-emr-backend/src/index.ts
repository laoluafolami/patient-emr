import dotenv from 'dotenv';
dotenv.config();

import app from './app';
import { startSubscriptionRenewals } from './utils/subscriptionRenewal';

const PORT = process.env.PORT || 3001;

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
});
