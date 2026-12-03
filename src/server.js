import app from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { startScheduler } from './jobs/runner.js';

await connectDatabase();
const server = app.listen(env.PORT, () => logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Server listening'));

const stopJobs = env.jobsEnabled ? startScheduler(env.JOBS_INTERVAL_SEC) : () => {};
if (env.jobsEnabled) logger.info({ everySec: env.JOBS_INTERVAL_SEC }, 'In-process job scheduler enabled');

const shutdown = (signal) => {
  logger.info({ signal }, 'Shutting down');
  stopJobs();
  server.close(async () => { await disconnectDatabase(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
};
['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
process.on('unhandledRejection', (err) => { logger.error({ err }, 'unhandledRejection'); });
