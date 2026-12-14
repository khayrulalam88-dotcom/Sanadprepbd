import type { AppScreen } from '../types/index.ts';

export interface SanadHistoryState {
  __sanadNav: true;
  index: number;
  screen: AppScreen;
  modalKey: string | null;
}

export interface BrowserHistoryAdapter {
  getState: () => unknown;
  pushState: (data: unknown, unused: string, url?: string | null) => void;
  replaceState: (data: unknown, unused: string, url?: string | null) => void;
  back: () => void;
}

export function resolveScreenFromPath(pathname: string): AppScreen {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/admin-login') return 'admin_login';
  if (normalized === '/admin') return 'admin';
  if (normalized === '/mcq') return 'mcq_dashboard';
  if (normalized === '/written') return 'written_dashboard';
  if (normalized === '/favourites') return 'favourites';
  if (normalized === '/materials' || normalized === '/study-materials') return 'study_materials';
  if (normalized === '/drafting') return 'drafting';
  if (normalized === '/problem-solution') return 'problem_solution';
  if (normalized === '/profile') return 'profile';
  if (normalized === '/leaderboard') return 'leaderboard';
  if (normalized === '/subscription') return 'subscription';
  if (normalized === '/notices') return 'notices';
  if (normalized === '/settings') return 'settings';
  if (normalized === '/syllabus-progress') return 'syllabus_progress';
  return 'landing';
}

export function resolvePathForScreen(screen: AppScreen, currentPathname = '/'): string {
  if (screen === 'admin_login') return '/admin-login';
  if (screen === 'admin') return '/admin';
  if (screen === 'mcq_dashboard') return '/mcq';
  if (screen === 'written_dashboard') return '/written';
  if (screen === 'favourites') return '/favourites';
  if (screen === 'study_materials') return '/materials';
  if (screen === 'drafting') return '/drafting';
  if (screen === 'problem_solution') return '/problem-solution';
  if (screen === 'profile') return '/profile';
  if (screen === 'leaderboard') return '/leaderboard';
  if (screen === 'subscription') return '/subscription';
  if (screen === 'notices') return '/notices';
  if (screen === 'settings') return '/settings';
  if (screen === 'syllabus_progress') return '/syllabus-progress';
  const normalized = currentPathname.replace(/\/+$/, '') || '/';
  if (
    normalized === '/admin-login' ||
    normalized === '/admin' ||
    normalized === '/mcq' ||
    normalized === '/written' ||
    normalized === '/favourites' ||
    normalized === '/materials' ||
    normalized === '/study-materials' ||
    normalized === '/drafting' ||
    normalized === '/problem-solution' ||
    normalized === '/profile' ||
    normalized === '/leaderboard' ||
    normalized === '/subscription' ||
    normalized === '/notices' ||
    normalized === '/settings' ||
    normalized === '/syllabus-progress'
  ) {
    return '/';
  }
  return normalized || '/';
}

export function isSanadHistoryState(value: unknown): value is SanadHistoryState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<SanadHistoryState>;
  return (
    candidate.__sanadNav === true &&
    typeof candidate.index === 'number' &&
    typeof candidate.screen === 'string'
  );
}

export function createSanadHistoryState(
  index: number,
  screen: AppScreen,
  modalKey: string | null = null
): SanadHistoryState {
  return {
    __sanadNav: true,
    index,
    screen,
    modalKey
  };
}

export class NavigationHistoryController {
  private currentIndex = 0;
  private currentScreen: AppScreen;
  private modalStack: Array<{ id: string; close: () => void }> = [];
  private ignoreNextPopCount = 0;
  private pendingNavigateScreen: { screen: AppScreen; replace: boolean } | null = null;
  private readonly getCurrentPathname: () => string;
  private readonly history: BrowserHistoryAdapter;
  private readonly onApplyScreen: (screen: AppScreen) => void;

  constructor(params: {
    initialScreen: AppScreen;
    getCurrentPathname: () => string;
    history: BrowserHistoryAdapter;
    onApplyScreen: (screen: AppScreen) => void;
  }) {
    this.currentScreen = params.initialScreen;
    this.getCurrentPathname = params.getCurrentPathname;
    this.history = params.history;
    this.onApplyScreen = params.onApplyScreen;
  }

  init(): void {
    const existing = this.history.getState();
    if (isSanadHistoryState(existing)) {
      this.currentIndex = existing.index;
      this.currentScreen = existing.screen;
      this.history.replaceState(
        createSanadHistoryState(this.currentIndex, this.currentScreen, null),
        '',
        resolvePathForScreen(this.currentScreen, this.getCurrentPathname())
      );
      return;
    }

    this.currentIndex = 0;
    this.history.replaceState(
      createSanadHistoryState(0, this.currentScreen, null),
      '',
      resolvePathForScreen(this.currentScreen, this.getCurrentPathname())
    );
  }

  getCurrentScreen(): AppScreen {
    return this.currentScreen;
  }

  getCurrentIndex(): number {
    return this.currentIndex;
  }

  getOpenModalIds(): string[] {
    return this.modalStack.map(item => item.id);
  }

  navigateToScreen(nextScreen: AppScreen, options?: { replace?: boolean }): void {
    const replace = Boolean(options?.replace);
    this.currentScreen = nextScreen;

    if (this.ignoreNextPopCount > 0) {
      this.pendingNavigateScreen = { screen: nextScreen, replace };
      return;
    }

    const currentState = this.history.getState();
    const targetPath = resolvePathForScreen(nextScreen, this.getCurrentPathname());

    if (replace || (isSanadHistoryState(currentState) && currentState.modalKey !== null)) {
      if (isSanadHistoryState(currentState) && currentState.modalKey !== null) {
        const activeModalId = currentState.modalKey;
        this.modalStack = this.modalStack.filter(item => item.id !== activeModalId);
      }
      this.history.replaceState(
        createSanadHistoryState(this.currentIndex, nextScreen, null),
        '',
        targetPath
      );
      return;
    }

    if (
      isSanadHistoryState(currentState) &&
      currentState.screen === nextScreen &&
      currentState.modalKey === null
    ) {
      return;
    }

    this.currentIndex += 1;
    this.history.pushState(
      createSanadHistoryState(this.currentIndex, nextScreen, null),
      '',
      targetPath
    );
  }

  openModal(id: string, closeFn: () => void): void {
    const existingIdx = this.modalStack.findIndex(item => item.id === id);
    if (existingIdx >= 0) {
      this.modalStack[existingIdx] = { id, close: closeFn };
    } else {
      this.modalStack.push({ id, close: closeFn });
    }

    const currentState = this.history.getState();
    if (isSanadHistoryState(currentState) && currentState.modalKey === id) {
      return;
    }

    this.currentIndex += 1;
    this.history.pushState(
      createSanadHistoryState(this.currentIndex, this.currentScreen, id),
      '',
      resolvePathForScreen(this.currentScreen, this.getCurrentPathname())
    );
  }

  closeModalFromUI(id: string): void {
    this.modalStack = this.modalStack.filter(item => item.id !== id);
    const currentState = this.history.getState();
    if (isSanadHistoryState(currentState) && currentState.modalKey === id) {
      this.ignoreNextPopCount += 1;
      this.history.back();
    }
  }

  handlePopState(eventState: unknown, pathname: string): void {
    if (this.ignoreNextPopCount > 0) {
      this.ignoreNextPopCount -= 1;
      if (isSanadHistoryState(eventState)) {
        this.currentIndex = eventState.index;
      }
      if (this.ignoreNextPopCount === 0 && this.pendingNavigateScreen) {
        const pending = this.pendingNavigateScreen;
        this.pendingNavigateScreen = null;
        this.navigateToScreen(pending.screen, { replace: pending.replace });
      }
      return;
    }

    const targetState = isSanadHistoryState(eventState) ? eventState : null;
    const targetModalKey = targetState ? targetState.modalKey : null;
    const targetScreen = targetState ? targetState.screen : resolveScreenFromPath(pathname);
    if (targetState) {
      this.currentIndex = targetState.index;
    }

    if (this.modalStack.length > 0) {
      const topModal = this.modalStack[this.modalStack.length - 1];
      if (topModal.id !== targetModalKey) {
        this.modalStack.pop();
        topModal.close();
      }
    }

    if (targetScreen !== this.currentScreen) {
      this.currentScreen = targetScreen;
      this.onApplyScreen(targetScreen);
    }
  }
}
