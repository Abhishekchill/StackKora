// Reads the contract of the sandbox repository the way the server will, and prints what it found.
// Run it again after each change to the contract on GitHub. It writes nothing to GitHub; it keeps what it read
// in the database at DATABASE_URL (a scratch one), so "keep the last valid contract" can be seen between runs.
//
//   createdb stackkora_livecheck
//   export APP_ID=...  APP_KEY_PATH=/absolute/path/to/key.pem  REPO=owner/sandbox-repo
//   export DATABASE_URL=postgres://localhost:5432/stackkora_livecheck
//   node scripts/live-check-contract.ts
//
// Never prints the key, a token or the contract's text.
import { loadAppKey } from '../apps/server/src/appKey.ts';
import { refreshContract } from '../apps/server/src/contract.ts';
import { createDb, createPool, migrate } from '../apps/server/src/db.ts';
import { GitHubAppAuth, signAppJwt, type FetchLike } from '../packages/github/src/index.ts';

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} first.`);
  return value;
};

const appId = env('APP_ID');
const key = loadAppKey(env('APP_KEY_PATH'));
const repo = env('REPO');
const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'stackkora-live-check' };

const installation = (await (await fetch(`https://api.github.com/repos/${repo}/installation`, { headers: { ...headers, authorization: `Bearer ${signAppJwt(appId, key, Date.now())}` } })).json()) as { id?: number };
const found = (await (await fetch(`https://api.github.com/repos/${repo}`, { headers })).json()) as { id?: number };
if (typeof installation.id !== 'number' || typeof found.id !== 'number') throw new Error('Could not find the installation or the repository. Check APP_ID, APP_KEY_PATH and REPO.');

const contractReads: number[] = [];
const watching: FetchLike = async (url, init) => {
  const response = await fetch(url, init);
  if (url.includes('/contents/')) contractReads.push(response.status);
  return response;
};
const db = createDb(createPool(env('DATABASE_URL')));
try {
  await migrate(db);
  const deps = { db, auth: new GitHubAppAuth({ appId, privateKey: key, fetch: watching }), log: (line: string) => console.log(`  log: ${line}`) };
  for (const attempt of ['first', 'second']) {
    const state = await refreshContract(deps, installation.id, found.id);
    console.log(`${attempt} read: HTTP ${contractReads.at(-1) ?? '(the file was not asked for)'}, state "${state.state}"`);
    if (state.state === 'ready') console.log(`  version ${state.version.slice(0, 12)}, review_slots ${state.contract.review_slots}`);
    if (state.state !== 'private') for (const problem of state.problems) console.log(`  problem: ${JSON.stringify(problem)}`);
  }
} finally {
  await db.destroy();
}
