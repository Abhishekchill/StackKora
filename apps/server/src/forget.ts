import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from './db.ts';

/**
 * Deletes what we hold when the app is uninstalled or a repository is taken out of it: the rows cascade, so
 * the stored contract, pull requests and evaluations go too. Evaluations can only be deleted in a
 * transaction that says it is a purge (see the migration's trigger).
 */
const purge = (db: Kysely<Database>, run: (trx: Transaction<Database>) => Promise<unknown>) =>
  db.transaction().execute(async (trx) => {
    await sql`select set_config('stackkora.purge', 'on', true)`.execute(trx);
    await run(trx);
  });

export const forgetInstallation = (db: Kysely<Database>, installationId: number) => purge(db, (trx) => trx.deleteFrom('installations').where('id', '=', installationId).execute());

export async function forgetRepositories(db: Kysely<Database>, repositoryIds: number[]): Promise<void> {
  if (repositoryIds.length === 0) return;
  await purge(db, (trx) => trx.deleteFrom('repositories').where('id', 'in', repositoryIds).execute());
}
