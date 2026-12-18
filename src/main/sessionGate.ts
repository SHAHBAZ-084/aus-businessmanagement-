/**
 * Main-process session gate. IPC handlers refuse until auth:login succeeds;
 * auth:lock clears the session. Admin/Portfolio mutation channels need a
 * second login while the session is already unlocked (elevateAdmin).
 */

let sessionUnlocked = false;
let adminElevated = false;

/** Channels allowed before sign-in (lock screen / theme). */
export const PUBLIC_IPC_CHANNELS = new Set<string>([
  'auth:login',
  'auth:getUsername',
  'auth:lock',
  'settings:getAll',
]);

/**
 * Mutations that live behind the Admin / Portfolio sign-in gate (spec).
 * Reads used from Contacts/Accounts/Tasks (lists, tax codes, chart accounts,
 * templates list, audit history on the contact card) only need sessionUnlocked.
 */
export const ADMIN_ELEVATED_CHANNELS = new Set<string>([
  'auth:changeCredentials',
  'businesses:save',
  'businesses:delete',
  'businesses:setLogo',
  'businesses:removeLogo',
  'lists:save',
  'lists:toggleActive',
  'lists:delete',
  'tax:saveCode',
  'tax:saveScale',
  'tax:deleteScale',
  'holidays:add',
  'holidays:remove',
  'backup:status',
  'backup:runNow',
  'backup:saveSettings',
  'backup:history',
  'backup:restore',
  'backup:pickFolder',
  'backup:pickZip',
  'backup:openDriveLink',
  'templates:upload',
  'templates:remove',
  'templates:setNextInvoiceNo',
  'portfolio:saveFee',
  'portfolio:applyAllFees',
  'portfolio:saveAccount',
  'portfolio:removeAccounts',
  'audit:exportCsv',
]);

export function isSessionUnlocked(): boolean {
  return sessionUnlocked;
}

export function isAdminElevated(): boolean {
  return adminElevated;
}

export function markSessionUnlocked(): void {
  if (sessionUnlocked) {
    adminElevated = true;
  } else {
    sessionUnlocked = true;
    adminElevated = false;
  }
}

export function lockSession(): void {
  sessionUnlocked = false;
  adminElevated = false;
}

export function clearAdminElevation(): void {
  adminElevated = false;
}

export function resetSessionGateForTests(): void {
  sessionUnlocked = false;
  adminElevated = false;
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
