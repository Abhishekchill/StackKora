// Checks app authentication against the real GitHub, using the sandbox App and repository.
// Prints only what was asked and what GitHub answered: never the key, a token or the app JWT.
//
//   export APP_ID=...  APP_KEY_PATH=/absolute/path/to/key.pem  REPO=owner/sandbox-repo
//   node scripts/live-check-app-auth.ts                 # read-only checks
//   node scripts/live-check-app-auth.ts --write         # also: the write token creates one check run
//   OTHER_REPO=owner/other node scripts/live-check-app-auth.ts --write   # also: a token for REPO is refused on OTHER_REPO
//
// Without --write nothing is created or changed anywhere. With --write, ONE neutral check run is created on
// the latest commit of REPO (a sandbox). Every other "must be refused" request below is built so that it
// could not create anything even if GitHub allowed it (an empty body).
import { loadAppKey } from '../apps/server/src/appKey.ts';
import { GitHubAppAuth, signAppJwt, type FetchLike } from '../packages/github/src/index.ts';

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} first.`);
  return value;
};

const write = process.argv.includes('--write');
const lines: string[] = [];
let failed = 0;
const say = (line: string) => {
  lines.push(line);
  console.log(line);
};
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const appId = env('APP_ID');
const key = loadAppKey(env('APP_KEY_PATH')); // the same checks as the server's start-up: a missing or world-readable key stops here
const repo = env('REPO');

let tokenRequests = 0;
const counting: FetchLike = (url, init) => {
  if (url.includes('/access_tokens')) tokenRequests++;
  return fetch(url, init);
};
const auth = new GitHubAppAuth({ appId, privateKey: key, fetch: counting });

// The installation and repository ids come from GitHub, using the app JWT (not a token).
const jwtGet = async (path: string) => {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { authorization: `Bearer ${signAppJwt(appId, key, Date.now())}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'stackkora-live-check' },
  });
  return { status: response.status, data: (await response.json()) as { id?: number; message?: string } };
};
const installation = await jwtGet(`/repos/${repo}/installation`);
check('the app JWT is accepted by GitHub (the key matches the app id, and the app is installed on the repository)', installation.status === 200, `HTTP ${installation.status}`);
if (installation.status !== 200 || typeof installation.data.id !== 'number') {
  say('Cannot go on: no installation. Check APP_ID, APP_KEY_PATH, REPO, and that the app is installed on REPO.');
  process.exit(1);
}
const installationId = installation.data.id;
const publicRepo = await (await fetch(`https://api.github.com/repos/${repo}`, { headers: { 'user-agent': 'stackkora-live-check' } })).json() as { id?: number; default_branch?: string };
if (typeof publicRepo.id !== 'number') throw new Error('Could not read the repository id (is REPO public?).');
const target = { installationId, repositoryId: publicRepo.id };

const readToken = await auth.token(target, 'read');
check('a read token is issued', readToken.length > 0, `length ${readToken.length}, no whitespace: ${/^[\x21-\x7e]+$/.test(readToken)}`);
await auth.token(target, 'read');
check('a second request for the same token is served from memory', tokenRequests === 1, `${tokenRequests} request(s) to GitHub`);

const status = async (set: 'read' | 'write', path: string, init?: { method?: string; body?: string }, on = target) => (await auth.request(on, set, path, init)).status;

for (const path of [`/repos/${repo}`, `/repos/${repo}/contents/`, `/repos/${repo}/pulls?per_page=1`, `/repos/${repo}/issues?per_page=1`, `/repos/${repo}/actions/runs?per_page=1`]) {
  const code = await status('read', path);
  check(`the read token reads ${path.split('?')[0]?.replace(`/repos/${repo}`, '') || '/'}`, code === 200, `HTTP ${code}`);
}
const commits = (await (await auth.request(target, 'read', `/repos/${repo}/commits?per_page=1`)).json()) as { sha?: string }[];
const sha = commits[0]?.sha;
check('the read token reads the latest commit', typeof sha === 'string');

// Empty bodies: if GitHub allowed these, they still could not create or change anything (they would answer 422).
const refuseCheckRun = await status('read', `/repos/${repo}/check-runs`, { method: 'POST', body: '{}' });
check('the read token is refused when it tries to create a check run', refuseCheckRun === 403, `HTTP ${refuseCheckRun}`);
const refuseContents = await status('read', `/repos/${repo}/contents/stackkora-live-check.txt`, { method: 'PUT', body: '{}' });
check('the read token is refused when it tries to write contents', refuseContents === 403, `HTTP ${refuseContents}`);
const refuseComment = await status('read', `/repos/${repo}/issues/1/comments`, { method: 'POST', body: '{}' });
check('the read token is refused when it tries to comment', refuseComment === 403, `HTTP ${refuseComment}`);

if (write) {
  const writeToken = await auth.token(target, 'write');
  check('a write token is issued, and is a different token', writeToken !== readToken);
  const created = await auth.request(target, 'write', `/repos/${repo}/check-runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'stackkora live check', head_sha: sha, status: 'completed', conclusion: 'neutral', output: { title: 'Live check', summary: 'Created by scripts/live-check-app-auth.ts. Safe to ignore.' } }),
  });
  check('the write token creates a check run', created.status === 201, `HTTP ${created.status}`);
  const other = process.env.OTHER_REPO;
  if (other) {
    const code = await status('write', `/repos/${other}/check-runs`, { method: 'POST', body: '{}' });
    check(`a token for ${repo} is refused on ${other} (403 or 404, not 422)`, code === 403 || code === 404, `HTTP ${code}`);
  } else {
    say('SKIP  cross-repository check (set OTHER_REPO=owner/name, a repository the app is also installed on)');
  }
} else {
  say('SKIP  the write token (run again with --write to create one neutral check run on the sandbox)');
}

const printed = lines.join('\n');
check('nothing printed above contains a token or the key', !printed.includes(readToken) && !printed.includes('PRIVATE KEY'));
say(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
