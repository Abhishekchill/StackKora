import { defineConfig } from 'vitest/config';

// A test that waits forever fails after 10 seconds. A loop that blocks the thread cannot be stopped
// by this: such a test must run the code in a child process with its own timeout (names.test.ts).
export default defineConfig({
  test: { testTimeout: 10_000, hookTimeout: 10_000 },
});
