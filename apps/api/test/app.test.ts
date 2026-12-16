import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { getMemoryStorage } from '../src/services/storage/index.js';
import type { Bindings } from '../src/env.js';

const baseEnv: Bindings = { APP_ENV: 'development', CORS_ORIGINS: 'http://localhost:5173' };

const app = createApp();

describe('GET /api/v1/health', () => {
  it('returns ok envelope with request id', async () => {
    const res = await app.request('/api/v1/health', {}, baseEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBeTruthy();
    const body = (await res.json()) as {
      data: { status: string; version: string };
      meta?: { requestId?: string };
    };
    expect(body.data.status).toBe('ok');
    expect(body.data.version).toBeTruthy();
    expect(body.meta?.requestId).toBeTruthy();
  });
});

describe('GET /api/v1', () => {
  it('returns API info', async () => {
    const res = await app.request('/api/v1', {}, baseEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { name: string; links: { health: string } } };
    expect(body.data.name).toBe('FixFlow API');
    expect(body.data.links.health).toBe('/api/v1/health');
  });
});

describe('GET /api/v1/ready', () => {
  it('reports not_configured database with 503 when DATABASE_URL is unset', async () => {
    const res = await app.request('/api/v1/ready', {}, baseEnv);
    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      data: { status: string; checks: { database: string; storage: string } };
    };
    expect(body.data.status).toBe('not_ready');
    expect(body.data.checks.database).toBe('not_configured');
    expect(body.data.checks.storage).toBe('not_configured');
  });

  it('never leaks connection string material in the response', async () => {
    const secret = 'postgresql://user:should-not-appear@example.invalid/db';
    const res = await app.request('/api/v1/ready', {}, { ...baseEnv, DATABASE_URL: secret });
    const text = await res.text();
    expect(text).not.toContain('should-not-appear');
    expect(text).not.toContain('example.invalid');
    const body = JSON.parse(text) as { data: { checks: { database: string } } };
    expect(body.data.checks.database).toBe('error');
  });
});

describe('CORS', () => {
  it('echoes an allow-listed origin with credentials', async () => {
    const res = await app.request(
      '/api/v1/health',
      { headers: { Origin: 'http://localhost:5173' } },
      baseEnv,
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('does not allow-list unknown origins', async () => {
    const res = await app.request(
      '/api/v1/health',
      { headers: { Origin: 'https://evil.example' } },
      baseEnv,
    );
    const acao = res.headers.get('access-control-allow-origin');
    expect(acao).not.toBe('https://evil.example');
  });
});

describe('error handling', () => {
  it('returns the error envelope for unknown routes', async () => {
    const res = await app.request('/api/v1/does-not-exist', {}, baseEnv);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });

  it('returns 400 bad_request for malformed JSON bodies', async () => {
    const res = await app.request(
      '/api/v1/dev/storage/presign-put',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      },
      { ...baseEnv, STORAGE_DEV_ROUTES: 'true' },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('bad_request');
  });

  it('assigns a distinct request id per request', async () => {
    const first = await app.request('/api/v1/health', {}, baseEnv);
    const second = await app.request('/api/v1/health', {}, baseEnv);
    expect(first.headers.get('x-request-id')).not.toBe(second.headers.get('x-request-id'));
  });
});

describe('dev storage routes', () => {
  const devEnv: Bindings = { ...baseEnv, STORAGE_DEV_ROUTES: 'true' };

  it('are disabled by default', async () => {
    const res = await app.request(
      '/api/v1/dev/storage/presign-put',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'a.txt', contentType: 'text/plain', sizeBytes: 4 }),
      },
      baseEnv,
    );
    expect(res.status).toBe(404);
  });

  it('reject invalid uploads with 422 validation envelope', async () => {
    const res = await app.request(
      '/api/v1/dev/storage/presign-put',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: 'evil.exe',
          contentType: 'application/x-msdownload',
          sizeBytes: 10,
        }),
      },
      devEnv,
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; details?: unknown } };
    expect(body.error.code).toBe('validation_error');
    expect(body.error.details).toBeTruthy();
  });

  it('issues a presign request against the memory adapter (no credentials)', async () => {
    const res = await app.request(
      '/api/v1/dev/storage/presign-put',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'photo.jpg', contentType: 'image/jpeg', sizeBytes: 123 }),
      },
      devEnv,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      data: { key: string; adapter: string; uploadUrl: string };
    };
    expect(body.data.key).toMatch(/^dev\/spike\/.+-photo\.jpg$/);
    expect(body.data.adapter).toBe('memory');
    expect(body.data.uploadUrl).toContain('memory.invalid');
  });

  it('verifies completion metadata and deletion through the memory adapter', async () => {
    const storage = getMemoryStorage();
    await storage.upload({
      key: 'dev/spike/manual-test.txt',
      body: 'hello',
      contentType: 'text/plain',
    });

    const complete = await app.request(
      '/api/v1/dev/storage/complete',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'dev/spike/manual-test.txt' }),
      },
      devEnv,
    );
    expect(complete.status).toBe(200);
    const completeBody = (await complete.json()) as {
      data: { sizeBytes: number; contentType: string };
    };
    expect(completeBody.data.sizeBytes).toBe(5);
    expect(completeBody.data.contentType).toBe('text/plain');

    const missing = await app.request(
      '/api/v1/dev/storage/complete',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'dev/spike/nope.txt' }),
      },
      devEnv,
    );
    expect(missing.status).toBe(404);

    const del = await app.request(
      '/api/v1/dev/storage',
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'dev/spike/manual-test.txt' }),
      },
      devEnv,
    );
    expect(del.status).toBe(200);
    expect(await storage.getMetadata('dev/spike/manual-test.txt')).toBeNull();
  });
});
