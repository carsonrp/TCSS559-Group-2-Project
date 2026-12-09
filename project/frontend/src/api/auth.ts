import { useSyncExternalStore } from 'react';

// Keeps the JWT returned by POST /api/auth/login and tells the app when it
// changes (sign-in, sign-out, or a 401 from the API).

export interface AuthUser {
  id: number;
  email: string;
  role: string;
}

export interface Session {
  token: string;
  user: AuthUser;
}

const STORAGE_KEY = 'meetingloop.session';
const listeners = new Set<() => void>();

/** Seconds-since-epoch expiry from the JWT payload, or null if it can't be read. */
function tokenExpiry(token: string): number | null {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(payload));
    return typeof exp === 'number' ? exp : null;
  } catch {
    return null;
  }
}

function isExpired(token: string) {
  const exp = tokenExpiry(token);
  return exp !== null && exp * 1000 <= Date.now();
}

function readStoredSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Session;
    if (!session?.token || isExpired(session.token)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

let current: Session | null = readStoredSession();

function emit() {
  listeners.forEach((listener) => listener());
}

export function getSession() {
  return current;
}

export function getToken() {
  if (current && isExpired(current.token)) clearSession();
  return current?.token ?? null;
}

export function setSession(session: Session) {
  current = session;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  emit();
}

export function clearSession() {
  if (!current) return;
  current = null;
  localStorage.removeItem(STORAGE_KEY);
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Sign-in or sign-out in another tab.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    current = readStoredSession();
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Admins see Insights, Ops and GraphiQL. The server enforces the same rule
 * (403 on /api/insights and /api/ops), so this only decides what to show.
 */
export function isAdmin(session: Session | null) {
  return session?.user.role === 'admin';
}

/** The signed-in session, re-rendering when it changes. */
export function useSession() {
  return useSyncExternalStore(subscribe, getSession, getSession);
}
