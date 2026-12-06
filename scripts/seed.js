// Safe bootstrap: creates the school, default roles, and (once) the first School Admin.
// Usage: BOOTSTRAP_SCHOOL_NAME="..." BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_PASSWORD=... npm run seed
import { env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { School } from '../src/modules/schools/model.js';
import { Role } from '../src/modules/roles/model.js';
import { RoleAssignment } from '../src/modules/roles/assignment.model.js';
import { User } from '../src/modules/users/model.js';
import { ROLE_TEMPLATES } from '../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../src/shared/utils/crypto.js';
import { passwordRule } from '../src/shared/validation/common.js';

await connectDatabase();
const code = env.DEFAULT_SCHOOL_CODE.toLowerCase();
const school = await School.findOneAndUpdate({ code }, { $setOnInsert: { name: process.env.BOOTSTRAP_SCHOOL_NAME || 'Demo School', code } }, { upsert: true, new: true });

for (const t of ROLE_TEMPLATES) {
  // $setOnInsert: never overwrite permissions a school has customised.
  if (process.env.SYNC_ADD_MISSING_PERMISSIONS === 'true') {
    // Opt-in upgrade path: ADD template permissions introduced since seeding; never removes anything.
    await Role.updateOne({ schoolId: school._id, key: t.key }, { $addToSet: { permissions: { $each: t.permissions } } });
  }
  await Role.updateOne({ schoolId: school._id, key: t.key }, { $setOnInsert: { schoolId: school._id, key: t.key, name: t.name, isSystem: true, defaultScope: t.defaultScope, permissions: t.permissions } }, { upsert: true });
}
console.log(`School "${school.name}" (${code}) and ${ROLE_TEMPLATES.length} roles ready.`);

const adminRole = await Role.findOne({ schoolId: school._id, key: 'SCHOOL_ADMIN' });
const existing = await RoleAssignment.exists({ schoolId: school._id, roleId: adminRole._id, revokedAt: null });
const { BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_PASSWORD: password, BOOTSTRAP_ADMIN_NAME: name } = process.env;
if (existing) console.log('A School Admin already exists; skipping admin bootstrap.');
else if (!email || !password) console.log('Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD to create the first administrator.');
else {
  const check = passwordRule.safeParse(password);
  if (!check.success) { console.error('Bootstrap password too weak:', check.error.issues[0].message); process.exitCode = 1; }
  else {
    const user = await User.create({ schoolId: school._id, name: name || 'School Admin', email, passwordHash: await hashPassword(password) });
    await RoleAssignment.create({ schoolId: school._id, userId: user._id, roleId: adminRole._id, scope: { type: 'school' }, grantedBy: user._id });
    console.log(`First School Admin created: ${email}. Change the password after first login.`);
  }
}
await disconnectDatabase();
