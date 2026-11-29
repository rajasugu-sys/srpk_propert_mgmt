import type {
  AccessType,
  AuthSession,
  AutoLockTimerMode,
} from '../types/estate';
import { formatErrorMessage } from '../utils/errorFormat';

export const AUTH_SESSION_STORAGE_KEY = 'srpk_auth_session_v1';
export const LAST_ACTIVITY_TS_KEY = 'srpk_last_activity_ts_v1';
export const HIDDEN_AT_TS_KEY = 'srpk_hidden_at_ts_v1';
export const AUTO_LOCK_TIMER_KEY = 'srpk_auto_lock_timer_v1';

export const BACKGROUND_RELAUNCH_LOCK_MS = 2 * 60 * 1000; // 2 minutes

export interface AutoLockOptionMeta {
  value: AutoLockTimerMode;
  label: string;
  description: string;
  inactivityMs: number;
  backgroundMs: number;
}

export const AUTO_LOCK_OPTIONS: AutoLockOptionMeta[] = [
  {
    value: 'immediate',
    label: 'Immediate (whenever app goes to background)',
    description: 'Locks instantly when switching apps or closing',
    inactivityMs: 15 * 60 * 1000,
    backgroundMs: 0,
  },
  {
    value: '5m',
    label: '5 minutes',
    description: 'Locks after 5 min idle or >2 min in background',
    inactivityMs: 5 * 60 * 1000,
    backgroundMs: BACKGROUND_RELAUNCH_LOCK_MS,
  },
  {
    value: '15m',
    label: '15 minutes (Default)',
    description: 'Locks after 15 min idle or >2 min in background',
    inactivityMs: 15 * 60 * 1000,
    backgroundMs: BACKGROUND_RELAUNCH_LOCK_MS,
  },
  {
    value: '30m',
    label: '30 minutes',
    description: 'Locks after 30 min idle or >2 min in background',
    inactivityMs: 30 * 60 * 1000,
    backgroundMs: BACKGROUND_RELAUNCH_LOCK_MS,
  },
];

export function isValidAutoLockMode(val: unknown): val is AutoLockTimerMode {
  return val === 'immediate' || val === '5m' || val === '15m' || val === '30m';
}

export function getAutoLockOptionMeta(mode: AutoLockTimerMode): AutoLockOptionMeta {
  return (
    AUTO_LOCK_OPTIONS.find((opt) => opt.value === mode) || AUTO_LOCK_OPTIONS[2]
  );
}

export function loadAutoLockTimerMode(): AutoLockTimerMode {
  if (typeof window === 'undefined') return '15m';
  try {
    const raw = localStorage.getItem(AUTO_LOCK_TIMER_KEY);
    if (isValidAutoLockMode(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return '15m';
}

export function saveAutoLockTimerMode(mode: AutoLockTimerMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AUTO_LOCK_TIMER_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function recordLastActivityTimestamp(ts: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LAST_ACTIVITY_TS_KEY, String(ts));
  } catch {
    // ignore storage errors
  }
}

export function getLastActivityTimestamp(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_ACTIVITY_TS_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function clearLastActivityTimestamp(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LAST_ACTIVITY_TS_KEY);
  } catch {
    // ignore storage errors
  }
}

export function recordHiddenAtTimestamp(ts: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(HIDDEN_AT_TS_KEY, String(ts));
  } catch {
    // ignore storage errors
  }
}

export function getHiddenAtTimestamp(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(HIDDEN_AT_TS_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function clearHiddenAtTimestamp(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(HIDDEN_AT_TS_KEY);
  } catch {
    // ignore storage errors
  }
}

export function evaluateSessionLockStatus(
  mode: AutoLockTimerMode,
  now: number = Date.now()
): { locked: boolean; reason?: string } {
  const meta = getAutoLockOptionMeta(mode);

  const hiddenAt = getHiddenAtTimestamp();
  if (hiddenAt !== null) {
    const elapsedBg = now - hiddenAt;
    if (mode === 'immediate' || elapsedBg > meta.backgroundMs) {
      return {
        locked: true,
        reason:
          mode === 'immediate'
            ? 'App locked when moved to background.'
            : 'Session locked for security after leaving the app.',
      };
    }
  }

  const lastActivity = getLastActivityTimestamp();
  if (lastActivity !== null && now - lastActivity > meta.inactivityMs) {
    return {
      locked: true,
      reason: 'Session locked due to inactivity.',
    };
  }

  return { locked: false };
}

export function loadPersistedAuthSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    // Ensure no permanent localStorage logged-in flag ever remains
    localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);

    const raw = sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return null;

    const lockCheck = evaluateSessionLockStatus(loadAutoLockTimerMode());
    if (lockCheck.locked) {
      sessionStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      clearHiddenAtTimestamp();
      clearLastActivityTimestamp();
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      (parsed.accessType === 'admin' || parsed.accessType === 'viewer') &&
      typeof parsed.userId === 'string' &&
      parsed.userId.trim() &&
      typeof parsed.authToken === 'string' &&
      parsed.authToken.trim()
    ) {
      clearHiddenAtTimestamp();
      recordLastActivityTimestamp();
      return {
        userId: parsed.userId,
        fullName: parsed.fullName || parsed.userId,
        email: parsed.email || '',
        mobileNumber: parsed.mobileNumber || '',
        accessType: parsed.accessType,
        accessStatus: parsed.accessStatus === 'revoked' ? 'revoked' : 'active',
        authToken: parsed.authToken,
        role: parsed.accessType === 'admin' ? 'Admin' : 'Viewer',
        username: parsed.userId,
        loginMethod: parsed.loginMethod === 'biometric' ? 'biometric' : 'password',
        authenticatedAt: parsed.authenticatedAt || new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePersistedAuthSession(session: AuthSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
    if (!session) {
      sessionStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      clearLastActivityTimestamp();
      clearHiddenAtTimestamp();
    } else {
      sessionStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
      clearHiddenAtTimestamp();
      recordLastActivityTimestamp();
    }
  } catch {
    // ignore storage errors
  }
}

export function getAuthFetchHeaders(
  authToken?: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  return headers;
}

export type AuthRequestFailure = {
  ok: false;
  error: string;
  needsSessionRefresh?: boolean;
};

export async function clearServiceWorkerCachesAndReconnect(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore cleanup failures
  }
  const url = new URL(window.location.href);
  url.searchParams.set('reconnect', String(Date.now()));
  window.location.replace(url.toString());
}

export async function probePreviewSessionHealth(): Promise<
  'ok' | 'auth_redirect' | 'unreachable'
> {
  try {
    const res = await fetch('/healthz', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'manual',
    });
    if (res.type === 'opaqueredirect' || res.status === 0) {
      return 'auth_redirect';
    }
    if (res.status === 401 || res.status === 403) {
      return 'auth_redirect';
    }
    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return 'auth_redirect';
      }
      return 'ok';
    }
    return 'unreachable';
  } catch {
    return 'unreachable';
  }
}

async function postAuthJson<TResponse extends { ok?: boolean; error?: unknown }>(
  url: string,
  payload: Record<string, unknown>,
  fallbackError: string,
  extraHeaders: Record<string, string> = {}
): Promise<{ ok: true; data: TResponse; status: number } | AuthRequestFailure> {
  const executeFetch = async () =>
    fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(payload),
    });

  let res: Response;
  try {
    res = await executeFetch();
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        ok: false,
        error: 'You appear to be offline. Please check your Wi-Fi or mobile data and try again.',
      };
    }

    const health = await probePreviewSessionHealth();
    if (health === 'auth_redirect') {
      return {
        ok: false,
        needsSessionRefresh: true,
        error:
          'Your browser session for this app link expired. Tap "Refresh App Session" below to reconnect.',
      };
    }

    if (health === 'ok') {
      try {
        res = await executeFetch();
      } catch {
        return {
          ok: false,
          needsSessionRefresh: true,
          error:
            'Connection to authentication server was interrupted. Tap "Refresh App Session" or try again.',
        };
      }
    } else {
      return {
        ok: false,
        needsSessionRefresh: true,
        error:
          'Could not reach authentication server. Your app link session may have expired — tap "Refresh App Session" below.',
      };
    }
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return { ok: false, error: fallbackError };
  }

  let parsed: TResponse | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as TResponse;
    } catch {
      parsed = null;
    }
  }

  if (!parsed) {
    if (
      res.redirected ||
      contentType.includes('text/html') ||
      res.status === 401 ||
      res.status === 403
    ) {
      return {
        ok: false,
        needsSessionRefresh: true,
        error:
          'Your browser session for this app link expired. Tap "Refresh App Session" below to reconnect.',
      };
    }
    return {
      ok: false,
      needsSessionRefresh: true,
      error: `Authentication server returned an unexpected response (HTTP ${res.status}). Tap "Refresh App Session" below.`,
    };
  }

  if (!res.ok || !parsed.ok) {
    return {
      ok: false,
      error: formatErrorMessage(
        parsed.error !== undefined ? parsed.error : parsed,
        fallbackError
      ),
    };
  }

  return { ok: true, data: parsed, status: res.status };
}

export async function loginWithCredentials(
  identifier: string,
  password: string
): Promise<{ ok: true; session: AuthSession } | AuthRequestFailure> {
  const result = await postAuthJson<{
    ok?: boolean;
    session?: AuthSession;
    error?: string;
  }>('/api/auth/login', { identifier, password }, 'Sign-in failed.');

  if (!result.ok) return result;
  if (!result.data.session) {
    return { ok: false, error: 'Sign-in failed.' };
  }
  return { ok: true, session: result.data.session };
}

export async function signUpAccount(payload: {
  userId: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  accessType: AccessType;
  password: string;
  masterAdminPin?: string;
}): Promise<{ ok: true; session: AuthSession } | AuthRequestFailure> {
  const result = await postAuthJson<{
    ok?: boolean;
    session?: AuthSession;
    error?: string;
  }>('/api/auth/signup', payload, 'Sign-up failed.');

  if (!result.ok) return result;
  if (!result.data.session) {
    return { ok: false, error: 'Sign-up failed.' };
  }
  return { ok: true, session: result.data.session };
}

export async function resetPasswordWithIdentifier(payload: {
  identifier: string;
  newPassword: string;
}): Promise<{ ok: true; message: string } | AuthRequestFailure> {
  const result = await postAuthJson<{
    ok?: boolean;
    message?: string;
    error?: string;
  }>('/api/auth/reset-password', payload, 'Password reset failed.');

  if (!result.ok) return result;
  return {
    ok: true,
    message: formatErrorMessage(
      result.data.message,
      'Password updated. You can sign in now.'
    ),
  };
}

export async function changeAccountPassword(
  authToken: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true; message: string } | AuthRequestFailure> {
  const result = await postAuthJson<{
    ok?: boolean;
    message?: string;
    error?: string;
  }>(
    '/api/auth/change-password',
    { currentPassword, newPassword },
    'Failed changing password.',
    getAuthFetchHeaders(authToken)
  );

  if (!result.ok) return result;
  return {
    ok: true,
    message: formatErrorMessage(
      result.data.message,
      'Password changed successfully.'
    ),
  };
}

export async function resolveBiometricLogin(
  identifier: string
): Promise<{ ok: true; session: AuthSession } | AuthRequestFailure> {
  const result = await postAuthJson<{
    ok?: boolean;
    session?: AuthSession;
    error?: string;
  }>('/api/auth/biometric-resolve', { identifier }, 'Biometric sign-in failed.');

  if (!result.ok) return result;
  if (!result.data.session) {
    return { ok: false, error: 'Biometric sign-in failed.' };
  }
  return { ok: true, session: result.data.session };
}


export async function fetchMasterAdminPin(
  authToken: string
): Promise<{ ok: true; masterAdminPin: string } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/master-pin', {
      headers: getAuthFetchHeaders(authToken),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      masterAdminPin?: string;
      error?: unknown;
    };
    if (!res.ok || !data.ok || !data.masterAdminPin) {
      return {
        ok: false,
        error: formatErrorMessage(
          data.error !== undefined ? data.error : data,
          'Unable to load Master Admin PIN.'
        ),
      };
    }
    return { ok: true, masterAdminPin: String(data.masterAdminPin) };
  } catch (err) {
    return { ok: false, error: formatErrorMessage(err, 'Unable to reach server.') };
  }
}

export async function updateMasterAdminPin(
  authToken: string,
  payload: { mode: 'generate' | 'custom'; customPin?: string }
): Promise<{ ok: true; masterAdminPin: string } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/master-pin', {
      method: 'POST',
      headers: getAuthFetchHeaders(authToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      masterAdminPin?: string;
      error?: unknown;
    };
    if (!res.ok || !data.ok || !data.masterAdminPin) {
      return {
        ok: false,
        error: formatErrorMessage(
          data.error !== undefined ? data.error : data,
          'Unable to update Master Admin PIN.'
        ),
      };
    }
    return { ok: true, masterAdminPin: String(data.masterAdminPin) };
  } catch (err) {
    return { ok: false, error: formatErrorMessage(err, 'Unable to reach server.') };
  }
}
