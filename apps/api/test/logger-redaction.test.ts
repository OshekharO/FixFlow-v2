import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';
import type { Bindings } from '../src/env.js';

const baseEnv: Bindings = { APP_ENV: 'development', CORS_ORIGINS: 'http://localhost:5173' };

function captureLogs() {
  const logs: string[] = [];
  const errors: string[] = [];
  const logSpy = vi
    .spyOn(console, 'log')
    .mockImplementation((msg: string) => logs.push(String(msg)));
  const errorSpy = vi
    .spyOn(console, 'error')
    .mockImplementation((msg: string) => errors.push(String(msg)));
  return { logs, errors, logSpy, errorSpy };
}

function parseLoggedJson(lines: string[]): unknown[] {
  return lines.map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return line;
    }
  });
}

describe('Gate E: Logging redaction', () => {
  it('never logs Authorization header values', async () => {
    const { logs } = captureLogs();
    const app = createApp();
    const res = await app.request(
      '/api/v1/health',
      { headers: { Authorization: 'Bearer super-secret-token-12345' } },
      baseEnv,
    );
    expect(res.status).toBe(200);
    const logged = parseLoggedJson(logs);
    const loggedStr = JSON.stringify(logged);
    expect(loggedStr).not.toContain('super-secret-token-12345');
    expect(loggedStr).not.toContain('Bearer');
  });

  it('never logs Cookie header values', async () => {
    const { logs } = captureLogs();
    const app = createApp();
    const res = await app.request(
      '/api/v1/health',
      { headers: { Cookie: 'session=secret-session-value; auth=secret-auth-value' } },
      baseEnv,
    );
    expect(res.status).toBe(200);
    const loggedStr = JSON.stringify(parseLoggedJson(logs));
    expect(loggedStr).not.toContain('secret-session-value');
    expect(loggedStr).not.toContain('secret-auth-value');
  });

  it('never logs request body contents', async () => {
    const { logs } = captureLogs();
    const app = createApp();
    const body = JSON.stringify({
      creditCard: '4111-1111-1111-1111',
      ssn: '123-45-6789',
      password: 'hunter2',
    });
    const res = await app.request('/api/v1/health', { method: 'POST', body }, baseEnv);
    // POST to /health may return 404 or 405; we only care that the body isn't logged.
    const loggedStr = JSON.stringify(parseLoggedJson(logs));
    expect(loggedStr).not.toContain('4111-1111-1111-1111');
    expect(loggedStr).not.toContain('123-45-6789');
    expect(loggedStr).not.toContain('hunter2');
  });

  it('never logs query parameter secrets', async () => {
    const { logs } = captureLogs();
    const app = createApp();
    const res = await app.request(
      '/api/v1/health?api_key=sk-live-secret-key-value&token=secret-token',
      {},
      baseEnv,
    );
    expect(res.status).toBe(200);
    const loggedStr = JSON.stringify(parseLoggedJson(logs));
    expect(loggedStr).not.toContain('sk-live-secret-key-value');
    expect(loggedStr).not.toContain('secret-token');
  });

  it('http_request log includes only safe fields', async () => {
    const { logs } = captureLogs();
    const app = createApp();
    await app.request('/api/v1/health', {}, baseEnv);
    const logged = parseLoggedJson(logs);
    const requestLogs = logged.filter(
      (l) =>
        typeof l === 'object' && l !== null && (l as { event?: string }).event === 'http_request',
    );
    expect(requestLogs.length).toBeGreaterThan(0);
    const entry = requestLogs[0] as Record<string, unknown>;
    expect(entry).toHaveProperty('event', 'http_request');
    expect(entry).toHaveProperty('method');
    expect(entry).toHaveProperty('path');
    expect(entry).toHaveProperty('status');
    expect(entry).toHaveProperty('durationMs');
    expect(entry).toHaveProperty('requestId');
    // No body, headers, or query fields should be present.
    expect(entry).not.toHaveProperty('body');
    expect(entry).not.toHaveProperty('headers');
    expect(entry).not.toHaveProperty('query');
    expect(entry).not.toHaveProperty('authorization');
    expect(entry).not.toHaveProperty('cookie');
  });

  it('http_error log does not leak raw error message with secrets', async () => {
    const { errors } = captureLogs();
    const app = createApp();
    // Force a 500 by hitting a route that will fail. The /api/v1/ready endpoint
    // returns 503 when DATABASE_URL is missing but doesn't throw. Use an invalid
    // path that triggers the app's error handler.
    const res = await app.request('/api/v1/nonexistent-path-that-errors', {}, baseEnv);
    const loggedStr = JSON.stringify(parseLoggedJson(errors));
    // The path itself is safe to log, but no secret-like content should appear.
    expect(loggedStr).not.toContain('password');
    expect(loggedStr).not.toContain('secret');
    expect(loggedStr).not.toContain('token');
  });

  it('redacts connection string material from logs', async () => {
    const { logs, errors } = captureLogs();
    const secret = 'postgresql://user:very-secret-pw@example.invalid/db';
    const app = createApp();
    const res = await app.request('/api/v1/ready', {}, { ...baseEnv, DATABASE_URL: secret });
    const allLogged = JSON.stringify([...parseLoggedJson(logs), ...parseLoggedJson(errors)]);
    expect(allLogged).not.toContain('very-secret-pw');
    expect(allLogged).not.toContain('example.invalid');
  });
});
