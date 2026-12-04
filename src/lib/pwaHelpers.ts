export const PWA_MANIFEST_SPEC = {
  id: '/',
  name: 'Sanad Prep BD',
  short_name: 'SanadPrep',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  theme_color: '#102A43',
  background_color: '#F5F7FA'
} as const;

export const NEVER_CACHED_HOSTS = new Set<string>([
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firestore.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'www.googleapis.com',
  'apis.google.com',
  'accounts.google.com'
]);

export function isNeverCachedUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl, 'https://sanadprepbd.com');
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    if (NEVER_CACHED_HOSTS.has(host)) {
      return true;
    }

    if (
      pathname === '/health' ||
      pathname === '/api' ||
      pathname.startsWith('/api/') ||
      pathname === '/__/auth' ||
      pathname.startsWith('/__/auth/')
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

export function isBrowserOffline(
  nav: Pick<Navigator, 'onLine'> | null | undefined =
    typeof navigator !== 'undefined' ? navigator : null
): boolean {
  return Boolean(nav && nav.onLine === false);
}

export type OfflineProtectedAction =
  | 'exam_submit'
  | 'practice_check'
  | 'payment'
  | 'auth'
  | 'general';

export function buildOfflineActionMessage(
  action: OfflineProtectedAction = 'general',
  isAutoTimeout = false
): string {
  switch (action) {
    case 'exam_submit':
      return isAutoTimeout
        ? 'পরীক্ষার সময় শেষ হয়েছে, কিন্তু আপনি বর্তমানে অফলাইনে থাকায় উত্তর সার্ভারে জমা দেওয়া যায়নি। আপনার উত্তরগুলো ব্রাউজারে সংরক্ষিত আছে — ইন্টারনেট সংযোগ ফিরে এলে পুনরায় জমা দিন।'
        : 'অফলাইন অবস্থায় পরীক্ষা জমা দেওয়া সম্ভব নয়। আপনার নির্বাচিত উত্তরগুলো ব্রাউজারে নিরাপদে সংরক্ষিত আছে — ইন্টারনেট সংযোগ ফিরে এলে পুনরায় "জমা দিন" বাটনে ক্লিক করুন।';
    case 'practice_check':
      return 'আপনি বর্তমানে অফলাইনে আছেন। প্রশ্ন লোড ও উত্তর যাচাই করার জন্য সক্রিয় ইন্টারনেট সংযোগ প্রয়োজন।';
    case 'payment':
      return 'আপনি বর্তমানে অফলাইনে আছেন। পেমেন্ট রিকোয়েস্ট পাঠানোর জন্য সক্রিয় ইন্টারনেট সংযোগ প্রয়োজন।';
    case 'auth':
      return 'আপনি বর্তমানে অফলাইনে আছেন। সাইন ইন বা অ্যাকাউন্ট যাচাই করার জন্য সক্রিয় ইন্টারনেট সংযোগ প্রয়োজন।';
    default:
      return 'আপনি বর্তমানে অফলাইনে আছেন — ইন্টারনেট সংযোগ পরীক্ষা করে পুনরায় চেষ্টা করুন।';
  }
}

export function isSafeRefreshAllowedDuringExam(activeAttemptStatus?: string | null): boolean {
  return activeAttemptStatus !== 'in_progress';
}

const STATIC_CACHE_NAME_PATTERNS = [/sanad-prep-bd-static/i, /workbox/i, /precache/i];

export function isStaticAppShellCacheName(name: string): boolean {
  if (!name || typeof name !== 'string') return false;
  return STATIC_CACHE_NAME_PATTERNS.some(pattern => pattern.test(name));
}

/**
 * Safely deletes ONLY static app-shell / Workbox precache buckets during a PWA update.
 * Never touches Firebase Auth IndexedDB stores, localStorage, API data, or in-memory exam attempts.
 */
export async function clearStaleStaticCachesOnly(
  cacheStorage?: Pick<CacheStorage, 'keys' | 'delete'> | null
): Promise<string[]> {
  const targetStorage =
    cacheStorage !== undefined
      ? cacheStorage
      : typeof caches !== 'undefined'
        ? caches
        : null;
  if (!targetStorage) return [];

  try {
    const keys = await targetStorage.keys();
    const deleted: string[] = [];
    for (const key of keys) {
      if (isStaticAppShellCacheName(key)) {
        const ok = await targetStorage.delete(key);
        if (ok) {
          deleted.push(key);
        }
      }
    }
    return deleted;
  } catch {
    return [];
  }
}
