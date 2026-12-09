import { z } from 'zod';
import { quote } from './quote.ts';

const SUPPORTED_VERSION = 1;

// The app id of GitHub Actions. A plain check name in the contract means "from GitHub Actions".
const GITHUB_ACTIONS_APP_ID = 15368;

const MAX_PATTERNS = 50;
const MAX_PATTERN_LENGTH = 200;

const hasControlCharacter = (s: string) => [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** A string of 1 to `max` characters on one line. */
const text = (max: number, message: string) =>
  z.custom<string>(
    (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !hasControlCharacter(v),
    { error: message },
  );

const whole = (min: number, max: number) =>
  z.custom<number>((v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max, {
    error: `must be a whole number from ${min} to ${max}.`,
  });

/**
 * Why a path pattern is not allowed, or null. Only "*" and "**" are special, and
 * "**" must be a whole folder name. There are no regular expressions.
 */
function patternProblem(p: string, plainFile = false): string | null {
  if (p === '') return 'must not be empty.';
  if (p.length > MAX_PATTERN_LENGTH) return `must be at most ${MAX_PATTERN_LENGTH} characters.`;
  if (hasControlCharacter(p)) return 'must not contain control characters.';
  if (p.includes('\\')) return 'must not contain "\\".';
  if (p.startsWith('/')) return 'must not start with "/".';
  const parts = p.split('/');
  if (parts.includes('..')) return 'must not contain "..".';
  if (parts.some((s) => s.includes('**') && s !== '**')) return '"**" must only be used as a whole folder name.';
  if (plainFile && (p.includes('*') || p.endsWith('/'))) return 'must be the path of one file.';
  return null;
}

const path = (plainFile = false) =>
  z
    .string({ error: 'must be a path pattern.' })
    .superRefine((value, ctx) => {
      const problem = patternProblem(value, plainFile);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    });

const patterns = (notAList: string) =>
  z.array(path(), { error: notAList }).max(MAX_PATTERNS, { error: `at most ${MAX_PATTERNS} patterns.` });

const fresh = <T>(items: readonly T[]) => () => [...items];

/**
 * A rule can be switched "off" (or false), "on" (or true, meaning its defaults),
 * or given settings. An empty value is an error, not a silent "off". The result
 * is null when the rule is off.
 */
function rule<T extends z.ZodType>(
  inner: T,
  whenMissing: unknown,
  shorthand: (v: unknown) => unknown = (v) => v,
): z.ZodType<z.output<T> | null> {
  const off = (v: unknown) => v === 'off' || v === false;
  const on = (v: unknown) => v === 'on' || v === true;
  // preprocess types its output as unknown, so the type is restored here.
  return z.preprocess(
    (v) => (v === undefined ? whenMissing : off(v) ? null : on(v) ? {} : v === null ? undefined : shorthand(v)),
    inner.nullable(),
  ) as unknown as z.ZodType<z.output<T> | null>;
}

const settings = <S extends z.ZodRawShape>(shape: S) =>
  z.strictObject(shape, { error: 'must be "on", "off" or a list of settings.' });

const DEFAULT_TEST_PATHS = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/*_test.*',
  '**/test_*.py',
  '**/test/**',
  '**/tests/**',
  '**/__tests__/**',
] as const;

// Documentation, markdown and lockfiles do not make a PR big.
const DEFAULT_SIZE_IGNORE = ['docs/**', '**/*.md', '**/*.lock', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/pnpm-lock.yaml', '**/go.sum'] as const;

// Documentation, dotfiles and config are not source code, so they need no tests.
const DEFAULT_TESTS_IGNORE = [
  '**/*.md', 'docs/**', '**/.*', '**/.*/**', '**/*.json', '**/*.yml', '**/*.yaml', '**/*.toml', '**/*.lock', '**/LICENSE*',
] as const;

const whenPaths = () =>
  patterns('must be a list of path patterns.').min(1, { error: 'needs at least one pattern.' }).nullable().default(null);

// A Conventional Commit type such as "feat": letters, digits, "-" and "_", at most 30.
const titlePrefix = z.custom<string>(
  (v) => typeof v === 'string' && v.length >= 1 && v.length <= 30 && [...v].every((c) => /[A-Za-z0-9_-]/.test(c)),
  { error: 'must be a type of 1 to 30 letters, digits, "-" or "_", such as "feat".' },
);
const titlePrefixes = () =>
  z.array(titlePrefix, { error: 'must be a list of title prefixes.' }).min(1, { error: 'needs at least one prefix.' }).max(20, { error: 'has at most 20 prefixes.' }).nullable().default(null);

// "*" in a check name stands for any run of characters, because CI names change with version upgrades.
const checkName = text(100, 'must be a check name of 1 to 100 characters on one line.').refine((v) => [...v].some((c) => c !== '*'), {
  error: 'must not be only "*", which would match every check.',
});

const login = z.custom<string>(
  (v) => typeof v === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?(?:\[bot\])?$/.test(v),
  { error: 'must be a GitHub user name, such as "octocat".' },
);

// A check is a GitHub check run (matched by name and app id) or, with `status: true`, a commit
// status (matched by context name and creator). A status check has no app id.
const checkShape = z
  .strictObject(
    {
      name: checkName,
      app_id: whole(1, 2_147_483_647).nullable().default(GITHUB_ACTIONS_APP_ID),
      status: z.boolean({ error: 'must be true or false.' }).default(false),
      creators: z
        .array(login, { error: 'must be a list of user names.' })
        .min(1, { error: 'needs at least one user name.' })
        .max(20, { error: 'has at most 20 user names.' })
        .nullable()
        .default(null),
      when_paths: whenPaths(),
    },
    { error: 'must be a check name, or "name" with an "app_id" (or "status: true") and optional "when_paths".' },
  )
  .refine((v) => !(v.status && v.app_id !== null), { error: 'a status check ("status: true") has no "app_id".' })
  .refine((v) => v.status || v.app_id !== null, { error: 'a check run needs an "app_id" (or set "status: true" for a commit status).' })
  .refine((v) => v.status || v.creators === null, { error: '"creators" can only be set on a status check ("status: true").' });

const requiredCheck = z.preprocess((v) => {
  if (typeof v === 'string') return { name: v };
  const isObject = typeof v === 'object' && v !== null && !Array.isArray(v);
  return isObject && (v as { status?: unknown }).status === true && !('app_id' in v) ? { ...v, app_id: null } : v;
}, checkShape) as unknown as z.ZodType<z.output<typeof checkShape>>;

const contractSchema = z.strictObject({
  version: z.literal(SUPPORTED_VERSION, { error: `must be the number ${SUPPORTED_VERSION}.` }),
  mode: z.enum(['observe', 'enforce'], { error: 'must be "observe" or "enforce".' }).default('observe'),
  review_slots: whole(1, 100).default(5),
  exempt: z
    .strictObject({
      merged_prs: whole(1, 1000).nullable().default(null),
      users: z
        .array(login, { error: 'must be a list of user names.' })
        .max(500, { error: 'at most 500 names.' })
        .default(fresh([])),
      vouched_file: path(true).nullable().default(null),
    })
    .prefault({}),
  rules: z
    .strictObject({
      accepted_issue: rule(
        settings({
          label: text(50, 'must be a label name of 1 to 50 characters.').default('accepted'),
          // An issue is needed only for a big PR (min_changed_lines) or one touching these paths; null means always.
          required_when: z
            .strictObject(
              { min_changed_lines: whole(1, 100_000).nullable().default(null), paths: whenPaths(), title_prefixes: titlePrefixes() },
              { error: 'must have "min_changed_lines", "paths" and/or "title_prefixes".' },
            )
            .refine((v) => v.min_changed_lines !== null || v.paths !== null || v.title_prefixes !== null, {
              error: 'needs "min_changed_lines", "paths" or "title_prefixes".',
            })
            .nullable()
            .default(null),
        }),
        {},
      ),
      size: rule(
        settings({
          max_files: whole(1, 100_000).default(20),
          max_lines: whole(1, 100_000).default(600),
          ignore: patterns('must be a list of path patterns.').default(fresh(DEFAULT_SIZE_IGNORE)),
        }),
        {},
      ),
      protected_paths: rule(patterns('must be "off" or a list of path patterns.'), ['.github/workflows/**']),
      // A plain list is shorthand for { checks: [...] }.
      required_checks: rule(
        z.strictObject(
          {
            checks: z
              .array(requiredCheck, { error: 'must be a list of checks.' })
              .max(30, { error: 'at most 30 checks.' })
              .default(fresh([])),
            allow_skipped: z.boolean({ error: 'must be true or false.' }).default(false),
            when_paths: whenPaths(),
          },
          { error: 'must be "off", a list of checks, or settings with "checks" and "allow_skipped".' },
        ),
        {},
        (v) => (Array.isArray(v) ? { checks: v } : v),
      ),
      tests_changed: rule(
        settings({
          test_paths: patterns('must be a list of path patterns.')
            .min(1, { error: 'needs at least one pattern.' })
            .default(fresh(DEFAULT_TEST_PATHS)),
          ignore_paths: patterns('must be a list of path patterns.').default(fresh(DEFAULT_TESTS_IGNORE)),
          source_paths: patterns('must be a list of path patterns.').min(1, { error: 'needs at least one pattern.' }).nullable().default(null),
        }),
        null,
      ),
      ai_disclosure: rule(settings({ marker: text(100, 'must be 1 to 100 characters on one line.').default('AI use:') }), null),
      competing_pr: rule(z.literal('warn', { error: 'must be "warn" or "off".' }), 'warn'),
    })
    .prefault({} as never),
});

/** `hold`: a failure holds the PR. `warn`: the reason is only shown as a warning. */
export type Level = 'hold' | 'warn';
export type Levels = Record<'accepted_issue' | 'size' | 'protected_paths' | 'required_checks' | 'tests_changed' | 'ai_disclosure' | 'competing_pr', Level>;

export type Contract = z.output<typeof contractSchema> & { levels: Levels };

const LEVELED = ['accepted_issue', 'size', 'protected_paths', 'required_checks', 'tests_changed', 'ai_disclosure'] as const;
/** Every rule holds unless it says otherwise, except tests_changed, which warns: it is the least precise rule. */
const DEFAULT_LEVELS: Levels = { accepted_issue: 'hold', size: 'hold', protected_paths: 'hold', required_checks: 'hold', tests_changed: 'warn', ai_disclosure: 'hold', competing_pr: 'warn' };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * `level` is written inside a rule's settings (`rules.size.level: warn`) but is not a setting of the
 * rule, so it is taken out here and kept in `levels`. A protected_paths list can also be written
 * as `{ paths, level }`.
 */
function takeLevels(input: Record<string, unknown>): { input: Record<string, unknown>; levels: Levels; errors: string[] } {
  const levels: Levels = { ...DEFAULT_LEVELS };
  const errors: string[] = [];
  if (!isObject(input['rules'])) return { input, levels, errors };
  const rules: Record<string, unknown> = { ...input['rules'] };
  const competing = rules['competing_pr'];
  if (isObject(competing) && 'level' in competing) {
    errors.push('rules.competing_pr.level: not available, because competing_pr only ever warns.');
    delete rules['competing_pr'];
  }
  for (const name of LEVELED) {
    const value = rules[name];
    if (!isObject(value) || !('level' in value)) continue;
    const { level, ...rest } = value;
    if (level === 'hold' || level === 'warn') levels[name] = level;
    else errors.push(`rules.${name}.level: must be "hold" or "warn".`);
    if (name === 'protected_paths') {
      const keys = Object.keys(rest);
      if (keys.length === 0) rules[name] = undefined;
      else rules[name] = 'paths' in rest && keys.length === 1 ? rest['paths'] : rest;
    } else rules[name] = rest;
  }
  return { input: { ...input, rules }, levels, errors };
}

export type ContractResult = { ok: true; contract: Contract } | { ok: false; errors: string[] };

/**
 * Checks a contract that was already read from YAML. Reports every problem in
 * plain words, each starting with where it is, such as "rules.size.max_files: ...".
 */
export function parseContract(input: unknown): ContractResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['The contract must be a set of settings, such as "version: 1".'] };
  }
  const { version } = input as { version?: unknown };
  if (typeof version === 'number' && Number.isInteger(version) && version > SUPPORTED_VERSION) {
    return {
      ok: false,
      errors: [
        `This file uses contract version ${version}, but this StackKora supports version ${SUPPORTED_VERSION}. Update StackKora or use version ${SUPPORTED_VERSION}.`,
      ],
    };
  }
  const taken = takeLevels(input as Record<string, unknown>);
  const result = contractSchema.safeParse(taken.input);
  if (result.success && taken.errors.length === 0) return { ok: true, contract: { ...result.data, levels: taken.levels } };
  const schemaErrors = result.success
    ? []
    : result.error.issues.map((issue) => {
        const where = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        const what = issue.code === 'unrecognized_keys' ? `Unknown setting ${issue.keys.map(quote).join(', ')}.` : issue.message;
        return where + what;
      });
  return { ok: false, errors: [...taken.errors, ...schemaErrors] };
}
