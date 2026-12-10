import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['**/dist/', '**/coverage/']),
  js.configs.recommended,
  tseslint.configs.strict,
  {
    // A test that indexes into a result it just checked has nothing better to do than assert it exists.
    files: ['**/*.test.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    // The engine gets facts as input: no packages (except zod and yaml), Node APIs, network or clock.
    // ponytail: catches mistakes, not deliberate evasion (e.g. dynamic import()).
    files: ['packages/engine/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '^(?!\\./|\\.\\./|zod$|yaml$)|^\\.\\./\\.\\./' }] },
      ],
      'no-restricted-globals': [
        'error',
        'Date',
        'fetch',
        'globalThis',
        'performance',
        'process',
        'setInterval',
        'setTimeout',
        'WebSocket',
      ],
    },
  },
);
