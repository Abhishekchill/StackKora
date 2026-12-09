import { RULE_NAMES, parseContractText } from '@stackkora/engine';
import { BACKTEST_USAGE, realDeps, runBacktest, type Deps } from './backtest.ts';
import { DOCTOR_USAGE, runDoctor } from './doctor.ts';
import { readLimited, type Io } from './contractFile.ts';

export type { Io };

const USAGE = [
  'Usage: stackkora validate <file>',
  '',
  'Checks a StackKora contract file (.github/stackkora.yml) and lists every problem.',
  'Exit codes: 0 valid, 1 not valid, 2 could not run (bad usage or unreadable file).',
  '',
  ...BACKTEST_USAGE,
  '',
  ...DOCTOR_USAGE,
];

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
    io.err('stackkora backtest reads from GitHub, so it must be started through main().');
    return 2;
  }
  if (command === 'doctor') {
    io.err('stackkora doctor reads from GitHub, so it must be started through main().');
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

/** The whole command line, including `backtest` and `doctor`, which talks to GitHub and so cannot be synchronous. */
export async function main(argv: readonly string[], io: Io, deps: Deps = realDeps()): Promise<number> {
  if (argv[0] === 'backtest') return runBacktest(argv.slice(1), io, deps);
  if (argv[0] === 'doctor') return runDoctor(argv.slice(1), io, deps);
  return run(argv, io);
}
