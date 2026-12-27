import * as appInsights from 'applicationinsights';

let started = false;

/**
 * Starts Azure Application Insights when APPLICATIONINSIGHTS_CONNECTION_STRING is set.
 * Console auto-collection stays off so request bodies and clinical data never leave the app via logs.
 */
export const initApplicationInsights = (): boolean => {
  if (started) return true;
  const connectionString = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING?.trim();
  if (!connectionString) return false;
  try {
    appInsights
      .setup(connectionString)
      .setAutoCollectRequests(true)
      .setAutoCollectDependencies(true)
      .setAutoCollectExceptions(true)
      .setAutoCollectPerformance(true, true)
      .setAutoCollectConsole(false)
      .setSendLiveMetrics(true)
      .setDistributedTracingMode(appInsights.DistributedTracingModes.AI_AND_W3C)
      .start();
    if (appInsights.defaultClient) {
      appInsights.defaultClient.context.tags[appInsights.defaultClient.context.keys.cloudRole] = 'medicore-emr-api';
    }
    started = true;
    console.log('Application Insights telemetry enabled.');
    return true;
  } catch (error) {
    console.error('Application Insights initialization failed:', (error as Error)?.message);
    return false;
  }
};

/** Reports a handled error to Application Insights when telemetry is enabled (no-op otherwise). */
export const trackException = (error: unknown, properties: Record<string, string> = {}): void => {
  if (!started || !appInsights.defaultClient) return;
  const err = error instanceof Error ? error : new Error(String(error));
  appInsights.defaultClient.trackException({ exception: err, properties });
};
