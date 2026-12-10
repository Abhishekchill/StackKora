import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AppKeyError, loadAppKey } from '../src/appKey.ts';

const dir = mkdtempSync(join(tmpdir(), 'stackkora-key-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const pkcs1 = rsa.export({ type: 'pkcs1', format: 'pem' }).toString();
const pkcs8 = rsa.export({ type: 'pkcs8', format: 'pem' }).toString();
const body = (pem: string) => pem.split('\n').filter((l) => l !== '' && !l.startsWith('-----'));

let n = 0;
function file(content: string, mode: number): string {
  const path = join(dir, `key-${++n}.pem`);
  writeFileSync(path, content);
  chmodSync(path, mode);
  return path;
}
const message = (path: string): string => {
  try {
    loadAppKey(path);
  } catch (error) {
    expect(error).toBeInstanceOf(AppKeyError);
    return (error as Error).message;
  }
  throw new Error('expected the key to be refused');
};

describe('a good key file', () => {
  it('loads an RSA key in the format GitHub gives (PKCS#1) and in PKCS#8, with mode 600 or 400', () => {
    for (const [pem, mode] of [[pkcs1, 0o600], [pkcs8, 0o600], [pkcs1, 0o400]] as const) {
      const key = loadAppKey(file(pem, mode));
      expect(key.type).toBe('private');
      expect(key.asymmetricKeyType).toBe('rsa');
    }
  });

  it('follows a symlink to a private file', () => {
    const real = file(pkcs1, 0o600);
    const link = join(dir, `link-${++n}.pem`);
    symlinkSync(real, link);
    expect(loadAppKey(link).asymmetricKeyType).toBe('rsa');
  });
});

describe('the file must be private', () => {
  for (const mode of [0o644, 0o640, 0o604, 0o660, 0o606, 0o666, 0o610, 0o601, 0o700 | 0o010]) {
    it(`refuses mode ${mode.toString(8)}, and says how to fix it`, () => {
      const path = file(pkcs1, mode);
      expect(message(path)).toMatch(/readable by other users/);
      expect(message(path)).toContain('chmod 600');
    });
  }

  it('refuses a symlink to a file that others can read', () => {
    const real = file(pkcs1, 0o644);
    const link = join(dir, `link-${++n}.pem`);
    symlinkSync(real, link);
    expect(message(link)).toMatch(/readable by other users/);
  });
});

describe('the file must exist and hold an RSA key', () => {
  it('refuses a missing file, a directory, and an empty file', () => {
    expect(message(join(dir, 'nothing-here.pem'))).toMatch(/no file at/);
    const sub = join(dir, 'subdir');
    mkdirSync(sub, { mode: 0o700 });
    expect(message(sub)).toMatch(/not a file/);
    expect(message(file('', 0o600))).toMatch(/private key/);
  });

  it.skipIf(process.getuid?.() === 0)('refuses a file this user cannot read', () => {
    expect(message(file(pkcs1, 0o000))).toMatch(/cannot be read/);
  });

  it('refuses text that is not a key, and a broken key, without repeating the file', () => {
    expect(message(file('CANARY-CONTENT this is not a key', 0o600))).not.toContain('CANARY-CONTENT');
    const broken = pkcs1.replace(body(pkcs1)[3]!, 'AAAA');
    const text = message(file(broken, 0o600));
    expect(text).toMatch(/private key/);
    for (const line of body(pkcs1)) expect(text.includes(line)).toBe(false);
  });

  it('refuses a public key', () => {
    const publicPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(message(file(publicPem, 0o600))).toMatch(/private key/);
  });

  it('refuses a key that is not RSA', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(message(file(ec, 0o600))).toMatch(/not an RSA key/);
  });

  it('refuses an RSA key shorter than 2048 bits, and accepts 2048', () => {
    const short = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(message(file(short, 0o600))).toMatch(/2048/);
    expect(() => loadAppKey(file(pkcs8, 0o600))).not.toThrow();
  });
});

describe('messages never hold the key', () => {
  it('for every refusal', () => {
    const paths = [file(pkcs1, 0o644), join(dir, 'missing.pem'), dir, file(pkcs1.slice(0, 200), 0o600)];
    for (const path of paths) {
      const text = message(path);
      for (const line of body(pkcs1)) expect(text.includes(line)).toBe(false);
      expect(text.includes('PRIVATE KEY')).toBe(false);
    }
  });
});
