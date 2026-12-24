import { create } from 'zustand';
import { Business, SettingsMap } from '../../shared/types';
import { BUSINESS_COLOURS, TOAST_DURATION_MS } from '../../shared/constants';

export type ModuleKey = 'dash' | 'con' | 'acc' | 'tsk' | 'job' | 'rep' | 'adm' | 'port';
export type AccountSub = 'tr' | 'inv' | 'bl' | 'pay';
export type AdminSub = 'bz' | 'cs' | 'bk' | 'tx' | 'pl' | 'wa' | 'sc' | 'ap' | 'au' | 'bu';
export type PortfolioSub = 'fe' | 'ca' | 'rt' | 'ti' | 'tb' | 'tp';
export type LockTitle =
  | 'Sign in'
  | 'Screen locked'
  | 'Admin sign in'
  | 'Portfolio Settings sign in';

interface AppState {
  businesses: Business[];
  activeBusinessId: number;
  settings: SettingsMap | null;
  module: ModuleKey;
  accSub: AccountSub;
  admSub: AdminSub;
  portSub: PortfolioSub;
  tabs: Record<string, string>;
  taskView: 'list' | 'cal';
  taskDueFilter: 'overdue' | 'today' | 'week' | null;
  openInspectionNo: number | null;
  openJobNo: number | null;
  contactView: { kind: 'list' | 'card' | 'edit' | 'folio'; id?: number; initialTab?: string };
  accView: { kind: 'list' | 'addInvoice' | 'addBill'; editInvoiceNumber?: string; replaceBillNo?: number; copyBillNo?: number };
  reportView: { kind: 'list' | 'standard' | 'custom' | 'builder'; key?: string; customDef?: Record<string, unknown> };
  locked: boolean;
  lockTitle: LockTitle;
  lockCancelable: boolean;
  pendingGate: 'adm' | 'port' | null;
  adminUnlocked: boolean;
  showBusinessPicker: boolean;
  toastText: string | null;
  refreshTick: number;
  pageReset: number;

  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  bumpRefresh: () => void;
  setBusiness: (id: number) => Promise<void>;
  navigate: (m: ModuleKey) => void;
  setAccSub: (s: AccountSub) => void;
  setAdmSub: (s: AdminSub) => void;
  setPortSub: (s: PortfolioSub) => void;
  setTab: (key: string, val: string) => void;
  setTaskView: (v: 'list' | 'cal') => void;
  setTaskDueFilter: (v: AppState['taskDueFilter']) => void;
  setOpenInspectionNo: (n: number | null) => void;
  setOpenJobNo: (n: number | null) => void;
  setContactView: (v: AppState['contactView']) => void;
  setAccView: (v: AppState['accView']) => void;
  setReportView: (v: AppState['reportView']) => void;
  lockScreen: () => void;
  showSessionLocked: () => void;
  openGate: (target: 'adm' | 'port') => void;
  cancelGate: () => void;
  unlockSuccess: () => Promise<void>;
  pickBusinessAfterLogin: (id: number) => Promise<void>;
  showToast: (text: string) => void;
  applyTheme: (theme: string) => void;
}

let toastTimer: number | null = null;

function applyBusinessCss(businesses: Business[], activeId: number) {
  const biz = businesses.find((b) => b.id === activeId) || businesses[0];
  if (!biz) return;
  const cols = BUSINESS_COLOURS[biz.color_name] || BUSINESS_COLOURS.Blue;
  document.documentElement.style.setProperty('--g1', cols[0]);
  document.documentElement.style.setProperty('--g2', cols[1]);
}

export const useAppStore = create<AppState>((set, get) => ({
  businesses: [],
  activeBusinessId: 1,
  settings: null,
  module: 'dash',
  accSub: 'tr',
  admSub: 'bz',
  portSub: 'fe',
  tabs: {},
  taskView: 'list',
  taskDueFilter: null,
  openInspectionNo: null,
  openJobNo: null,
  contactView: { kind: 'list' },
  accView: { kind: 'list' },
  reportView: { kind: 'list' },
  locked: true,
  lockTitle: 'Sign in',
  lockCancelable: false,
  pendingGate: null,
  adminUnlocked: false,
  showBusinessPicker: false,
  toastText: null,
  refreshTick: 0,
  pageReset: 0,

  applyTheme: (theme: string) => {
    const de = document.documentElement;
    if (theme === 'auto') de.removeAttribute('data-theme');
    else de.setAttribute('data-theme', theme);
  },

  bootstrap: async () => {
    const settings = await window.api.settings.getAll();
    get().applyTheme(settings.theme || 'auto');
    let businesses: Business[] = [];
    try {
      businesses = await window.api.businesses.list();
    } catch {
      // Not signed in yet — lock screen only needs theme from settings
      set({ settings });
      return;
    }
    const lastId = Number(settings.last_business_id || businesses[0]?.id || 1);
    const activeId = businesses.some((b) => b.id === lastId)
      ? lastId
      : businesses[0]?.id || 1;
    applyBusinessCss(businesses, activeId);
    set({ businesses, settings, activeBusinessId: activeId });
  },

  refresh: async () => {
    const [businesses, settings] = await Promise.all([
      window.api.businesses.list(),
      window.api.settings.getAll(),
    ]);
    const curId = get().activeBusinessId;
    const activeId = businesses.some((b) => b.id === curId)
      ? curId
      : businesses[0]?.id || 1;
    get().applyTheme(settings.theme || 'auto');
    applyBusinessCss(businesses, activeId);
    set((s) => ({ businesses, settings, activeBusinessId: activeId, refreshTick: s.refreshTick + 1 }));
  },

  bumpRefresh: () => set((s) => ({ refreshTick: s.refreshTick + 1 })),

  setBusiness: async (id: number) => {
    await window.api.settings.save({ last_business_id: id });
    applyBusinessCss(get().businesses, id);
    set({
      activeBusinessId: id,
      contactView: { kind: 'list' },
      accView: { kind: 'list' },
      reportView: { kind: 'list' },
    });
    get().bumpRefresh();
  },

  navigate: (m: ModuleKey) => {
    const s = get();
    if ((m === 'adm' || m === 'port') && !s.adminUnlocked) {
      s.openGate(m);
      return;
    }
    const nextAdminUnlocked = m === 'adm' || m === 'port' ? s.adminUnlocked : false;
    if (!nextAdminUnlocked && s.adminUnlocked) {
      void window.api?.auth?.clearAdmin?.();
    }
    set({
      module: m,
      adminUnlocked: nextAdminUnlocked,
      contactView: { kind: 'list' },
      accView: { kind: 'list' },
      reportView: { kind: 'list' },
      pageReset: s.pageReset + 1,
    });
  },

  setAccSub: (accSub) =>
    set((s) => ({
      module: 'acc',
      accSub,
      adminUnlocked: false,
      accView: { kind: 'list' },
      pageReset: s.pageReset + 1,
    })),

  setAdmSub: (admSub) => set({ admSub }),
  setPortSub: (portSub) => set({ portSub }),

  setTab: (key, val) => set((s) => ({ tabs: { ...s.tabs, [key]: val } })),
  setTaskView: (taskView) => set({ taskView }),
  setTaskDueFilter: (taskDueFilter) => set({ taskDueFilter }),
  setOpenInspectionNo: (openInspectionNo) => set({ openInspectionNo }),
  setOpenJobNo: (openJobNo) => set({ openJobNo }),
  setContactView: (contactView) => set({ contactView }),
  setAccView: (accView) => set({ accView }),
  setReportView: (reportView) => set({ reportView }),

  lockScreen: () => {
    void window.api?.auth?.lock?.();
    get().showSessionLocked();
  },

  showSessionLocked: () => {
    set({
      locked: true,
      lockTitle: 'Screen locked',
      lockCancelable: false,
      pendingGate: null,
      adminUnlocked: false,
    });
  },

  openGate: (target) => {
    set({
      locked: true,
      lockTitle: target === 'port' ? 'Portfolio Settings sign in' : 'Admin sign in',
      lockCancelable: true,
      pendingGate: target,
    });
  },

  cancelGate: () => {
    set({
      locked: false,
      pendingGate: null,
    });
  },

  unlockSuccess: async () => {
    const s = get();
    await s.bootstrap();
    const freshSettings = get().settings;
    if (s.pendingGate === 'adm' || s.pendingGate === 'port') {
      set({
        locked: false,
        adminUnlocked: true,
        module: s.pendingGate,
        pendingGate: null,
        contactView: { kind: 'list' },
        accView: { kind: 'list' },
        reportView: { kind: 'list' },
      });
      return;
    }

    const isInitialSignIn = s.lockTitle === 'Sign in';
    if (
      isInitialSignIn &&
      freshSettings?.start_with === 'Ask me' &&
      get().businesses.length > 1
    ) {
      set({ locked: false, showBusinessPicker: true });
    } else {
      set({ locked: false, showBusinessPicker: false });
    }
  },

  pickBusinessAfterLogin: async (id: number) => {
    await get().setBusiness(id);
    set({ showBusinessPicker: false, module: 'dash' });
  },

  showToast: (text: string) => {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toastText: text });
    toastTimer = window.setTimeout(() => {
      set({ toastText: null });
    }, TOAST_DURATION_MS);
  },
}));
