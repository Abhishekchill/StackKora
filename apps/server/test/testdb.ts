import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { describe } from 'vitest';

/**
 * Each test file gets its own empty database, dropped afterwards. The server runs on Postgres, so these
 * tests need one: a local one on the default port, or `TEST_DATABASE_URL` (a user who may create
 * databases). If none answers, the tests FAIL with a message. They are skipped only when you say so with
 * STACKKORA_SKIP_DB_TESTS=1; CI never does.
 */
export const dbDescribe = process.env.STACKKORA_SKIP_DB_TESTS === '1' ? describe.skip : describe;

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/postgres';

export type TestDatabase = { url: string; drop: () => Promise<void> };

export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `stackkora_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 3000 });
  try {
    await admin.connect();
  } catch {
    throw new Error(
      `Cannot reach Postgres at ${new URL(ADMIN_URL).host}. Start it, set TEST_DATABASE_URL, or set STACKKORA_SKIP_DB_TESTS=1 to skip these tests.`,
    );
  }
  await admin.query(`create database ${name}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return {
    url: url.href,
    drop: async () => {
      // No `with (force)`: that would silently cut off any pool or pg-boss a test forgot to close, and
      // the cut-off connections then emit errors. A forgotten one makes the drop fail with a clear message.
      // A closed connection can take a moment to leave the server, so wait for it a little.
      for (let attempt = 0; ; attempt++) {
        try {
          await admin.query(`drop database if exists ${name}`);
          break;
        } catch (error) {
          if ((error as { code?: string }).code !== '55006') throw error;
          if (attempt >= 50) throw new Error(`Cannot drop ${name}: a pool or pg-boss instance is still open. Close it before dropping the test database.`, { cause: error });
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      await admin.end();
    },
  };
}
