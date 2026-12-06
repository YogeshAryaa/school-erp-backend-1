// One job cycle (scheduled announcements, notification delivery with retries, attendance auto-lock). Run from cron every minute
// if you do not enable the in-process scheduler (JOBS_ENABLED=true). Safe to run concurrently: a lock allows one runner at a time.
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { runDueJobs } from '../src/jobs/runner.js';

await connectDatabase();
console.log(JSON.stringify(await runDueJobs()));
await disconnectDatabase();
