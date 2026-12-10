import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Checks `X-Hub-Signature-256` against the exact bytes GitHub sent. The header must be `sha256=` and 64
 * lowercase hex digits; anything else (missing, short, other algorithm) is refused without computing. The two
 * digests are compared in constant time.
 *
 * The signature covers the body only. It does not cover `X-GitHub-Delivery`, so someone who captured a
 * delivery could send it again under a new id: every job must be safe to run twice.
 */
export function verifySignature(secret: string, rawBody: Buffer, header: unknown): boolean {
  if (typeof header !== 'string' || !/^sha256=[0-9a-f]{64}$/.test(header)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(header.slice('sha256='.length), 'hex'));
}
