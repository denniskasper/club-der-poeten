import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { globalSetup: '@cdp/werkzeug/vitest', testTimeout: 60_000 },
});
