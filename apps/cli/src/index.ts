import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { MAX_CONTRACT_BYTES, RULE_NAMES, parseContractText } from '@stackkora/engine';

export type Io = { out: (line: string) => void; err: (line: string) => void };

const USAGE = [
  'Usage: stackkora validate <file>',
  '',
  'Checks a StackKora contract file (.github/stackkora.yml) and lists every problem.',
  'Exit codes: 0 valid, 1 not valid, 2 could not run (bad usage or unreadable file).',
];

class CannotRead extends Error {}

/** Reads at most one byte more than the limit, and only from a regular file (not a device or pipe). */
function readLimited(path: string): Uint8Array {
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

function validate(path: string, io: Io): number {
  let bytes: Uint8Array;
  try {
    bytes = readLimited(path);
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }

  const result = parseContractText(bytes);
  if (!result.ok) {
    io.err(`${path} is not valid:`);
    for (const problem of result.errors) io.err(`  - ${problem}`);
    return 1;
  }

  const { contract } = result;
  const on = RULE_NAMES.filter((name) => contract.rules[name] !== null);
  const off = RULE_NAMES.filter((name) => contract.rules[name] === null);
  io.out(`${path} is valid.`);
  io.out(`Mode: ${contract.mode}. Review slots: ${contract.review_slots}.`);
  io.out(`Rules on: ${on.join(', ') || 'none'}`);
  if (off.length > 0) io.out(`Rules off: ${off.join(', ')}`);
  return 0;
}

/** Runs the command line and returns the exit code. */
export function run(argv: readonly string[], io: Io): number {
  const [command, ...rest] = argv;

  if (command === undefined) {
    USAGE.forEach(io.err);
    return 2;
  }
  if (command === '--help' || command === '-h' || command === 'help') {
    USAGE.forEach(io.out);
    return 0;
  }
  if (command === 'backtest') {
    io.err('stackkora backtest is not available yet.');
    return 2;
  }
  if (command !== 'validate') {
    io.err(`Unknown command ${JSON.stringify(command)}. Run "stackkora --help".`);
    return 2;
  }

  const unknownOption = rest.find((arg) => arg.startsWith('-'));
  if (unknownOption !== undefined) {
    io.err(`Unknown option ${JSON.stringify(unknownOption)}. Run "stackkora --help".`);
    return 2;
  }
  if (rest.length === 0) {
    io.err('stackkora validate needs a file. Run "stackkora --help".');
    return 2;
  }
  if (rest.length > 1) {
    io.err('stackkora validate takes one file at a time.');
    return 2;
  }
  return validate(rest[0] as string, io);
}
