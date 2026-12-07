// Single-admin session client helpers backed by server-verified HTTP-only cookies.

export type AuthMethod = 'passphrase';

export interface OperatorSession {
  handle: string;
  role: string;
  clearance: string;
  method: AuthMethod;
  issuedAt: string;
}

export interface LoginResult {
  ok: boolean;
  session?: OperatorSession;
  error?: string;
}

const SESSION_CACHE_KEY = 'hackite_admin_session_cache_v1';

export async function loginAdmin(
  username: string,
  password: string,
  remember: boolean
): Promise<LoginResult> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, remember }),
      cache: 'no-store',
    });
    const data = (await res.json()) as {
      ok?: boolean;
      session?: OperatorSession;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.session) {
      return {
        ok: false,
        error: data.error || 'Access denied. Invalid admin credentials.',
      };
    }
    return { ok: true, session: data.session };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach authentication service.',
    };
  }
}

export async function fetchServerSession(): Promise<OperatorSession | null> {
  try {
    const res = await fetch('/api/auth/session', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      authenticated?: boolean;
      session?: OperatorSession | null;
    };
    return data.authenticated && data.session ? data.session : null;
  } catch {
    return null;
  }
}

export async function logoutAdmin(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' });
  } catch {
    // Ignore network error on sign-out
  }
}

export function persistSession(session: OperatorSession, remember: boolean) {
  clearSession();
  try {
    (remember ? localStorage : sessionStorage).setItem(SESSION_CACHE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage failures — HTTP-only cookie remains authoritative.
  }
}

export function readSession(): OperatorSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY) ?? localStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OperatorSession> | null;
    if (parsed && typeof parsed.handle === 'string' && parsed.handle) {
      return parsed as OperatorSession;
    }
  } catch {
    // Corrupt storage — treat as signed out.
  }
  return null;
}

export function clearSession() {
  try {
    localStorage.removeItem(SESSION_CACHE_KEY);
    sessionStorage.removeItem(SESSION_CACHE_KEY);
    // Clean up any legacy multi-user local profile/session keys
    localStorage.removeItem('blackops_local_profiles_v1');
    localStorage.removeItem('blackops_session_v1');
    sessionStorage.removeItem('blackops_session_v1');
  } catch {
    // Ignore storage failures.
  }
}
