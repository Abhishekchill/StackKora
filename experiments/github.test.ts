import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { appJwt } from './github.ts';

test('signs a token GitHub can verify', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = mkdtempSync(join(tmpdir(), 'jwt-'));
  const path = join(dir, 'key.pem');
  writeFileSync(path, privateKey.export({ type: 'pkcs1', format: 'pem' }));

  const [header, claims, signature] = appJwt('123', path, 1_000_000_000).split('.');
  rmSync(dir, { recursive: true });

  const valid = createVerify('RSA-SHA256').update(`${header}.${claims}`);
  expect(valid.verify(publicKey, signature ?? '', 'base64url')).toBe(true);
  expect(JSON.parse(Buffer.from(claims ?? '', 'base64url').toString())).toEqual({
    iss: '123', iat: 999_940, exp: 1_000_540,
  });
});

test('does not echo a key pasted in place of its path', () => {
  const pasted = '-----BEGIN RSA PRIVATE KEY-----\nSECRET';
  expect(() => appJwt('123', pasted)).toThrow(/^(?!.*SECRET).*not the key/s);
});
