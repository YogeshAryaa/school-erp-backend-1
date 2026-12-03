import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Payment } from '../payments/model.js';
import { payView } from '../payments/service.js';
import { FeeInvoice, FeeConcession } from './model.js';
import { view } from './invoice.service.js';

/** Invoices, payments, concessions and totals for one student. The caller has already authorised access to this student. */
export async function buildFeeAccount(schoolId, student) {
  const tz = await getSchoolTimezone(schoolId); const today = schoolToday(tz);
  const [invoices, payments, concessions] = await Promise.all([
    FeeInvoice.find({ schoolId, studentId: student._id }).sort({ dueDate: 1 }).lean(),
    Payment.find({ schoolId, studentId: student._id }).sort({ createdAt: -1 }).limit(50).select('-history -intendedAllocations').lean(),
    FeeConcession.find({ schoolId, studentId: student._id, status: 'approved' }).lean(),
  ]);
  const live = invoices.filter((x) => x.status === 'issued');
  const billed = live.reduce((a, x) => a + x.totalPaise, 0); const paid = live.reduce((a, x) => a + x.paidPaise, 0);
  const overdue = live.filter((x) => x.dueDate < today && x.totalPaise > x.paidPaise).reduce((a, x) => a + x.totalPaise - x.paidPaise, 0);
  const views = payments.map(payView);
  return { data: { student: { id: student._id, name: `${student.firstName} ${student.lastName}`, admissionNumber: student.admissionNumber },
    totals: { billedPaise: billed, paidPaise: paid, outstandingPaise: billed - paid, overduePaise: overdue, creditPaise: views.reduce((a, p) => a + p.unallocatedPaise, 0) },
    invoices: invoices.map((x) => view(x, today)), payments: views, concessions } };
}
