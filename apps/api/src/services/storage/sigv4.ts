/**
 * Minimal AWS Signature Version 4 signer for Neon Object Storage.
 *
 * Why not @aws-sdk/client-s3? The Phase 1 spike requirement: Workers Free
 * allows 10 ms CPU per invocation and a 64 MiB script. The AWS SDK pulls
 * in a large dependency graph; FixFlow needs only presign + signed
 * Put/Get/Head/Delete against a path-style S3 endpoint, which this
 * WebCrypto-based signer covers in ~150 lines with zero dependencies.
 * Verified by unit tests with mocked fetch; live round-trip evidence is
 * recorded in docs/STORAGE_STRATEGY.md (sandbox DNS blocks direct calls
 * from the dev machine — see IMPLEMENTATION_STATUS).
 */

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? encoder.encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
  return toHex(digest);
}

async function hmacSha256(key: Uint8Array | ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data));
}

async function getSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
): Promise<ArrayBuffer> {
  const kDate = await hmacSha256(encoder.encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, 's3');
  return hmacSha256(kService, 'aws4_request');
}

/** RFC 3986 segment encoding required by SigV4 canonical URIs. */
export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function encodeObjectKey(key: string): string {
  return key.split('/').map(encodeRfc3986).join('/');
}

/** URL parser percent-encodes the pathname; normalize decode→encode once. */
function canonicalPath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      try {
        return encodeRfc3986(decodeURIComponent(segment));
      } catch {
        return encodeRfc3986(segment);
      }
    })
    .join('/');
}

function amzDates(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString();
  return {
    amzDate: iso.replace(/[:-]|\.\d{3}/g, ''),
    dateStamp: iso.slice(0, 10).replace(/-/g, ''),
  };
}

export interface PresignParams {
  method: 'GET' | 'PUT';
  /** Full object URL, e.g. https://<branch>.storage.../<bucket>/<key> */
  url: string;
  credentials: SigV4Credentials;
  region: string;
  expiresSec: number;
  contentType?: string;
  extraQuery?: Record<string, string>;
  now?: Date;
}

export async function presignUrl(params: PresignParams): Promise<string> {
  const now = params.now ?? new Date();
  const { amzDate, dateStamp } = amzDates(now);
  const url = new URL(params.url);
  const scope = `${dateStamp}/${params.region}/s3/aws4_request`;

  const signedHeadersList = params.contentType ? ['content-type', 'host'] : ['host'];
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${params.credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(params.expiresSec),
    'X-Amz-SignedHeaders': signedHeadersList.join(';'),
    ...(params.extraQuery ?? {}),
  };

  const canonicalQuery = Object.entries(query)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalHeaders = params.contentType
    ? `content-type:${params.contentType.trim()}\nhost:${url.host}\n`
    : `host:${url.host}\n`;

  const canonicalUri = canonicalPath(url.pathname);
  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeadersList.join(';'),
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join(
    '\n',
  );

  const signingKey = await getSigningKey(
    params.credentials.secretAccessKey,
    dateStamp,
    params.region,
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `${url.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export interface SignRequestParams {
  method: string;
  url: string;
  headers?: Record<string, string>;
  bodyHash: string;
  credentials: SigV4Credentials;
  region: string;
  now?: Date;
}

/** Sign a server-side S3 request (Put/Get/Head/Delete). Returns headers to send. */
export async function signRequest(params: SignRequestParams): Promise<Record<string, string>> {
  const now = params.now ?? new Date();
  const { amzDate, dateStamp } = amzDates(now);
  const url = new URL(params.url);
  const scope = `${dateStamp}/${params.region}/s3/aws4_request`;

  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': params.bodyHash,
    'x-amz-date': amzDate,
    ...(params.headers ?? {}),
  };
  const headerNames = Object.keys(headers).sort();
  const canonicalHeaders = headerNames.map((name) => `${name}:${headers[name]!.trim()}`).join('\n');
  const signedHeaders = headerNames.join(';');

  const canonicalUri = canonicalPath(url.pathname);
  const canonicalRequest = [
    params.method.toUpperCase(),
    canonicalUri,
    url.searchParams.toString(),
    `${canonicalHeaders}\n`,
    signedHeaders,
    params.bodyHash,
  ].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join(
    '\n',
  );

  const signingKey = await getSigningKey(
    params.credentials.secretAccessKey,
    dateStamp,
    params.region,
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${params.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
