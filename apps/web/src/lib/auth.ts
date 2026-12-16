import { API_BASE } from './api';

/**
 * Better Auth browser client (ADR-0014).
 *
 * Deliberately a thin fetch wrapper instead of the `better-auth/react`
 * client: the Worker base path already sits behind our API origin, and a
 * hand-rolled client keeps the credential wiring (`credentials: include`,
 * HttpOnly cookie session) explicit. Auth endpoints are NOT enveloped —
 * Better Auth owns their response shape — so errors surface BA's
 * `{ code, message }` body. No session token is ever read or stored here.
 */

export class AuthClientError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'AuthClientError';
    this.status = status;
    this.code = code;
  }
}

async function authFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${API_BASE}/api/v1/auth${path}`, {
    ...init,
    credentials: 'include',
    headers: { Accept: 'application/json', ...(init.headers ?? {}) },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const shaped =
      body !== null && typeof body === 'object'
        ? (body as { message?: string; code?: string })
        : {};
    throw new AuthClientError(
      shaped.message ?? `Authentication request failed (HTTP ${res.status})`,
      res.status,
      shaped.code ?? null,
    );
  }
  return body;
}

function jsonPost(path: string, payload: Record<string, unknown>): Promise<unknown> {
  return authFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function signIn(email: string, password: string): Promise<unknown> {
  return jsonPost('/sign-in/email', { email, password });
}

export function signUp(name: string, email: string, password: string): Promise<unknown> {
  // Client-supplied privileged fields (platformRole, ...) are stripped
  // server-side by Better Auth `input: false` additionalFields (ADR-0014).
  return jsonPost('/sign-up/email', { name, email, password });
}

export function signOut(): Promise<unknown> {
  return authFetch('/sign-out', { method: 'POST' });
}

export function requestPasswordReset(email: string): Promise<unknown> {
  return jsonPost('/request-password-reset', {
    email,
    redirectTo: `${window.location.origin}/reset-password`,
  });
}

export function resetPassword(token: string, newPassword: string): Promise<unknown> {
  return jsonPost('/reset-password', { token, newPassword });
}

export function sendVerificationEmail(email: string): Promise<unknown> {
  return jsonPost('/send-verification-email', {
    email,
    callbackURL: `${window.location.origin}/verify-email`,
  });
}
