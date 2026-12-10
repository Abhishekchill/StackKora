import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const SECRET = 'x'.repeat(32);
const ok = { GITHUB_WEBHOOK_SECRET: SECRET, DATABASE_URL: 'postgres://u:p@h/d' };

describe('loadConfig', () => {
  it('reads the three settings, with port 3000 by default', () => {
    expect(loadConfig(ok)).toEqual({ webhookSecret: SECRET, databaseUrl: 'postgres://u:p@h/d', port: 3000 });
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
    expect(() => loadConfig({ GITHUB_WEBHOOK_SECRET: SECRET })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ GITHUB_WEBHOOK_SECRET: SECRET, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    for (const port of ['0', '65536', '-1', '80.5', 'abc']) expect(() => loadConfig({ ...ok, PORT: port }), port).toThrow(/PORT/);
    expect(loadConfig({ ...ok, PORT: '1' }).port).toBe(1);
    expect(loadConfig({ ...ok, PORT: '65535' }).port).toBe(65535);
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
});
