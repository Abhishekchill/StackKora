import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from '../src/signature.ts';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const sign = (body: Buffer | string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('verifySignature', () => {
  it('accepts the signature of exactly these bytes', () => {
    const body = Buffer.from('{"a":1}');
    expect(verifySignature(SECRET, body, sign(body))).toBe(true);
  });

  it('signs the raw bytes, not the parsed JSON: odd spacing and non-ASCII text count', () => {
    const odd = Buffer.from('{ "title" :  "café \u{1F600}",\n"n":1.0 }');
    expect(verifySignature(SECRET, odd, sign(odd))).toBe(true);
    const tidy = Buffer.from(JSON.stringify(JSON.parse(odd.toString())));
    expect(verifySignature(SECRET, odd, sign(tidy))).toBe(false);
  });

  it('refuses another secret and a changed body', () => {
    const body = Buffer.from('{"a":1}');
    expect(verifySignature(SECRET, body, sign(body, 'another-secret-that-is-long-enough-123'))).toBe(false);
    expect(verifySignature(SECRET, Buffer.from('{"a":2}'), sign(body))).toBe(false);
  });

  it('refuses a missing or malformed header', () => {
    const body = Buffer.from('{}');
    const good = sign(body);
    const hex = good.slice('sha256='.length);
    for (const bad of [undefined, null, 42, ['x'], [good], '', 'sha256=', good.slice(0, -2), `${good}0`, hex, `sha1=${hex}`, `SHA256=${hex}`, `sha256=${hex.toUpperCase()}`, ` ${good}`, `${good} `, `sha256=${'z'.repeat(64)}`]) {
      expect(verifySignature(SECRET, body, bad), String(bad)).toBe(false);
    }
  });

  it('can verify an empty body', () => {
    expect(verifySignature(SECRET, Buffer.alloc(0), sign(''))).toBe(true);
  });
});
