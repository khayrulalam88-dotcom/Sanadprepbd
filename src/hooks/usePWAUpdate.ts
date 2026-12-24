import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import {
  executeSafeServiceWorkerUpdate,
  isBrowserOffline,
  isSafeRefreshAllowedDuringExam
} from '../lib/pwaHelpers';

function getWaitingWorkerKey(reg: ServiceWorkerRegistration | null | undefined): ServiceWorker | null {
  // The script URL stays /sw.js across deployments; the actual worker identity changes.
  return reg?.waiting ?? null;
}

export function usePWAUpdate(activeAttemptStatus?: string | null) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const hasTriggeredReloadRef = useRef(false);
  const swActivatedRef = useRef(false);
  const userRequestedUpdateRef = useRef(false);
  const hadControllerAtMountRef = useRef(false);
  const dismissedWaitingKeyRef = useRef<ServiceWorker | 'pending-refresh' | null>(null);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadRecoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef<string | null | undefined>(activeAttemptStatus);
  statusRef.current = activeAttemptStatus;

  const markNeedRefreshIfNotDismissed = useCallback((reg?: ServiceWorkerRegistration | null) => {
    const targetReg = reg ?? registrationRef.current;
    const key = getWaitingWorkerKey(targetReg);
    if (key && dismissedWaitingKeyRef.current === key) {
      return;
    }
    if (!key && dismissedWaitingKeyRef.current === 'pending-refresh') {
      return;
    }
    setNeedRefresh(true);
  }, []);

  const safeReloadOnce = useCallback(() => {
    if (hasTriggeredReloadRef.current) return;
    if (!isSafeRefreshAllowedDuringExam(statusRef.current)) {
      setIsUpdating(false);
      return;
    }

    hasTriggeredReloadRef.current = true;
    dismissedWaitingKeyRef.current = null;
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    if (reloadRecoveryTimerRef.current) {
      clearTimeout(reloadRecoveryTimerRef.current);
      reloadRecoveryTimerRef.current = null;
    }

    // Do NOT clear needRefresh here: the banner disappears automatically only after the
    // newly activated service worker reloads the document and the updated app boots.
    // Safety recovery timer in case the host shell/iframe suppresses window.location.reload()
    reloadRecoveryTimerRef.current = setTimeout(() => {
      hasTriggeredReloadRef.current = false;
      userRequestedUpdateRef.current = false;
      setIsUpdating(false);
      setNeedRefresh(true);
      setUpdateError('স্বয়ংক্রিয় রিফ্রেশ সম্পন্ন হয়নি — অনুগ্রহ করে ব্রাউজার রিফ্রেশ করুন।');
    }, 3500);

    try {
      window.location.reload();
    } catch {
      if (reloadRecoveryTimerRef.current) {
        clearTimeout(reloadRecoveryTimerRef.current);
        reloadRecoveryTimerRef.current = null;
      }
      hasTriggeredReloadRef.current = false;
      userRequestedUpdateRef.current = false;
      setIsUpdating(false);
      setNeedRefresh(true);
      setUpdateError('আপডেট সম্পন্ন করতে অনুগ্রহ করে পেজটি রিফ্রেশ করুন।');
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    hadControllerAtMountRef.current = Boolean(navigator.serviceWorker.controller);

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        markNeedRefreshIfNotDismissed(registrationRef.current);
      },
      onOfflineReady() {
        setOfflineReady(true);
      },
      onRegisteredSW(_swUrl, registration) {
        registrationRef.current = registration ?? null;
        if (registration?.waiting) {
          markNeedRefreshIfNotDismissed(registration);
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
          markNeedRefreshIfNotDismissed(reg);
        }
      })
      .catch(() => undefined);

    const handleControllerChange = () => {
      swActivatedRef.current = true;
      if (userRequestedUpdateRef.current || hadControllerAtMountRef.current) {
        safeReloadOnce();
      }
    };

    const checkForUpdates = () => {
      if (navigator.onLine !== false && registrationRef.current) {
        void registrationRef.current
          .update()
          .then(() => {
            if (registrationRef.current?.waiting) {
              markNeedRefreshIfNotDismissed(registrationRef.current);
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
      if (reloadRecoveryTimerRef.current) {
        clearTimeout(reloadRecoveryTimerRef.current);
        reloadRecoveryTimerRef.current = null;
      }
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', checkForUpdates);
      window.removeEventListener('online', checkForUpdates);
    };
  }, [markNeedRefreshIfNotDismissed, safeReloadOnce]);

  const applyUpdate = useCallback(async () => {
    if (isUpdating) return;
    setUpdateError(null);

    if (!isSafeRefreshAllowedDuringExam(statusRef.current)) {
      return;
    }

    userRequestedUpdateRef.current = true;
    swActivatedRef.current = false;
    dismissedWaitingKeyRef.current = null;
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

      if (reg?.waiting) {
        const waitingWorker = reg.waiting;
        waitingWorker.addEventListener('statechange', () => {
          if (waitingWorker.state === 'activated') {
            swActivatedRef.current = true;
            safeReloadOnce();
          }
        });
      }

      const reloadOnlyAfterActivation = () => {
        const currentReg = registrationRef.current ?? reg;
        const waitingWorker = currentReg?.waiting;
        if (!waitingWorker || swActivatedRef.current || waitingWorker.state === 'activated') {
          safeReloadOnce();
          return;
        }
        if (waitingWorker.state === 'activating') {
          waitingWorker.addEventListener(
            'statechange',
            () => {
              if (waitingWorker.state === 'activated') {
                swActivatedRef.current = true;
                safeReloadOnce();
              }
            },
            { once: true }
          );
          return;
        }
        // Waiting worker did not activate yet — keep banner visible with explicit retry/refresh
        userRequestedUpdateRef.current = false;
        setIsUpdating(false);
        setNeedRefresh(true);
        setUpdateError('নতুন সংস্করণ সক্রিয় হয়নি — অনুগ্রহ করে পেজটি রিফ্রেশ করে আবার চেষ্টা করুন।');
      };

      const outcome = await executeSafeServiceWorkerUpdate({
        activeAttemptStatus: statusRef.current,
        isOffline: isBrowserOffline(),
        registration: reg,
        updateSW: updateSwFnRef.current,
        hasTriggeredReload: () => hasTriggeredReloadRef.current,
        triggerReload: reloadOnlyAfterActivation,
        scheduleTimer: (cb, ms) => {
          if (fallbackTimerRef.current) {
            clearTimeout(fallbackTimerRef.current);
          }
          fallbackTimerRef.current = setTimeout(cb, ms);
          return fallbackTimerRef.current;
        }
      });

      if (!outcome.started) {
        userRequestedUpdateRef.current = false;
        setUpdateError(outcome.message || 'আপডেট সম্পন্ন করা যায়নি।');
        setIsUpdating(false);
      }
    } catch {
      userRequestedUpdateRef.current = false;
      setUpdateError('আপডেট চালু করা যায়নি। অনুগ্রহ করে রিফ্রেশ করুন।');
      setIsUpdating(false);
    }
  }, [isUpdating, safeReloadOnce]);

  const dismissUpdate = useCallback(() => {
    dismissedWaitingKeyRef.current =
      getWaitingWorkerKey(registrationRef.current) || 'pending-refresh';
    setNeedRefresh(false);
    setUpdateError(null);
    setIsUpdating(false);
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
