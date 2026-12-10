import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { createPrivateKey, type KeyObject } from 'node:crypto';

/** Names the problem and the path. Never the contents of the file. */
export class AppKeyError extends Error {}

const MIN_BITS = 2048;

/**
 * Reads the GitHub App's private key from the file at `path` (APP_KEY_PATH), or throws.
 *
 * The file must exist, be a regular file, and be private: no access at all for group or others
 * (mode 600 or 400). The key must be an RSA private key of at least 2048 bits.
 * The file is opened once and checked on that same handle, so it cannot be swapped between the check and
 * the read. The key is returned as a `KeyObject`, never as text.
 */
export function loadAppKey(path: string): KeyObject {
  const fail = (problem: string): never => {
    throw new AppKeyError(`APP_KEY_PATH ${problem}`);
  };
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return fail(code === 'ENOENT' ? `has no file at ${path}` : code === 'EACCES' ? `file ${path} cannot be read by this user` : `file ${path} cannot be opened`);
  }
  let pem: string;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return fail(`${path} is not a file`);
    // Windows has no such modes; the server runs on Linux and macOS.
    if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
      return fail(`file ${path} is readable by other users (mode ${(stat.mode & 0o777).toString(8)}); run: chmod 600 ${path}`);
    }
    pem = readFileSync(fd, 'utf8');
  } catch (error) {
    if (error instanceof AppKeyError) throw error;
    return fail(`file ${path} cannot be read`);
  } finally {
    closeSync(fd);
  }

  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    // The reason from the crypto library is left out on purpose.
    return fail(`file ${path} does not contain a private key in PEM form`);
  }
  if (key.asymmetricKeyType !== 'rsa') return fail(`file ${path} is not an RSA key (GitHub App keys are RSA)`);
  if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < MIN_BITS) return fail(`file ${path} holds an RSA key shorter than ${MIN_BITS} bits`);
  return key;
}
