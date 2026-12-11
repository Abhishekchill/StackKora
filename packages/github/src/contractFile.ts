import { MAX_CONTRACT_BYTES } from '@stackkora/engine';
import { AppAuthError, type GitHubAppAuth, type Target } from './appAuth.ts';

/**
 * Reads `.github/stackkora.yml` from a repository's DEFAULT branch, as the app, with the read token.
 *
 * No request here ever carries a `ref` or a pull request's branch, so a pull request cannot change the rules
 * applied to it. Errors say which request failed and with what status, never what a file or a header held.
 */
export class ContractReadError extends Error {}

const PATH = '.github/stackkora.yml';

export type Repository = { fullName: string; defaultBranch: string; isPrivate: boolean; owner: { id: number; login: string; type: 'User' | 'Organization' } };

export type ContractFile =
  | { kind: 'unchanged' }
  | { kind: 'missing' }
  /** Something is at the path, but it is not a contract. `problem` is a plain sentence. */
  | { kind: 'broken'; problem: string; etag: string | null }
  | { kind: 'file'; bytes: Uint8Array; version: string; etag: string | null };

async function call(auth: GitHubAppAuth, target: Target, path: string, headers: Record<string, string> = {}): Promise<{ status: number; etag: string | null; data: unknown }> {
  try {
    const response = await auth.request(target, 'read', path, { headers });
    const data: unknown = response.status === 200 ? await response.json() : undefined;
    return { status: response.status, etag: response.headers.get('etag'), data };
  } catch (error) {
    // AppAuthError messages are safe to repeat; anything else (a network or JSON error) is dropped.
    if (error instanceof AppAuthError) throw error;
    throw new ContractReadError(`could not read ${path} from GitHub`);
  }
}

const refused = (what: string, status: number) => new ContractReadError(`GitHub answered HTTP ${status} when reading ${what}`);
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** The repository the token is for: its name now, and whether it is public. Not saying so counts as private. */
export async function readRepository(auth: GitHubAppAuth, target: Target): Promise<Repository> {
  const { status, data } = await call(auth, target, '/installation/repositories');
  if (status !== 200) throw refused('the repository', status);
  const list = record(data).repositories;
  const found = record(Array.isArray(list) ? list.find((r) => record(r).id === target.repositoryId) : undefined);
  const owner = record(found.owner);
  const { full_name: fullName, default_branch: defaultBranch } = found;
  if (
    typeof fullName !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || fullName.includes('..') ||
    typeof defaultBranch !== 'string' || defaultBranch === '' ||
    typeof owner.id !== 'number' || typeof owner.login !== 'string' || (owner.type !== 'User' && owner.type !== 'Organization')
  ) {
    throw new ContractReadError('GitHub did not describe the repository that was asked for');
  }
  return { fullName, defaultBranch, isPrivate: found.private !== false, owner: { id: owner.id, login: owner.login, type: owner.type } };
}

type TreeEntry = { path?: unknown; mode?: unknown; sha?: unknown };

/** The entries of one folder of the default branch, or null if there is no tree to read (an empty repository). */
async function tree(auth: GitHubAppAuth, target: Target, fullName: string, ref: string): Promise<TreeEntry[] | null> {
  const { status, data } = await call(auth, target, `/repos/${fullName}/git/trees/${ref}`);
  if (status === 404 || status === 409) return null;
  if (status !== 200) throw refused('the file list', status);
  const entries = record(data).tree;
  if (!Array.isArray(entries)) throw new ContractReadError('GitHub did not send a file list');
  return entries as TreeEntry[];
}

/**
 * What is really at the path, from git itself. The contents API reads through a symlink to a file in the
 * repository and shows the target, so only the tree's mode can tell.
 */
async function gitEntry(auth: GitHubAppAuth, target: Target, fullName: string, defaultBranch: string): Promise<{ mode: unknown; sha: unknown } | null> {
  // A branch name may hold "/" and characters that are not allowed in a path as they are.
  const ref = encodeURIComponent(defaultBranch).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  const root = await tree(auth, target, fullName, ref);
  const folder = root?.find((e) => e.path === '.github');
  if (folder === undefined) return null;
  if (folder.mode === '120000') return { mode: folder.mode, sha: folder.sha };
  if (folder.mode !== '040000' || typeof folder.sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(folder.sha)) return null;
  const file = (await tree(auth, target, fullName, folder.sha))?.find((e) => e.path === 'stackkora.yml');
  return file === undefined ? null : { mode: file.mode, sha: file.sha };
}

const SYMLINK = `${PATH} (or its folder) is a symlink. Put the contract in a regular file.`;

export async function readContractFile(auth: GitHubAppAuth, target: Target, fullName: string, defaultBranch: string, etag: string | null): Promise<ContractFile> {
  const answer = await call(auth, target, `/repos/${fullName}/contents/${PATH}`, etag === null ? {} : { 'if-none-match': etag });
  if (answer.status === 304 && etag !== null) return { kind: 'unchanged' };
  if (answer.status !== 200 && answer.status !== 404) throw refused('the contract', answer.status);

  const entry = await gitEntry(auth, target, fullName, defaultBranch);
  const broken = (problem: string): ContractFile => ({ kind: 'broken', problem, etag: answer.etag });
  if (entry?.mode === '120000') return broken(SYMLINK);
  if (answer.status === 404) {
    if (entry !== null) throw new ContractReadError('the contract changed while it was being read; it will be read again');
    return { kind: 'missing' };
  }

  if (Array.isArray(answer.data)) return broken(`${PATH} is a folder, not a file.`);
  const { type, size, content, encoding, sha } = record(answer.data);
  if (type === 'submodule') return broken(`${PATH} is a submodule, not a file.`);
  if (type !== 'file' || typeof size !== 'number' || typeof sha !== 'string') throw new ContractReadError('GitHub did not describe the contract file');
  // The two reads must describe the same file, or a push came between them.
  if (entry === null || entry.sha !== sha) throw new ContractReadError('the contract changed while it was being read; it will be read again');
  if (size > MAX_CONTRACT_BYTES) return broken(`The file is larger than ${MAX_CONTRACT_BYTES / 1024} KiB, which is more than a contract needs.`);
  if (encoding !== 'base64' || typeof content !== 'string') throw new ContractReadError('GitHub did not send the contract file');
  return { kind: 'file', bytes: Buffer.from(content, 'base64'), version: sha, etag: answer.etag };
}
