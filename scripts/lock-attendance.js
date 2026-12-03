// Run on a schedule (e.g. hourly cron): locks submitted attendance sessions older than each school's autoLockAfterHours.
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { lockExpiredSessions } from '../src/modules/attendance/service.js';

await connectDatabase();
console.log(`locked ${await lockExpiredSessions()} session(s)`);
await disconnectDatabase();
