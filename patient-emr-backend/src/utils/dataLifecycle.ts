import { expireOldExports } from './dataExport';
import { runPurgeSweep } from './closure';

/** One pass of data-lifecycle housekeeping: expire stale export downloads, purge clinics whose retention has ended. */
export const runDataLifecycle = async () => {
  const expiredExports = await expireOldExports();
  const purged = await runPurgeSweep();
  return { expiredExports, purged };
};

export const startDataLifecycle = (intervalMs = 60 * 60 * 1000): (() => void) => {
  const tick = () => {
    runDataLifecycle()
      .then(({ expiredExports, purged }) => {
        if (expiredExports) console.log(`[lifecycle] expired ${expiredExports} export download(s)`);
        for (const p of purged) console.log(`[lifecycle] purged clinic ${p.organisationId}: ${p.result.certificateRef}`);
      })
      .catch((error) => console.error('[lifecycle] sweep failed:', error?.message));
  };
  const first = setTimeout(tick, 30_000);
  const timer = setInterval(tick, intervalMs);
  first.unref?.();
  timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
};
