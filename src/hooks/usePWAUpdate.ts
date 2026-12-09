import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import {
  executeSafeServiceWorkerUpdate,
  isBrowserOffline,
  isSafeRefreshAllowedDuringExam
} from '../lib/pwaHelpers';

export function usePWAUpdate(
  activeAttemptStatus?: string | null,
  activeVerificationAttemptStatus?: string | null
) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const hasTriggeredReloadRef = useRef(false);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef<string | null | undefined>(activeAttemptStatus);
  statusRef.current = activeAttemptStatus;
  const verificationStatusRef = useRef<string | null | undefined>(activeVerificationAttemptStatus);
  verificationStatusRef.current = activeVerificationAttemptStatus;

  const safeReloadOnce = useCallback(() => {
    if (hasTriggeredReloadRef.current) return;
    if (!isSafeRefreshAllowedDuringExam(statusRef.current, verificationStatusRef.current)) return;
    hasTriggeredReloadRef.current = true;
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    window.location.reload();
  }, []);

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
        if (registration?.waiting) {
          setNeedRefresh(true);
        }
      },
      onRegisterError(err) {
        console.warn('[SanadPrep PWA] Service worker registration failed:', err);
      }
    });

    updateSwFnRef.current = updateSW;

    // Detect an already-waiting service worker after cold launch or tab restore
    void navigator.serviceWorker.ready
      .then(reg => {
        registrationRef.current = reg;
        if (reg.waiting) {
          setNeedRefresh(true);
        }
      })
      .catch(() => undefined);

    const handleControllerChange = () => {
      safeReloadOnce();
    };

    const checkForUpdates = () => {
      if (navigator.onLine !== false && registrationRef.current) {
        void registrationRef.current
          .update()
          .then(() => {
            if (registrationRef.current?.waiting) {
              setNeedRefresh(true);
            }
          })
          .catch(() => undefined);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkForUpdates();
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', checkForUpdates);
    window.addEventListener('online', checkForUpdates);

    return () => {
      if (fallbackTimerRef.current) {
        clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', checkForUpdates);
      window.removeEventListener('online', checkForUpdates);
    };
  }, [safeReloadOnce]);

  const applyUpdate = useCallback(async () => {
    if (isUpdating) return;
    setUpdateError(null);

    if (!isSafeRefreshAllowedDuringExam(statusRef.current, verificationStatusRef.current)) {
      return;
    }

    setIsUpdating(true);
    try {
      let reg = registrationRef.current;
      if (!reg && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          reg = (await navigator.serviceWorker.getRegistration()) ?? null;
          registrationRef.current = reg;
        } catch {
          reg = null;
        }
      }

      const outcome = await executeSafeServiceWorkerUpdate({
        activeAttemptStatus: statusRef.current,
        activeVerificationAttemptStatus: verificationStatusRef.current,
        isOffline: isBrowserOffline(),
        registration: reg,
        updateSW: updateSwFnRef.current,
        hasTriggeredReload: () => hasTriggeredReloadRef.current,
        triggerReload: safeReloadOnce,
        scheduleTimer: (cb, ms) => {
          fallbackTimerRef.current = setTimeout(cb, ms);
          return fallbackTimerRef.current;
        }
      });

      if (!outcome.started) {
        setUpdateError(outcome.message || 'আপডেট সম্পন্ন করা যায়নি।');
        setIsUpdating(false);
      }
    } catch {
      setUpdateError('আপডেট চালু করা যায়নি। অনুগ্রহ করে রিফ্রেশ করুন।');
      setIsUpdating(false);
    }
  }, [isUpdating, safeReloadOnce]);

  const dismissUpdate = useCallback(() => {
    setNeedRefresh(false);
    setUpdateError(null);
  }, []);

  const dismissOfflineReady = useCallback(() => {
    setOfflineReady(false);
  }, []);

  return {
    needRefresh,
    offlineReady,
    isUpdating,
    updateError,
    applyUpdate,
    dismissUpdate,
    dismissOfflineReady
  };
}
