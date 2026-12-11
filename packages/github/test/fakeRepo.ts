import { createHash, generateKeyPairSync } from 'node:crypto';
import { GitHubAppAuth } from '../src/appAuth.ts';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const sha = (text: string) => createHash('sha1').update(text).digest('hex');

export type Entry =
  | { type: 'file'; content: string }
  | { type: 'dir' }
  | { type: 'submodule' }
  /** A symlink to another regular file of the repository: GitHub's contents API shows the target's content. */
  | { type: 'symlink'; target: string }
  /** A symlink to something outside the repository. */
  | { type: 'symlink-out' };

export type FakeRepo = {
  isPrivate: boolean | undefined;
  fullName: string;
  /** `.github/stackkora.yml`, if there is one. */
  file?: Entry | undefined;
  /** `.github` itself: normally a folder. */
  dotGithub: 'dir' | 'symlink' | 'none';
  /** Make one path answer with this status. */
  broken: { path: string; status: number } | null;
  /** The push that happens between reading the file and reading the tree. */
  moveAfterContents: Entry | null;
};

export const TARGET = { installationId: 55, repositoryId: 9 };

/** A pretend GitHub with one repository, and the app authentication pointed at it. */
export function fakeRepo(over: Partial<FakeRepo> = {}) {
  const repo: FakeRepo = { isPrivate: false, fullName: 'octo/sandbox', dotGithub: 'dir', broken: null, moveAfterContents: null, ...over };
  const calls: { url: string; headers: Headers }[] = [];
  const blob = (e: Entry): string => (e.type === 'file' ? sha(e.content) : e.type === 'symlink' ? sha(`link:${e.target}`) : sha(e.type));
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

  const answer = (path: string, headers: Headers): Response => {
    if (repo.broken && path.includes(repo.broken.path)) return json({ message: 'broken' }, repo.broken.status);
    if (path === '/installation/repositories') {
      return json({ total_count: 1, repositories: [{ id: TARGET.repositoryId, full_name: repo.fullName, default_branch: 'main', private: repo.isPrivate, owner: { id: 3, login: 'octo', type: 'Organization' } }] });
    }
    const base = `/repos/${repo.fullName}`;
    if (path === `${base}/contents/.github/stackkora.yml`) {
      const e = repo.file;
      if (e === undefined || repo.dotGithub !== 'dir') return json({ message: 'Not Found' }, 404);
      const shown: Entry = e.type === 'symlink' ? { type: 'file', content: e.target } : e;
      const body =
        shown.type === 'file'
          ? { type: 'file', encoding: 'base64', content: `${Buffer.from(shown.content).toString('base64')}\n`, size: Buffer.byteLength(shown.content), sha: sha(shown.content) }
          : shown.type === 'dir'
            ? [{ name: 'x', type: 'file' }]
            : { type: shown.type === 'symlink-out' ? 'symlink' : 'submodule', size: 0, sha: blob(shown) };
      const etag = `"${sha(JSON.stringify(body))}"`;
      if (repo.moveAfterContents) {
        repo.file = repo.moveAfterContents;
        repo.moveAfterContents = null;
      }
      return headers.get('if-none-match') === etag ? new Response(null, { status: 304 }) : json(body, 200, { etag });
    }
    if (path === `${base}/git/trees/main`) {
      const entry = repo.dotGithub === 'none' ? [] : [{ path: '.github', type: repo.dotGithub === 'dir' ? 'tree' : 'blob', mode: repo.dotGithub === 'dir' ? '040000' : '120000', sha: 'a'.repeat(40) }];
      return json({ tree: [{ path: 'README.md', type: 'blob', mode: '100644', sha: 'b'.repeat(40) }, ...entry] });
    }
    if (path === `${base}/git/trees/${'a'.repeat(40)}`) {
      const e = repo.file;
      const modes = { file: '100644', dir: '040000', submodule: '160000', symlink: '120000', 'symlink-out': '120000' } as const;
      return json({ tree: e === undefined ? [] : [{ path: 'stackkora.yml', mode: modes[e.type], type: e.type === 'dir' ? 'tree' : e.type === 'submodule' ? 'commit' : 'blob', sha: blob(e) }] });
    }
    return json({ message: 'Not Found' }, 404);
  };

  const auth = new GitHubAppAuth({
    appId: '1',
    privateKey,
    now: () => Date.parse('2026-12-11T00:00:00Z'),
    fetch: async (url, init) => {
      if (url.includes('/access_tokens') && repo.broken?.path === '/access_tokens') return json({ message: 'no' }, repo.broken.status);
      if (url.includes('/access_tokens')) return json({ token: 'ghs_TOKENCANARY', expires_at: '2026-12-11T01:00:00Z' }, 201);
      const path = url.slice('https://api.github.com'.length);
      const headers = new Headers(init.headers);
      calls.push({ url: path, headers });
      return answer(path, headers);
    },
  });
  return { repo, calls, auth };
}

export const VALID = 'version: 1\n';
export const VALID_2 = 'version: 1\nreview_slots: 3\n';
export const BROKEN = 'version: 1\nreview_slots: FILE-CANARY\n';
