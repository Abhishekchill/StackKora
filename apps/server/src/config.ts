import { isAbsolute } from 'node:path';

export type Config = { webhookSecret: string; databaseUrl: string; port: number; appId: string; appKeyPath: string };

/** GitHub accepts any secret; we do not accept a short, guessable one. `openssl rand -hex 32` makes 64 characters. */
export const MIN_SECRET_LENGTH = 32;

/**
 * Reads the settings from the environment, or throws a message naming every problem. The message never
 * contains a value (not the secret, not the database URL, which holds a password).
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  const secret = env.GITHUB_WEBHOOK_SECRET ?? '';
  if (secret.length < MIN_SECRET_LENGTH) problems.push(`GITHUB_WEBHOOK_SECRET must be set, at least ${MIN_SECRET_LENGTH} characters`);
  const databaseUrl = env.DATABASE_URL ?? '';
  if (databaseUrl === '') problems.push('DATABASE_URL must be set');
  const port = env.PORT === undefined || env.PORT === '' ? 3000 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('PORT must be a whole number from 1 to 65535');
  // The app id (a number) or client id (`Iv1.` and letters, digits): the JWT's `iss`.
  const appId = env.APP_ID ?? '';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(appId)) problems.push('APP_ID must be set to the GitHub App id');
  // A path, never the key itself: a pasted key would be echoed back by "file not found" errors.
  const appKeyPath = env.APP_KEY_PATH ?? '';
  if (!isAbsolute(appKeyPath)) problems.push('APP_KEY_PATH must be set to the absolute path of the private key file');
  if (problems.length > 0) throw new Error(problems.join('; '));
  return { webhookSecret: secret, databaseUrl, port, appId, appKeyPath };
}
