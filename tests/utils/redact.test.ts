import { describe, it, expect } from 'vitest';
import { redactUrl } from '../../src/utils/redact';

describe('redactUrl', () => {
  it('masks userinfo credentials', () => {
    const redacted = redactUrl('mailto://user:pass@smtp.example.com');
    expect(redacted).not.toContain('user:pass');
    expect(redacted).toContain('smtp.example.com');
    expect(redacted).toContain('***@');
  });

  it('masks twilio sid and token', () => {
    const redacted = redactUrl('twilio://AC123456:authToken@api.twilio.com');
    expect(redacted).not.toContain('AC123456');
    expect(redacted).not.toContain('authToken');
  });

  it('masks telegram bot token hostname', () => {
    const redacted = redactUrl('tgram://123456:ABC-DEF_secret/chatid');
    expect(redacted).not.toContain('123456:ABC-DEF_secret');
    expect(redacted).toContain('chatid');
  });

  it('masks sensitive query params', () => {
    const redacted = redactUrl('ntfy://ntfy.sh/topic?token=abc123');
    expect(redacted).not.toContain('abc123');
    expect(redacted).toContain('token=***');
  });

  it('masks api_key query param', () => {
    const redacted = redactUrl('gotify://host:123/topic?api_key=secret');
    expect(redacted).not.toContain('secret');
    expect(redacted).toContain('api_key=***');
  });

  it('keeps non-sensitive query params visible', () => {
    const redacted = redactUrl('discord://id/token?username=MyBot');
    expect(redacted).toContain('username=MyBot');
  });

  it('keeps URLs without credentials unchanged', () => {
    const url = 'https://hooks.slack.com/services/T000/B000/XXX';
    expect(redactUrl(url)).toBe(url);
  });
});
