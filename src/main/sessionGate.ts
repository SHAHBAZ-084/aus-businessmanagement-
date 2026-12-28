/**
 * Main-process session gate. IPC handlers refuse until auth:login succeeds;
 * auth:lock clears the session. Admin/Portfolio mutation channels need the
 * admin password via auth:adminLogin while the session is already unlocked.
 */

let sessionUnlocked = false;
let adminElevated = false;
let sessionLockListener: (() => void) | null = null;

export function setSessionLockListener(listener: (() => void) | null): void {
  sessionLockListener = listener;
}

/** Channels allowed before sign-in (lock screen / theme). */
export const PUBLIC_IPC_CHANNELS = new Set<string>([
  'auth:login',
  'auth:changeDefaultPassword',
  'auth:logClientError',
  'auth:getUsername',
  'auth:lock',
  'settings:getAll',
  'app:reloadMain',
]);

/**
 * Mutations that live behind the Admin / Portfolio sign-in gate (spec).
 * Reads used from Contacts/Accounts/Tasks (lists, tax codes, chart accounts,
 * templates list, audit history on the contact card) only need sessionUnlocked.
 */
export const ADMIN_ELEVATED_CHANNELS = new Set<string>([
  'auth:changeAdminPassword',
  'auth:changeUsername',
  'businesses:save',
  'businesses:delete',
  'businesses:setLogo',
  'businesses:removeLogo',
  'lists:adminList',
  'lists:save',
  'lists:remove',
  'lists:hide',
  'lists:restore',
  'tax:saveCode',
  'tax:saveScale',
  'tax:deleteScale',
  'holidays:add',
  'holidays:remove',
  'payroll:saveSettings',
  'payrollLists:save',
  'payrollLists:remove',
  'payrollLists:hide',
  'payrollLists:restore',
  'backup:status',
  'backup:runNow',
  'backup:saveSettings',
  'backup:history',
  'backup:restore',
  'backup:pickFolder',
  'backup:pickZip',
  'backup:openDriveLink',
  'backup:saveDriveCredentials',
  'backup:connectDrive',
  'backup:disconnectDrive',
  'backup:openDriveFolder',
  'templates:upload',
  'templates:remove',
  'templates:setNextInvoiceNo',
  'portfolio:saveFee',
  'portfolio:removeFee',
  'portfolio:saveAccount',
  'portfolio:removeAccounts',
  'contacts:deletePermanent',
  'audit:exportCsv',
  'payroll:deletePayslip',
  'payroll:replacePayslip',
]);

export function isSessionUnlocked(): boolean {
  return sessionUnlocked;
}

export function isAdminElevated(): boolean {
  return adminElevated;
}

export function markSessionUnlocked(): void {
  sessionUnlocked = true;
  adminElevated = false;
}

export function markAdminElevated(): void {
  if (!sessionUnlocked) return;
  adminElevated = true;
}

export function lockSession(): void {
  sessionUnlocked = false;
  adminElevated = false;
  sessionLockListener?.();
}

export function clearAdminElevation(): void {
  adminElevated = false;
}

export function resetSessionGateForTests(): void {
  sessionUnlocked = false;
  adminElevated = false;
  sessionLockListener = null;
}

export function assertChannelAllowed(channel: string): void {
  if (PUBLIC_IPC_CHANNELS.has(channel)) return;
  if (!sessionUnlocked) {
    throw new Error('Sign in required');
  }
  if (ADMIN_ELEVATED_CHANNELS.has(channel) && !adminElevated) {
    throw new Error('Admin sign in required');
  }
}
