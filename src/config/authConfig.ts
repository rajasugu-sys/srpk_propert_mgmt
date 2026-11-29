import type { User as SupabaseUser } from '@supabase/supabase-js';
import { isSupabaseConfigured, requireSupabaseClient } from '../lib/supabase';
import type { AccessType, AuthSession, AutoLockTimerMode } from '../types/estate';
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
  return AUTO_LOCK_OPTIONS.find((opt) => opt.value === mode) || AUTO_LOCK_OPTIONS[2];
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
      parsed.userId.trim()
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
        username: parsed.username || parsed.userId,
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

export function mapSupabaseUserToSession(
  user: SupabaseUser,
  accessToken?: string,
  loginMethod: 'password' | 'biometric' = 'password'
): AuthSession {
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const rawRole = String(meta.access_type || user.app_metadata?.access_type || 'admin')
    .trim()
    .toLowerCase();
  const accessType: AccessType = rawRole === 'viewer' ? 'viewer' : 'admin';
  const email = (user.email || '').trim().toLowerCase();
  const fullName =
    String(meta.full_name || '').trim() ||
    (email ? email.split('@')[0] : 'Owner');
  const mobileNumber = String(meta.mobile_number || '').trim();

  return {
    userId: user.id,
    fullName,
    email,
    mobileNumber,
    accessType,
    accessStatus: 'active',
    authToken: accessToken,
    role: accessType === 'admin' ? 'Admin' : 'Viewer',
    username: email || user.id,
    loginMethod,
    authenticatedAt: new Date().toISOString(),
  };
}

export async function verifyMasterAdminPinInSupabase(
  pinInput: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cleanPin = pinInput.trim().toUpperCase();
  if (!cleanPin) {
    return { ok: false, error: 'Enter the Master Admin PIN from Supabase settings.' };
  }

  try {
    const client = requireSupabaseClient();

    const rpcRes = await client.rpc('verify_master_admin_pin', {
      pin_input: cleanPin,
    });

    if (!rpcRes.error) {
      if (rpcRes.data === true) {
        return { ok: true };
      }
      return {
        ok: false,
        error: 'Invalid Master Admin PIN. Check settings (key = master_admin_pin).',
      };
    }

    // Fallback if verify_master_admin_pin RPC was not created yet
    const { data, error } = await client
      .from('settings')
      .select('value')
      .eq('key', 'master_admin_pin')
      .maybeSingle();

    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(
          error,
          'Could not verify Admin PIN against Supabase settings table.'
        ),
      };
    }

    const expectedPin = String(data?.value || '').trim().toUpperCase();
    if (!expectedPin) {
      return {
        ok: false,
        error:
          'No master_admin_pin row found in Supabase settings table. Run supabase/schema.sql first.',
      };
    }

    if (cleanPin !== expectedPin) {
      return {
        ok: false,
        error: 'Invalid Master Admin PIN. Check settings (key = master_admin_pin).',
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Failed verifying Master Admin PIN.'),
    };
  }
}

export async function loginWithCredentials(
  emailInput: string,
  passwordInput: string
): Promise<
  | { ok: true; session: AuthSession }
  | { ok: false; error: string }
> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment variables.',
    };
  }

  const email = emailInput.trim().toLowerCase();
  const password = passwordInput;
  if (!email || !email.includes('@')) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (!password) {
    return { ok: false, error: 'Enter your password.' };
  }

  try {
    const client = requireSupabaseClient();
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(error, 'Invalid email or password.'),
      };
    }

    if (!data.user) {
      return { ok: false, error: 'Authentication returned no user profile.' };
    }

    const session = mapSupabaseUserToSession(
      data.user,
      data.session?.access_token,
      'password'
    );
    return { ok: true, session };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Unable to sign in with Supabase.'),
    };
  }
}

export async function signUpAccount(payload: {
  fullName: string;
  email: string;
  mobileNumber: string;
  accessType: AccessType;
  password: string;
  masterAdminPin?: string;
}): Promise<
  | { ok: true; session?: AuthSession; requiresEmailConfirmation?: boolean; message?: string }
  | { ok: false; error: string }
> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
    };
  }

  const fullName = payload.fullName.trim();
  const email = payload.email.trim().toLowerCase();
  const mobileNumber = payload.mobileNumber.trim();
  const password = payload.password;

  if (!fullName || !email || !email.includes('@')) {
    return { ok: false, error: 'Full Name and a valid Email Address are required.' };
  }
  if (password.length < 6) {
    return { ok: false, error: 'Password must be at least 6 characters for Supabase Auth.' };
  }

  if (payload.accessType === 'admin') {
    const pinCheck = await verifyMasterAdminPinInSupabase(payload.masterAdminPin || '');
    if (!pinCheck.ok) {
      return { ok: false, error: pinCheck.error };
    }
  }

  try {
    const client = requireSupabaseClient();
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo:
          typeof window !== 'undefined' ? window.location.origin : undefined,
        data: {
          full_name: fullName,
          mobile_number: mobileNumber,
          access_type: payload.accessType,
        },
      },
    });

    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(error, 'Account creation failed.'),
      };
    }

    if (data.user && data.session) {
      return {
        ok: true,
        session: mapSupabaseUserToSession(
          data.user,
          data.session.access_token,
          'password'
        ),
      };
    }

    return {
      ok: true,
      requiresEmailConfirmation: true,
      message:
        'Account created! Check your email inbox to confirm your email address, then sign in.',
    };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Could not complete registration.'),
    };
  }
}

export async function sendPasswordResetEmail(
  emailInput: string
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
    };
  }

  const email = emailInput.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { ok: false, error: 'Enter your registered email address.' };
  }

  try {
    const client = requireSupabaseClient();
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
    });
    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(error, 'Could not send password reset email.'),
      };
    }
    return {
      ok: true,
      message: `Password reset link sent to ${email}. Check your inbox and open the link to set a new password.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Password reset request failed.'),
    };
  }
}

export async function changeAccountPassword(
  newPassword: string,
  currentEmail?: string,
  currentPassword?: string
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (newPassword.trim().length < 6) {
    return {
      ok: false,
      error: 'New password must be at least 6 characters.',
    };
  }

  try {
    const client = requireSupabaseClient();
    if (currentEmail && currentPassword) {
      const verify = await client.auth.signInWithPassword({
        email: currentEmail,
        password: currentPassword,
      });
      if (verify.error) {
        return {
          ok: false,
          error: 'Current password is incorrect.',
        };
      }
    }

    const { error } = await client.auth.updateUser({
      password: newPassword.trim(),
    });
    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(error, 'Failed updating password.'),
      };
    }
    return {
      ok: true,
      message: 'Password updated successfully.',
    };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Could not update password.'),
    };
  }
}

export async function fetchMasterAdminPin(): Promise<
  { ok: true; masterAdminPin: string } | { ok: false; error: string }
> {
  try {
    const client = requireSupabaseClient();
    const { data, error } = await client
      .from('settings')
      .select('value')
      .eq('key', 'master_admin_pin')
      .maybeSingle();

    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(error, 'Could not read Master Admin PIN from settings.'),
      };
    }

    return {
      ok: true,
      masterAdminPin: String(data?.value || '').trim().toUpperCase(),
    };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Failed loading Master Admin PIN.'),
    };
  }
}

function generateRandomAdminPin(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 12; i += 1) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export async function updateMasterAdminPin(options: {
  mode: 'generate' | 'custom';
  customPin?: string;
}): Promise<{ ok: true; masterAdminPin: string } | { ok: false; error: string }> {
  const nextPin =
    options.mode === 'generate'
      ? generateRandomAdminPin()
      : (options.customPin || '').trim().toUpperCase();

  if (!/^[A-Z0-9]{6,16}$/.test(nextPin)) {
    return {
      ok: false,
      error: 'Master Admin PIN must be 6–16 alphanumeric characters (A-Z, 0-9).',
    };
  }

  try {
    const client = requireSupabaseClient();
    const { error } = await client.from('settings').upsert(
      {
        key: 'master_admin_pin',
        value: nextPin,
      },
      { onConflict: 'key' }
    );

    if (error) {
      return {
        ok: false,
        error: formatErrorMessage(error, 'Failed saving Master Admin PIN to settings.'),
      };
    }

    return { ok: true, masterAdminPin: nextPin };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Could not update Master Admin PIN.'),
    };
  }
}

export async function resolveBiometricSession(): Promise<
  { ok: true; session: AuthSession } | { ok: false; error: string }
> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: 'Supabase is not configured.' };
  }
  try {
    const client = requireSupabaseClient();
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.user) {
      return {
        ok: false,
        error:
          'Active Supabase login session has expired. Please sign in once with your Email and Password.',
      };
    }
    return {
      ok: true,
      session: mapSupabaseUserToSession(
        data.session.user,
        data.session.access_token,
        'biometric'
      ),
    };
  } catch (err) {
    return {
      ok: false,
      error: formatErrorMessage(err, 'Biometric session verification failed.'),
    };
  }
}

export async function signOutSupabaseAccount(): Promise<void> {
  savePersistedAuthSession(null);
  if (!isSupabaseConfigured) return;
  try {
    const client = requireSupabaseClient();
    await client.auth.signOut();
  } catch {
    // ignore signout errors
  }
}
