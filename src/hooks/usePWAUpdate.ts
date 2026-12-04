import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { clearStaleStaticCachesOnly, isSafeRefreshAllowedDuringExam } from '../lib/pwaHelpers';

export function usePWAUpdate(activeAttemptStatus?: string | null) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const hasTriggeredReloadRef = useRef(false);
  const statusRef = useRef<string | null | undefined>(activeAttemptStatus);
  statusRef.current = activeAttemptStatus;

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedRefresh(true);
      },
      onOfflineReady() {
        setOfflineReady(true);
      },
      onRegisteredSW(_swUrl, registration) {
        registrationRef.current = registration ?? null;
      },
      onRegisterError(err) {
        console.warn('[SanadPrep PWA] Service worker registration failed:', err);
      }
    });

    updateSwFnRef.current = updateSW;

    const handleControllerChange = () => {
      if (hasTriggeredReloadRef.current) return;
      if (!isSafeRefreshAllowedDuringExam(statusRef.current)) return;
      hasTriggeredReloadRef.current = true;
      window.location.reload();
    };

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine !== false &&
        registrationRef.current
      ) {
        void registrationRef.current.update().catch(() => undefined);
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const applyUpdate = useCallback(async () => {
    if (isUpdating) return;
    if (!isSafeRefreshAllowedDuringExam(statusRef.current)) return;
    setIsUpdating(true);
    try {
      await clearStaleStaticCachesOnly();
      if (updateSwFnRef.current) {
        await updateSwFnRef.current(true);
      } else if (registrationRef.current?.waiting) {
        registrationRef.current.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    } finally {
      setIsUpdating(false);
    }
  }, [isUpdating]);

  const dismissUpdate = useCallback(() => {
    setNeedRefresh(false);
  }, []);

  const dismissOfflineReady = useCallback(() => {
    setOfflineReady(false);
  }, []);

  return {
    needRefresh,
    offlineReady,
    isUpdating,
    applyUpdate,
    dismissUpdate,
    dismissOfflineReady
  };
}
