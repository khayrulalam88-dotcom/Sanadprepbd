import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PWA_MANIFEST_SPEC,
  buildOfflineActionMessage,
  isBrowserOffline,
  isNeverCachedUrl,
  isSafeRefreshAllowedDuringExam
} from '../src/lib/pwaHelpers.ts';

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(buf.subarray(0, 8).equals(pngSig), true, `${filePath} must have valid PNG signature`);
  const chunkType = buf.subarray(12, 16).toString('ascii');
  assert.equal(chunkType, 'IHDR', `${filePath} must start with IHDR chunk`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

describe('Sanad Prep BD — Production-Safe PWA Implementation Tests', () => {
  test('1. PNG & SVG app icons exist with required 192x192, 512x512, maskable 512x512, and 180x180 dimensions', () => {
    const publicDir = path.resolve(process.cwd(), 'public');

    assert.deepEqual(readPngDimensions(path.join(publicDir, 'pwa-192x192.png')), {
      width: 192,
      height: 192
    });
    assert.deepEqual(readPngDimensions(path.join(publicDir, 'pwa-512x512.png')), {
      width: 512,
      height: 512
    });
    assert.deepEqual(readPngDimensions(path.join(publicDir, 'pwa-maskable-512x512.png')), {
      width: 512,
      height: 512
    });
    assert.deepEqual(readPngDimensions(path.join(publicDir, 'apple-touch-icon.png')), {
      width: 180,
      height: 180
    });

    const svg = fs.readFileSync(path.join(publicDir, 'icon.svg'), 'utf-8');
    assert.ok(svg.includes('<svg') && svg.includes('#102A43'));
  });

  test('2. Manifest spec, index.html head tags, and built manifest.webmanifest meet PWA installability standards', () => {
    assert.equal(PWA_MANIFEST_SPEC.id, '/');
    assert.equal(PWA_MANIFEST_SPEC.name, 'Sanad Prep BD');
    assert.ok(PWA_MANIFEST_SPEC.short_name.length <= 12);
    assert.equal(PWA_MANIFEST_SPEC.start_url, '/');
    assert.equal(PWA_MANIFEST_SPEC.scope, '/');
    assert.equal(PWA_MANIFEST_SPEC.display, 'standalone');
    assert.equal(PWA_MANIFEST_SPEC.theme_color, '#102A43');
    assert.equal(PWA_MANIFEST_SPEC.background_color, '#F5F7FA');

    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    assert.ok(indexHtml.includes('<meta name="theme-color" content="#102A43" />'));
    assert.ok(indexHtml.includes('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />'));
    assert.ok(indexHtml.includes('<link rel="icon" type="image/svg+xml" href="/icon.svg" />'));

    const tsconfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'tsconfig.json'), 'utf-8')
    ) as { compilerOptions: { types: string[] } };
    assert.ok(tsconfig.compilerOptions.types.includes('vite-plugin-pwa/client'));

    // If production build artifacts exist, validate generated dist/manifest.webmanifest too
    const distManifestPath = path.resolve(process.cwd(), 'dist/manifest.webmanifest');
    if (fs.existsSync(distManifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(distManifestPath, 'utf-8')) as {
        id: string;
        name: string;
        short_name: string;
        start_url: string;
        scope: string;
        display: string;
        theme_color: string;
        background_color: string;
        icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
      };
      assert.equal(manifest.id, '/');
      assert.equal(manifest.name, 'Sanad Prep BD');
      assert.equal(manifest.short_name, 'SanadPrep');
      assert.equal(manifest.start_url, '/');
      assert.equal(manifest.scope, '/');
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.theme_color, '#102A43');
      assert.equal(manifest.background_color, '#F5F7FA');
      assert.ok(
        manifest.icons.some(i => i.sizes === '192x192' && i.purpose === 'any' && i.type === 'image/png')
      );
      assert.ok(
        manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'any' && i.type === 'image/png')
      );
      assert.ok(
        manifest.icons.some(
          i => i.sizes === '512x512' && i.purpose === 'maskable' && i.type === 'image/png'
        )
      );
    }
  });

  test('3. Security caching boundary: API, Firebase Auth, questions, exam submissions, payments, and student endpoints are strictly NetworkOnly', () => {
    const neverCachedSamples = [
      '/health',
      '/api/auth/session',
      '/api/questions?subjectId=sub_cpc&limit=100',
      '/api/practice/check',
      '/api/previous-year-practice/attempts',
      '/api/exams/start',
      '/api/exams/submit',
      '/api/results',
      '/api/payments/create',
      '/api/payments/my',
      '/api/admin/stats',
      '/__/auth/handler',
      'https://identitytoolkit.googleapis.com/v1/accounts:lookup',
      'https://securetoken.googleapis.com/v1/token',
      'https://firestore.googleapis.com/v1/projects/p/databases/d/documents',
      'https://accounts.google.com/o/oauth2/v2/auth'
    ];
    for (const sample of neverCachedSamples) {
      assert.equal(isNeverCachedUrl(sample), true, `Expected ${sample} to NEVER be cached`);
    }

    const safeStaticSamples = [
      '/',
      '/assets/index-123.js',
      '/pwa-192x192.png',
      '/icon.svg'
    ];
    for (const sample of safeStaticSamples) {
      assert.equal(isNeverCachedUrl(sample), false, `Expected static ${sample} not flagged as API/Auth`);
    }

    const viteConfigSrc = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf-8');
    assert.ok(viteConfigSrc.includes("registerType: 'prompt'"));
    assert.ok(viteConfigSrc.includes("handler: 'NetworkOnly'"));
    assert.ok(viteConfigSrc.includes("navigateFallback: '/index.html'"));
    assert.ok(viteConfigSrc.includes('/^\\/api(\\/|$)/'));
    assert.ok(viteConfigSrc.includes('/^\\/__\\//'));
    assert.ok(viteConfigSrc.includes('identitytoolkit|securetoken|firestore'));
    assert.ok(viteConfigSrc.includes('accounts\\.google\\.com'));

    // Verify public/_headers keeps security headers intact while forbidding stale SW caching
    const headersFile = fs.readFileSync(path.resolve(process.cwd(), 'public/_headers'), 'utf-8');
    assert.ok(headersFile.includes('X-Frame-Options: DENY'));
    assert.ok(headersFile.includes('X-Content-Type-Options: nosniff'));
    assert.ok(headersFile.includes('/sw.js'));
    assert.ok(headersFile.includes('/manifest.webmanifest'));
  });

  test('4. Offline guards never falsely claim exam submission succeeded and defer unsafe mid-exam refresh', () => {
    assert.equal(isBrowserOffline({ onLine: false }), true);
    assert.equal(isBrowserOffline({ onLine: true }), false);

    const manualOfflineMsg = buildOfflineActionMessage('exam_submit', false);
    assert.ok(manualOfflineMsg.includes('অফলাইন'));
    assert.ok(manualOfflineMsg.includes('সম্ভব নয়'));
    assert.ok(manualOfflineMsg.includes('সংরক্ষিত'));

    const timeoutOfflineMsg = buildOfflineActionMessage('exam_submit', true);
    assert.ok(timeoutOfflineMsg.includes('অফলাইনে'));
    assert.ok(timeoutOfflineMsg.includes('জমা দেওয়া যায়নি'));

    assert.equal(isSafeRefreshAllowedDuringExam('in_progress'), false);
    assert.equal(isSafeRefreshAllowedDuringExam('submitted'), true);
    assert.equal(isSafeRefreshAllowedDuringExam(undefined), true);

    const appCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf-8');
    const examSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ExamScreen.tsx'), 'utf-8');
    const apiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/api.ts'), 'utf-8');
    const navbarSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf-8');
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');

    assert.ok(appCtxSrc.includes('isBrowserOffline()'));
    assert.ok(appCtxSrc.includes("buildOfflineActionMessage('exam_submit', isAutoTimeout)"));
    assert.ok(examSrc.includes('useOnlineStatus'));
    assert.ok(examSrc.includes('disabled={isSubmittingExam || !isOnline}'));
    assert.ok(apiSrc.includes('isBrowserOffline()'));
    assert.ok(navbarSrc.includes('PWAInstallButton'));
    assert.ok(appSrc.includes('PWAStatusAndUpdateBanner'));
  });

  test('5. PWA update flow sends single SKIP_WAITING without updateSW(true) race and prevents sticky banner / stuck spinner', async () => {
    const { executeSafeServiceWorkerUpdate } = await import('../src/lib/pwaHelpers.ts');

    const updateSwCalls: Array<boolean | undefined> = [];
    const postedMessages: unknown[] = [];
    let reloads = 0;

    // When registration.waiting exists, SKIP_WAITING is posted once and updateSW(true) is NOT double-invoked
    const resWithWaiting = await executeSafeServiceWorkerUpdate({
      activeAttemptStatus: null,
      isOffline: false,
      registration: { waiting: { postMessage: m => postedMessages.push(m) } },
      updateSW: async reloadPage => {
        updateSwCalls.push(reloadPage);
      },
      hasTriggeredReload: () => reloads > 0,
      triggerReload: () => {
        reloads++;
      },
      scheduleTimer: cb => {
        cb();
        return setTimeout(() => undefined, 0);
      }
    });
    assert.equal(resWithWaiting.started, true);
    assert.deepEqual(postedMessages, [{ type: 'SKIP_WAITING' }]);
    assert.deepEqual(updateSwCalls, []);
    assert.equal(reloads, 1);

    // When registration.waiting is absent, updateSW(false) is used so the hook owns single controllerchange reload
    const updateSwNoWaitingCalls: Array<boolean | undefined> = [];
    let reloads2 = 0;
    const resWithoutWaiting = await executeSafeServiceWorkerUpdate({
      activeAttemptStatus: null,
      isOffline: false,
      registration: { waiting: null },
      updateSW: async reloadPage => {
        updateSwNoWaitingCalls.push(reloadPage);
      },
      hasTriggeredReload: () => reloads2 > 0,
      triggerReload: () => {
        reloads2++;
      },
      scheduleTimer: cb => {
        cb();
        return setTimeout(() => undefined, 0);
      }
    });
    assert.equal(resWithoutWaiting.started, true);
    assert.deepEqual(updateSwNoWaitingCalls, [false]);
    assert.equal(reloads2, 1);

    const hookSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/usePWAUpdate.ts'), 'utf-8');
    assert.ok(hookSrc.includes('dismissedWaitingKeyRef'));
    assert.ok(hookSrc.includes('setNeedRefresh(false)'));
    assert.ok(hookSrc.includes('reloadRecoveryTimerRef'));
    assert.ok(hookSrc.includes('swActivatedRef'));
    assert.ok(hookSrc.includes('reloadOnlyAfterActivation'));
    assert.equal(hookSrc.includes('clearStaleStaticCachesOnly'), false);

    // Ensure safeReloadOnce never hides the banner before reload actually replaces the page
    const safeReloadStart = hookSrc.indexOf('const safeReloadOnce = useCallback');
    const safeReloadEnd = hookSrc.indexOf('window.location.reload()', safeReloadStart);
    assert.ok(safeReloadStart >= 0 && safeReloadEnd > safeReloadStart);
    const beforeReloadSlice = hookSrc.slice(safeReloadStart, safeReloadEnd);
    assert.equal(
      beforeReloadSlice.includes('setNeedRefresh(false)'),
      false,
      'safeReloadOnce must NOT clear needRefresh before window.location.reload() succeeds'
    );
  });
});
