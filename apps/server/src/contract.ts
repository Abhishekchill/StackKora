import { parseContractText, type Contract } from '@stackkora/engine';
import { readContractFile, readRepository, type ContractFile, type GitHubAppAuth, type Repository } from '@stackkora/github';
import type { Kysely } from 'kysely';
import { retryLostConnection, type Database, type ErrorLog } from './db.ts';

export type ContractState =
  /** Evaluate with `contract`. `problems` is not empty when the file is broken now and this is the last valid one. */
  | { state: 'ready'; contract: Contract; version: string; problems: string[] }
  /** Evaluate nothing: there is no contract, or no version of it was ever valid. Never "all defaults". */
  | { state: 'not-set-up'; problems: string[] }
  /** Evaluate nothing: the repository is private (or does not say it is public). */
  | { state: 'private' };

export type ContractDeps = { db: Kysely<Database>; auth: GitHubAppAuth; log: ErrorLog };

const MAX_ERROR_CHARS = 4000;
const CLEARED = { contract_yaml: null, contract_version: null, contract_error: null, contract_etag: null };

/**
 * Reads the repository's contract again and returns what to evaluate with. Call it before every evaluation.
 * It asks every time whether the repository is still public, then reads the file from the default branch with
 * the stored ETag. If GitHub cannot be read it throws and changes nothing, so the job is retried: a stored
 * copy may be out of date, and missing information is "unknown".
 */
export function refreshContract(deps: ContractDeps, installationId: number, repositoryId: number): Promise<ContractState> {
  // Every step can safely be done twice, so a lost database connection repeats the whole refresh.
  return retryLostConnection(() => refreshOnce(deps, installationId, repositoryId), deps.log);
}

async function refreshOnce({ db, auth, log }: ContractDeps, installationId: number, repositoryId: number): Promise<ContractState> {
  const target = { installationId, repositoryId };
  const repo = await readRepository(auth, target);
  if (repo.isPrivate) {
    await db.updateTable('repositories').set({ ...CLEARED, updated_at: new Date() }).where('id', '=', repositoryId).execute();
    log(`contract: repository ${repositoryId} is private, nothing is read or stored`);
    return { state: 'private' };
  }
  await remember(db, installationId, repositoryId, repo);

  const stored = await db.selectFrom('repositories').select(['contract_etag']).where('id', '=', repositoryId).executeTakeFirstOrThrow();
  const changes = changesFor(await readContractFile(auth, target, repo.fullName, repo.defaultBranch, stored.contract_etag));
  if (changes !== null) {
    await db.updateTable('repositories').set({ ...changes, updated_at: new Date() }).where('id', '=', repositoryId).execute();
    if (changes.contract_error) log(`contract: repository ${repositoryId} has a broken contract (${changes.contract_error.split('\n').length} problem(s))`);
  }

  const row = await db.selectFrom('repositories').select(['contract_yaml', 'contract_version', 'contract_error']).where('id', '=', repositoryId).executeTakeFirstOrThrow();
  const problems = row.contract_error === null ? [] : row.contract_error.split('\n');
  if (row.contract_yaml === null || row.contract_version === null) return { state: 'not-set-up', problems };
  // Checked again: a newer StackKora may be stricter than the one that stored it.
  const parsed = parseContractText(Buffer.from(row.contract_yaml));
  if (!parsed.ok) return { state: 'not-set-up', problems: parsed.errors };
  return { state: 'ready', contract: parsed.contract, version: row.contract_version, problems };
}

/** What to write to the repository row, or null for "nothing changed". */
function changesFor(file: ContractFile) {
  switch (file.kind) {
    case 'unchanged':
      return null;
    case 'missing': // deleting the file turns the repository off
      return CLEARED;
    case 'broken': // the last valid contract stays
      return { contract_error: file.problem, contract_etag: file.etag };
    case 'file': {
      const parsed = parseContractText(file.bytes);
      if (!parsed.ok) return { contract_error: parsed.errors.join('\n').slice(0, MAX_ERROR_CHARS), contract_etag: file.etag };
      return { contract_yaml: Buffer.from(file.bytes).toString('utf8'), contract_version: file.version, contract_error: null, contract_etag: file.etag };
    }
  }
}

/** The installation and repository rows: created the first time, kept up to date after (a rename, a transfer). */
async function remember(db: Kysely<Database>, installationId: number, repositoryId: number, repo: Repository): Promise<void> {
  const account = { account_id: repo.owner.id, account_login: repo.owner.login, account_type: repo.owner.type };
  await db
    .insertInto('installations')
    .values({ id: installationId, ...account, suspended_at: null })
    .onConflict((oc) => oc.column('id').doUpdateSet(account))
    .execute();
  const names = { installation_id: installationId, full_name: repo.fullName, default_branch: repo.defaultBranch };
  await db
    .insertInto('repositories')
    .values({ id: repositoryId, ...names, contract_version: null, contract_error: null })
    .onConflict((oc) => oc.column('id').doUpdateSet(names))
    .execute();
}
