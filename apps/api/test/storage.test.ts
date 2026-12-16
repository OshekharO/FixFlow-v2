import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../src/services/storage/memory.js';
import { NeonS3Storage } from '../src/services/storage/neon-s3.js';
import { presignUrl, encodeObjectKey } from '../src/services/storage/sigv4.js';

const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example' };
const endpoint = 'https://br-test.storage.c-1.us-east-2.aws.neon.tech';

describe('MemoryStorage', () => {
  it('round-trips upload/download/metadata/delete', async () => {
    const storage = new MemoryStorage();
    await storage.upload({ key: 'a/b.txt', body: 'hello', contentType: 'text/plain' });
    const meta = await storage.getMetadata('a/b.txt');
    expect(meta?.sizeBytes).toBe(5);
    expect(meta?.contentType).toBe('text/plain');
    const downloaded = await storage.download('a/b.txt');
    expect(new TextDecoder().decode(downloaded?.body)).toBe('hello');
    await storage.delete('a/b.txt');
    expect(await storage.getMetadata('a/b.txt')).toBeNull();
    expect(await storage.download('a/b.txt')).toBeNull();
  });
});

describe('SigV4 presigning', () => {
  it('produces path-style presigned PUT URLs with required params', async () => {
    const url = await presignUrl({
      method: 'PUT',
      url: `${endpoint}/fixflow-attachments/dev/a b.jpg`,
      credentials: creds,
      region: 'us-east-2',
      expiresSec: 600,
      contentType: 'image/jpeg',
      now: new Date('2026-01-01T00:00:00Z'),
    });
    expect(url).toContain('/fixflow-attachments/dev/a%20b.jpg');
    expect(url).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(url).toContain(
      'X-Amz-Credential=AKIDEXAMPLE%2F20260101%2Fus-east-2%2Fs3%2Faws4_request',
    );
    expect(url).toContain('X-Amz-Expires=600');
    expect(url).toContain('X-Amz-SignedHeaders=content-type%3Bhost');
    expect(url).toMatch(/X-Amz-Signature=[0-9a-f]{64}/);
  });

  it('changes signature when the expiry changes', async () => {
    const base = {
      method: 'GET' as const,
      url: `${endpoint}/fixflow-attachments/k.txt`,
      credentials: creds,
      region: 'us-east-2',
      now: new Date('2026-01-01T00:00:00Z'),
    };
    const a = await presignUrl({ ...base, expiresSec: 60 });
    const b = await presignUrl({ ...base, expiresSec: 300 });
    expect(a).not.toBe(b);
  });

  it('encodes object keys per RFC 3986 segment-wise', () => {
    expect(encodeObjectKey('org/abc/my file (1).jpg')).toBe('org/abc/my%20file%20%281%29.jpg');
  });
});

describe('NeonS3Storage (mocked fetch)', () => {
  function makeStorage(handler: (url: string, init: RequestInit) => Promise<Response>) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({ url, init: init ?? {} });
      return handler(url, init ?? {});
    }) as typeof fetch;
    const storage = new NeonS3Storage({
      endpoint,
      bucket: 'fixflow-attachments',
      region: 'us-east-2',
      credentials: creds,
      fetchFn,
    });
    return { storage, calls };
  }

  it('uploads with a signed path-style PUT', async () => {
    const { storage, calls } = makeStorage(async () =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    await storage.upload({ key: 'dev/x.txt', body: 'data', contentType: 'text/plain' });
    expect(calls[0]?.init.method).toBe('PUT');
    expect(calls[0]?.url).toBe(`${endpoint}/fixflow-attachments/dev/x.txt`);
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.authorization).toContain('AWS4-HMAC-SHA256');
    expect(headers.authorization).toContain(
      'SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date',
    );
  });

  it('reads metadata from HEAD and maps 404 to null', async () => {
    const ok = makeStorage(async () =>
      Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { 'content-length': '42', 'content-type': 'image/png', etag: '"abc"' },
        }),
      ),
    );
    const meta = await ok.storage.getMetadata('img.png');
    expect(meta).toEqual(
      expect.objectContaining({ sizeBytes: 42, contentType: 'image/png', etag: '"abc"' }),
    );

    const missing = makeStorage(async () => Promise.resolve(new Response(null, { status: 404 })));
    expect(await missing.storage.getMetadata('nope.png')).toBeNull();
    expect(await missing.storage.download('nope.png')).toBeNull();
  });

  it('generates presigned GET URLs without network calls', async () => {
    const { storage, calls } = makeStorage(async () =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    const url = await storage.createDownloadUrl('dev/x.txt', {
      expiresSec: 300,
      downloadName: 'x.txt',
    });
    expect(calls).toHaveLength(0);
    expect(url).toContain('response-content-disposition');
    expect(url).toContain('X-Amz-Expires=300');
  });
});
