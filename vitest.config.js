import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    // The integration files each drop and rebuild the whole database in beforeAll, so against a real MongoDB they must run one at a time,
    // and building every index takes longer than the default 10 s hook timeout.
    fileParallelism: !process.env.TEST_MONGODB_URI,
    hookTimeout: process.env.TEST_MONGODB_URI ? 120000 : 10000,
    testTimeout: process.env.TEST_MONGODB_URI ? 60000 : 5000,
    include: ['tests/**/*.test.js', 'src/**/*.test.js'],
    env: {
      NODE_ENV: 'test', AUTH_RATE_LIMIT_MAX: '1000', // the real limiter is covered with its own small limiter in tests/security; integration files log in dozens of times from one address
       JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123', BCRYPT_ROUNDS: '4',
      CORS_ORIGINS: 'http://localhost:5173', DEFAULT_SCHOOL_CODE: 'demo', STORAGE_DIR: './.test-storage', PAYMENT_PROVIDER: 'mock', PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-0123456789', DOC_MAX_MB: '1',
    },
  },
});
