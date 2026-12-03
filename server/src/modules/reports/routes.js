import { Router } from 'express';
import { guard, handler } from '../../shared/http.js';
import { z } from 'zod';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { dateOnly, objectId } from '../../shared/validation/common.js';
import * as s from './service.js';
import * as a from './academic.js';
import { LOW_ATTENDANCE_DEFAULT, MIN_COUNTED_DAYS_DEFAULT } from './rules.js';


export const reportsOverviewRouter = Router();
const r = reportsOverviewRouter;
r.get('/overview', ...guard('reports.read'), handler(({ schoolId, access }) => s.overview(schoolId, access)));
r.get('/students', ...guard('reports.read'), handler(({ schoolId, access }) => s.students(schoolId, access)));
r.get('/staff', ...guard('reports.read'), handler(({ schoolId, access }) => s.staff(schoolId, access)));

const range = (v0) => v0.refine((q) => q.to >= q.from, 'to must not be before from').refine((q) => (q.to - q.from) / 86400000 <= 366, 'Range cannot exceed 366 days');
const summaryQ = range(z.object({ from: dateOnly, to: dateOnly, classId: objectId.optional() }).strict());
const lowQ = range(z.object({ from: dateOnly, to: dateOnly, classId: objectId.optional(), sectionId: objectId.optional(), threshold: z.coerce.number().min(1).max(100).default(LOW_ATTENDANCE_DEFAULT), minDays: z.coerce.number().int().min(1).max(366).default(MIN_COUNTED_DAYS_DEFAULT) }).strict()).refine((q) => !(q.classId && q.sectionId), 'Provide classId or sectionId, not both');
r.get('/attendance/summary', ...guard('reports.read'), v({ query: summaryQ }), handler(({ schoolId, access, query }) => a.attendanceSummary(schoolId, access, query)));
r.get('/attendance/low', ...guard('reports.read'), v({ query: lowQ }), handler(({ schoolId, access, query }) => a.lowAttendance(schoolId, access, query)));
r.get('/exams/:examId/analysis', ...guard('reports.read'), v({ params: z.object({ examId: objectId }).strict() }), handler(({ schoolId, access, params }) => a.examAnalysis(schoolId, access, params.examId)));
