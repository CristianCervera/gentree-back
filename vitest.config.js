import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: './tests/globalSetup.js',
    fileParallelism: false,
    env: { NODE_ENV: 'test' },
  },
});
