import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { MAX_CONTRACT_BYTES } from '@stackkora/engine';

export type Io = { out: (line: string) => void; err: (line: string) => void };

export class CannotRead extends Error {}

/** Reads at most one byte more than the limit, and only from a regular file (not a device or pipe). */
export function readLimited(path: string): Uint8Array {
  let fd: number;
  try {
    // O_NONBLOCK so that opening a pipe cannot hang.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const why = code === 'ENOENT' ? 'no such file' : code === 'EACCES' || code === 'EPERM' ? 'permission denied' : `error ${code ?? 'unknown'}`;
    throw new CannotRead(`Cannot read ${JSON.stringify(path)}: ${why}.`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new CannotRead(`Cannot read ${JSON.stringify(path)}: it is not a regular file.`);
    const buffer = Buffer.alloc(MAX_CONTRACT_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
    }
    return buffer.subarray(0, length);
  } catch (error) {
    if (error instanceof CannotRead) throw error;
    throw new CannotRead(`Cannot read ${JSON.stringify(path)}: error ${(error as NodeJS.ErrnoException).code ?? 'unknown'}.`);
  } finally {
    closeSync(fd);
  }
}

