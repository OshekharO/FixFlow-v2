import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailjetMailer } from '../src/services/mailer.js';

const captured: Array<Record<string, unknown>> = [];

function mockFetch(body: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    captured.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }));
}

function mockFetchSuccess() {
  mockFetch({ Sent: [{ Email: 'a@b.c', MessageUUID: 'u', Status: 'success' }] });
}

describe('MailjetMailer payload compatibility (Mailjet Send API v3.1)', () => {
  beforeEach(() => {
    captured.length = 0;
    mockFetchSuccess();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not send the reserved X-Mailjet-Campaign header in the Headers collection (Mailjet rejects it with HTTP 400)', async () => {
    const mailer = new MailjetMailer({
      apiKey: 'key',
      apiSecret: 'secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'FixFlow',
      baseUrl: 'https://mailjet.invalid/v3.1',
    });

    await mailer.sendVerification({ to: 'user@example.com', url: 'https://fixflow.test/verify', userName: 'User' });

    expect(captured).toHaveLength(1);
    const message = (captured[0] as { Messages: Array<Record<string, unknown>> }).Messages[0]!;
    // Regression: Mailjet v3.1 returns 400 "Header cannot be customized using the Headers collection"
    // when a header is passed this way, which previously made every verification/reset email fail.
    expect(message).not.toHaveProperty('Headers');
    expect(JSON.stringify(message)).not.toContain('X-Mailjet-Campaign');
  });

  it('sends a well-formed message with From, To, Subject and parts', async () => {
    const mailer = new MailjetMailer({
      apiKey: 'key',
      apiSecret: 'secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'FixFlow',
      baseUrl: 'https://mailjet.invalid/v3.1',
    });

    await mailer.sendPasswordReset({ to: 'user@example.com', url: 'https://fixflow.test/reset' });

    const message = (captured[0] as { Messages: Array<Record<string, unknown>> }).Messages[0]!;
    expect(message.From).toEqual({ Email: 'no-reply@example.com', Name: 'FixFlow' });
    expect(message.To).toEqual([{ Email: 'user@example.com' }]);
    expect(message.Subject).toBe('Reset your FixFlow password');
    expect(message.HTMLPart).toContain('Reset your FixFlow password');
    expect(message.TextPart).toContain('https://fixflow.test/reset');
  });

  it('accepts a v3.1 Messages success response (Status: success)', async () => {
    mockFetch({
      Messages: [
        {
          Status: 'success',
          To: [{ Email: 'user@example.com', MessageUUID: 'u', MessageID: 1 }],
        },
      ],
    });
    const mailer = new MailjetMailer({
      apiKey: 'key',
      apiSecret: 'secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'FixFlow',
      baseUrl: 'https://mailjet.invalid/v3.1',
    });

    await expect(
      mailer.sendVerification({ to: 'user@example.com', url: 'https://fixflow.test/verify' }),
    ).resolves.toBeUndefined();
  });

  it('throws when a v3.1 message Status is error with details', async () => {
    mockFetch({
      Messages: [
        {
          Status: 'error',
          Errors: [{ ErrorCode: 'send-0011', ErrorMessage: 'Header cannot be customized' }],
        },
      ],
    });
    const mailer = new MailjetMailer({
      apiKey: 'key',
      apiSecret: 'secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'FixFlow',
      baseUrl: 'https://mailjet.invalid/v3.1',
    });

    await expect(
      mailer.sendVerification({ to: 'user@example.com', url: 'https://fixflow.test/verify' }),
    ).rejects.toThrow(/send-0011/);
  });

  it('throws when the response has neither Messages/Sent nor error info', async () => {
    mockFetch({ unexpected: true });
    const mailer = new MailjetMailer({
      apiKey: 'key',
      apiSecret: 'secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'FixFlow',
      baseUrl: 'https://mailjet.invalid/v3.1',
    });

    await expect(
      mailer.sendVerification({ to: 'user@example.com', url: 'https://fixflow.test/verify' }),
    ).rejects.toThrow(/unexpected response format/);
  });
});