import type { AdminNotice } from '../types/index.ts';

export function sortNoticesForDisplay(notices: AdminNotice[]): AdminNotice[] {
  return [...notices].sort((a, b) => {
    if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
      return a.isPinned ? -1 : 1;
    }
    const dateA = Date.parse(a.publishedAt || a.scheduledAt || a.createdAt || '') || 0;
    const dateB = Date.parse(b.publishedAt || b.scheduledAt || b.createdAt || '') || 0;
    return dateB - dateA;
  });
}

export function countUnreadNotices(notices: AdminNotice[]): number {
  return notices.reduce((count, n) => (n.isRead ? count : count + 1), 0);
}

export function applyMarkNoticeRead(
  notices: AdminNotice[],
  noticeId: string,
  readAtIso: string = new Date().toISOString()
): {
  notices: AdminNotice[];
  unreadCount: number;
  changed: boolean;
} {
  let changed = false;
  const next = notices.map(n => {
    if (n.id === noticeId && !n.isRead) {
      changed = true;
      return {
        ...n,
        isRead: true,
        readAt: readAtIso
      };
    }
    return n;
  });

  return {
    notices: next,
    unreadCount: countUnreadNotices(next),
    changed
  };
}
