import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const SECRET = 'x'.repeat(32);
const ok = { GITHUB_WEBHOOK_SECRET: SECRET, DATABASE_URL: 'postgres://u:p@h/d', APP_ID: '123456', APP_KEY_PATH: '/etc/secrets/app.pem' };

describe('loadConfig', () => {
  it('reads the settings, with port 3000 by default', () => {
    expect(loadConfig(ok)).toEqual({ webhookSecret: SECRET, databaseUrl: 'postgres://u:p@h/d', port: 3000, appId: '123456', appKeyPath: '/etc/secrets/app.pem' });
    expect(loadConfig({ ...ok, PORT: '8080' }).port).toBe(8080);
    expect(loadConfig({ ...ok, PORT: '' }).port).toBe(3000);
  });

  it('refuses a missing, empty or short secret', () => {
    expect(() => loadConfig({ DATABASE_URL: ok.DATABASE_URL })).toThrow(/GITHUB_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...ok, GITHUB_WEBHOOK_SECRET: '' })).toThrow(/GITHUB_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...ok, GITHUB_WEBHOOK_SECRET: 'x'.repeat(31) })).toThrow(/GITHUB_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...ok, GITHUB_WEBHOOK_SECRET: 'x'.repeat(32) })).not.toThrow();
  });

  it('refuses a missing database url and a bad port', () => {
    expect(() => loadConfig({ ...ok, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...ok, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    for (const port of ['0', '65536', '-1', '80.5', 'abc']) expect(() => loadConfig({ ...ok, PORT: port }), port).toThrow(/PORT/);
    expect(loadConfig({ ...ok, PORT: '1' }).port).toBe(1);
    expect(loadConfig({ ...ok, PORT: '65535' }).port).toBe(65535);
  });

  it('refuses a missing app id, and one that is not a plain id', () => {
    expect(() => loadConfig({ ...ok, APP_ID: undefined })).toThrow(/APP_ID/);
    expect(() => loadConfig({ ...ok, APP_ID: '' })).toThrow(/APP_ID/);
    for (const bad of ['12 34', '12\n34', 'a'.repeat(65), 'x/y']) expect(() => loadConfig({ ...ok, APP_ID: bad }), bad).toThrow(/APP_ID/);
    expect(loadConfig({ ...ok, APP_ID: 'Iv1.0123abcd' }).appId).toBe('Iv1.0123abcd');
    expect(loadConfig({ ...ok, APP_ID: 'a'.repeat(64) }).appId).toBe('a'.repeat(64));
  });

  it('refuses a missing key path, a relative one, and a pasted key', () => {
    expect(() => loadConfig({ ...ok, APP_KEY_PATH: undefined })).toThrow(/APP_KEY_PATH/);
    expect(() => loadConfig({ ...ok, APP_KEY_PATH: '' })).toThrow(/APP_KEY_PATH/);
    expect(() => loadConfig({ ...ok, APP_KEY_PATH: 'keys/app.pem' })).toThrow(/APP_KEY_PATH/);
    let message = '';
    try {
      loadConfig({ ...ok, APP_KEY_PATH: '-----BEGIN RSA PRIVATE KEY-----\nPASTED-KEY-CANARY' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/APP_KEY_PATH/);
    expect(message.includes('PASTED-KEY-CANARY')).toBe(false);
  });

  it('names every problem and never prints a value', () => {
    const secret = 'short-secret-canary';
    try {
      loadConfig({ GITHUB_WEBHOOK_SECRET: secret, PORT: 'port-canary' });
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toMatch(/GITHUB_WEBHOOK_SECRET/);
      expect(message).toMatch(/DATABASE_URL/);
      expect(message).toMatch(/PORT/);
      expect(message).toMatch(/APP_ID/);
      expect(message).toMatch(/APP_KEY_PATH/);
      expect(message).not.toContain(secret);
      expect(message).not.toContain('port-canary');
    }
  });
});

describe('the real server process', () => {
  const entry = join(import.meta.dirname, '..', 'src', 'index.ts');
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, [entry], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL' });

  it('refuses to start without the webhook secret, and does not print the database password', () => {
    const result = run({ DATABASE_URL: 'postgres://user:password-canary@localhost:1/none' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/GITHUB_WEBHOOK_SECRET/);
    expect(result.stderr + result.stdout).not.toContain('password-canary');
  });

  it('refuses to start with a short secret, without printing it', () => {
    const result = run({ DATABASE_URL: 'postgres://localhost:1/none', GITHUB_WEBHOOK_SECRET: 'short-canary' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/GITHUB_WEBHOOK_SECRET/);
    expect(result.stderr + result.stdout).not.toContain('short-canary');
  });

  describe('the key file', () => {
    const base = { DATABASE_URL: 'postgres://localhost:1/none', GITHUB_WEBHOOK_SECRET: SECRET, APP_ID: '1' };
    const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    const keyLines = pem.split('\n').filter((l) => l !== '' && !l.startsWith('-----'));
    const dir = mkdtempSync(join(tmpdir(), 'stackkora-proc-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('refuses to start when the key file is missing', () => {
      const result = run({ ...base, APP_KEY_PATH: join(dir, 'missing.pem') });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/APP_KEY_PATH.*no file/);
    });

    it('refuses to start when others can read the key, before it touches the database, and never prints the key', () => {
      const path = join(dir, 'open.pem');
      writeFileSync(path, pem);
      chmodSync(path, 0o644);
      const result = run({ ...base, APP_KEY_PATH: path });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/readable by other users/);
      const all = result.stderr + result.stdout;
      expect(keyLines.some((line) => all.includes(line))).toBe(false);
    });

    it('refuses to start without APP_ID or APP_KEY_PATH set', () => {
      const result = run({ DATABASE_URL: base.DATABASE_URL, GITHUB_WEBHOOK_SECRET: SECRET });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/APP_ID/);
      expect(result.stderr).toMatch(/APP_KEY_PATH/);
    });
  });
});
