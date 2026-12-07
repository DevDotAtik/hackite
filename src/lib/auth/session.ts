// Local-only operator authentication. No backend: profiles are provisioned and
// verified in the browser, passphrases are stored as salted SHA-256 digests.

import { sha256Hex } from '@/lib/security/sha256';

export type AuthMethod = 'passphrase' | 'guest';

export interface OperatorSession {
  handle: string;
  role: string;
  clearance: string;
  method: AuthMethod;
  issuedAt: string;
}

export interface StoredProfile {
  handle: string;
  salt: string;
  hash: string;
  createdAt: string;
}

export type ProvisionResult =
  | { ok: true }
  | { ok: false; error: string; field: 'handle' | 'passphrase' | 'confirm' };

const PROFILES_KEY = 'blackops_local_profiles_v1';
const SESSION_KEY = 'blackops_session_v1';

export const DEMO_CREDENTIALS = { handle: 'operator', passphrase: 'hackite' } as const;

const keyOf = (handle: string) => handle.trim().toLowerCase();

export function randomSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function loadProfiles(): Record<string, StoredProfile> {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredProfile>) : {};
  } catch {
    return {};
  }
}

function saveProfiles(profiles: Record<string, StoredProfile>) {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // Storage unavailable (private mode / quota) — the session still works for this visit.
  }
}

const digestPassphrase = (salt: string, passphrase: string) =>
  sha256Hex(`blackops:${salt}:${passphrase}`);

export async function provisionProfile(
  handle: string,
  passphrase: string,
  confirm: string
): Promise<ProvisionResult> {
  const clean = handle.trim();
  if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(clean)) {
    return {
      ok: false,
      field: 'handle',
      error: 'Handle must be 3–24 characters: letters, numbers, dot, dash or underscore.',
    };
  }
  if (keyOf(clean) === DEMO_CREDENTIALS.handle) {
    return {
      ok: false,
      field: 'handle',
      error: '"operator" is reserved for the built-in demo profile. Choose another handle.',
    };
  }
  if (passphrase.length < 8) {
    return { ok: false, field: 'passphrase', error: 'Passphrase must be at least 8 characters.' };
  }
  if (passphrase !== confirm) {
    return { ok: false, field: 'confirm', error: 'Passphrases do not match.' };
  }
  const profiles = loadProfiles();
  if (profiles[keyOf(clean)]) {
    return {
      ok: false,
      field: 'handle',
      error: 'A local profile with this handle already exists. Switch to Sign in.',
    };
  }

  const salt = randomSalt();
  const hash = await digestPassphrase(salt, passphrase);
  profiles[keyOf(clean)] = { handle: clean, salt, hash, createdAt: new Date().toISOString() };
  saveProfiles(profiles);
  return { ok: true };
}

export async function verifyCredentials(handle: string, passphrase: string): Promise<boolean> {
  const key = keyOf(handle);
  if (!key || !passphrase) return false;
  if (key === DEMO_CREDENTIALS.handle) {
    return passphrase === DEMO_CREDENTIALS.passphrase;
  }
  const profile = loadProfiles()[key];
  if (!profile) return false;
  return (await digestPassphrase(profile.salt, passphrase)) === profile.hash;
}

export function createGuestSession(): OperatorSession {
  return {
    handle: 'guest',
    role: 'Guest Analyst',
    clearance: 'LEVEL 1 · SANDBOX',
    method: 'guest',
    issuedAt: new Date().toISOString(),
  };
}

export function persistSession(session: OperatorSession, remember: boolean) {
  clearSession();
  try {
    (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage failures — the session still lives in memory for this visit.
  }
}

export function readSession(): OperatorSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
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
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage failures.
  }
}
