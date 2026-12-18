import { useCallback, useEffect, useRef, useState } from 'react';

interface UsePollingOptions {
  enabled: boolean;
  intervalMs?: number;
  fetcher: () => Promise<number>;
}

export function usePolling({ enabled, intervalMs = 25_000, fetcher }: UsePollingOptions) {
  const [pendingCount, setPendingCount] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const checkNow = useCallback(async () => {
    if (!enabled) return;
    try {
      const count = await fetcherRef.current();
      if (count > 0) setPendingCount(count);
    } catch {
      // Polling is best-effort; silent fail avoids disrupting timeline reading
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setPendingCount(0);
      return;
    }
    const timer = window.setInterval(() => {
      void checkNow();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs, checkNow]);

  const clearPending = useCallback(() => setPendingCount(0), []);

  return { pendingCount, clearPending, checkNow };
}
