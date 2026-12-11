import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Kysely, PostgresDialect, sql, type Generated } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';
import pg from 'pg';

export type PrStatus = 'not-evaluated' | 'exempt' | 'needs-work' | 'maintainer-review' | 'approve-ci' | 'checking' | 'eligible';

export type Database = {
  installations: {
    id: number;
    account_id: number;
    account_login: string;
    account_type: 'User' | 'Organization';
    suspended_at: Date | null;
    created_at: Generated<Date>;
  };
  repositories: {
    id: number;
    installation_id: number;
    full_name: string;
    default_branch: string;
    mode: Generated<'observe' | 'enforce'>;
    contract_version: string | null;
    contract_error: string | null;
    contract_yaml: Generated<string | null>;
    contract_etag: Generated<string | null>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  pull_requests: {
    repository_id: number;
    number: number;
    author_id: number;
    head_sha: string;
    status: PrStatus;
    queue_state: Generated<'none' | 'waiting' | 'ready'>;
    queue_position: number | null;
    first_passed_at: Date | null;
    updated_at: Generated<Date>;
  };
  evaluations: {
    id: Generated<number>;
    repository_id: number;
    pr_number: number;
    head_sha: string;
    status: PrStatus;
    reasons: Generated<string>; // JSON text of a list; Postgres stores it as jsonb
    contract_version: string | null;
    engine_version: string;
    created_at: Generated<Date>;
  };
  webhook_deliveries: {
    delivery_id: string;
    event: string;
    received_at: Generated<Date>;
  };
};

const BIGINT = 20;

export type ErrorLog = (line: string) => void;
export const logToConsole: ErrorLog = (line) => console.error(line);

/**
 * One log line for a connection problem: where, and the error's message only. Never the error object, which
 * carries the host, user and settings of the connection, and never a connection string.
 */
export const describeError = (where: string, error: unknown): string => `${where}: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}`;

const LOST_CODES = new Set([
  '57P01', // the server is shutting this connection down (restart, administrator)
  '57P02', // the server crashed
  '57P03', // the server is starting up
  '08006', // connection failure
  'ECONNRESET',
  'EPIPE',
]);

/** Was the connection to the database lost? Anything else (a constraint, a timeout, a refusal) is not. */
export function isLostConnection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  // The two messages are pg's own, for a socket that closed and for a client that already failed.
  return (typeof code === 'string' && LOST_CODES.has(code)) || /^(Connection terminated|Client has encountered a connection error)/.test(error.message);
}

/**
 * Runs `run`, and once more if the connection was lost. After a database restart or failover the pool can
 * hand out a connection that is already dead, before it has heard so. The short wait lets it hear about the
 * others. Only for work that is safe to do twice: a transaction whose commit was lost is repeated.
 */
// ponytail: one retry after 100 ms. A longer outage is reported, and the caller retries or answers 5xx.
export async function retryLostConnection<T>(run: () => Promise<T>, log: ErrorLog = logToConsole): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isLostConnection(error)) throw error;
    log(describeError('a database connection was lost; trying once more', error));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return run();
  }
}

/**
 * A pool whose bigint columns come back as numbers. GitHub ids are far below 2^53; anything above is refused, not rounded.
 *
 * A connection that is idle in the pool can be closed by the database (a restart, a failover, an
 * administrator). pg then emits 'error' on the pool, and an 'error' event with no listener crashes the
 * process. So the pool always has one: it logs the message and carries on. pg has already dropped the dead
 * connection, and the next query opens a new one.
 */
export function createPool(connectionString: string, log: ErrorLog = logToConsole): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    // A database that is down or slow must make the webhook answer with an error in seconds (GitHub gives up
    // after 10 s and does not resend), not hang. Migrations are small; a long one needs its own pool.
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    types: {
      getTypeParser: ((oid: number, format?: 'text' | 'binary') => {
        if (oid !== BIGINT) return pg.types.getTypeParser(oid, format as 'text');
        return (value: string) => {
          const n = Number(value);
          if (!Number.isSafeInteger(n)) throw new Error(`bigint ${value} is too large for a JavaScript number`);
          return n;
        };
      }) as typeof pg.types.getTypeParser,
    },
  });
  pool.on('error', (error) => log(describeError('an idle database connection failed; the pool will reconnect', error)));
  // While a connection is checked out (a transaction), the pool is not listening to it. If it closes between
  // two queries it emits 'error', which with no listener would crash the process. The next query fails and
  // reports it, so this listener has nothing to do.
  pool.on('connect', (client) => client.on('error', () => {}));
  return pool;
}

export const createDb = (pool: pg.Pool): Kysely<Database> => new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });

const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

/** Each `NNNN_name.sql` file in the folder is one migration, run in name order (Kysely sorts them) inside one transaction. */
const sqlFiles = (dir: string): MigrationProvider => ({
  getMigrations: async () => {
    const migrations: Record<string, Migration> = {};
    for (const file of readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f))) {
      const text = readFileSync(join(dir, file), 'utf8');
      migrations[file.slice(0, -'.sql'.length)] = { up: async (db) => void (await sql.raw(text).execute(db)) };
    }
    return migrations;
  },
});

/** Applies the migrations that have not run yet and returns their names. Safe to run again, and safe from two servers at once (Kysely takes a lock). */
export async function migrate(db: Kysely<Database>, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  const { error, results } = await new Migrator({ db, provider: sqlFiles(dir) }).migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error(String(error));
  return (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName);
}
