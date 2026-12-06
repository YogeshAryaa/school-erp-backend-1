import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import '../src/modules/schools/model.js';
import '../src/modules/users/model.js';
import '../src/modules/roles/model.js';
import '../src/modules/roles/assignment.model.js';
import '../src/modules/auth/session.model.js';
import '../src/modules/auth/resetToken.model.js';
import '../src/modules/audit/model.js';

for (const m of ['schools/model', 'schools/settings.model', 'academicSessions/model', 'calendar/model', 'classes/model', 'sections/model', 'subjects/model', 'grading/model', 'locations/model', 'students/model', 'students/pickup.model', 'enrollments/model', 'guardians/model', 'admissions/model', 'documents/model', 'departments/model', 'jobRoles/model', 'staff/model', 'staff/records.model', 'academics/model', 'timetable/model', 'attendance/model', 'examinations/model', 'fees/model', 'payments/model', 'homework/model', 'notifications/model', 'announcements/model', 'hr/model', 'tasks/model', 'transport/model', 'security/model', 'facilities/model', 'library/model', 'payroll/model', 'claims/model', 'workforce/model', 'casework/model', 'exports/model', 'imports/model', 'media/model']) await import(`../src/modules/${m}.js`);
await import('../src/shared/database/counter.js');
await import('../src/shared/database/idempotency.js');
await import('../src/jobs/model.js');
await connectDatabase();
for (const m of Object.values(mongoose.models)) { await m.syncIndexes(); console.log('indexes synced:', m.modelName); }
await disconnectDatabase();
