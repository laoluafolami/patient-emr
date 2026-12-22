import { useCallback, useEffect, useRef, useState } from 'react';
import { apiMessage } from '../services/emrService';

interface UseLiveDataResult<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  refresh: (silent?: boolean) => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

/**
 * Like useApi, but polls silently in the background so clinic queues stay live
 * without flashing a loading skeleton on every refresh.
 */
export function useLiveData<T>(
  loader: () => Promise<T>,
  deps: React.DependencyList = [],
  intervalMs = 15000
): UseLiveDataResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const inFlight = useRef(false);

  const refresh = useCallback(async (silent = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!silent) setLoading(true);
    try {
      const result = await loaderRef.current();
      setData(result);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      // Keep showing the last good queue if a background poll fails.
      if (!silent) setError(apiMessage(err, 'Failed to load data.'));
    } finally {
      inFlight.current = false;
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh(false);
    if (!intervalMs) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error, lastUpdated, refresh, setData };
}
