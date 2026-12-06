import { School } from './model.js';
export const getSchoolTimezone = async (schoolId) => (await School.findById(schoolId).select('timezone').lean())?.timezone ?? 'Asia/Kolkata';
