// Throwaway: delete this folder once the five assumptions are tested.
// Never print the key or a token.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} first (see docs/EXPERIMENTS.md).`);
  return value;
}

export function appJwt(appId: string, keyPath: string, now = Date.now()): string {
  // A pasted key would otherwise be echoed back in the "file not found" error.
  if (keyPath.includes('PRIVATE KEY')) {
    throw new Error('APP_KEY_PATH must be the path to the .pem file, not the key.');
  }
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const seconds = Math.floor(now / 1000);
  const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: seconds - 60, exp: seconds + 540, iss: appId })}`;
  const signature = createSign('RSA-SHA256').update(body).sign(readFileSync(keyPath), 'base64url');
  return `${body}.${signature}`;
}

/** Calls GitHub. Reports failures by status instead of throwing, as they are results too. */
export async function call(token: string, method: string, path: string, body?: object) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'intake-gate-experiments',
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- throwaway code reading raw replies
  const data: any = text ? JSON.parse(text) : null;
  return { status: response.status, ok: response.ok, data };
}

/** A one-hour token for the test repo only, with the app's granted permissions. */
export async function connect() {
  const repo = env('REPO');
  const [owner, name] = repo.split('/');
  if (!owner || !name) throw new Error('REPO must look like owner/name.');
  const jwt = appJwt(env('APP_ID'), env('APP_KEY_PATH'));

  const installation = await call(jwt, 'GET', `/repos/${repo}/installation`);
  if (!installation.ok) {
    throw new Error(`No installation: ${installation.status} ${installation.data?.message}`);
  }
  const grant = await call(jwt, 'POST', `/app/installations/${installation.data.id}/access_tokens`, {
    repositories: [name],
  });
  if (!grant.ok) throw new Error(`No token: ${grant.status} ${grant.data?.message}`);
  const token: string = grant.data.token;

  return {
    owner,
    name,
    repo,
    permissions: grant.data.permissions as Record<string, string>,
    api: (method: string, path: string, body?: object) => call(token, method, path, body),
  };
}
