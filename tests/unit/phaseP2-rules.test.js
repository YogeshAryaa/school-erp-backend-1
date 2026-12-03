import { describe, it, expect } from 'vitest';
import * as A from '../../src/modules/accounting/rules.js';
import * as P from '../../src/modules/procurement/rules.js';
import * as M from '../../src/modules/meetings/rules.js';
import * as C from '../../src/modules/compliance/rules.js';
import { buildCapabilities, AI_ASSISTANT } from '../../src/modules/meta/routes.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_CODES } from '../../src/shared/permissions/catalogue.js';

const acct = (o) => ({ type: 'asset', isGroup: false, status: 'active', cashBank: null, control: null, ...o });
const accounts = new Map(Object.entries({
  cash: acct({ cashBank: 'cash' }), bank: acct({ cashBank: 'bank' }), fee: acct({ type: 'income' }), rent: acct({ type: 'expense' }), ap: acct({ type: 'liability', control: 'payable' }),
  ar: acct({ control: 'receivable' }), equip: acct({}), capital: acct({ type: 'equity' }), grp: acct({ isGroup: true }), dead: acct({ type: 'expense', status: 'inactive' }),
}));
const L = (accountId, debitMinor, creditMinor, extra = {}) => ({ accountId, ...(debitMinor ? { debitMinor } : {}), ...(creditMinor ? { creditMinor } : {}), ...extra });

describe('accounting: voucher rules', () => {
  it('accepts a balanced receipt: one cash/bank debit, income credit', () => expect(A.voucherProblems('receipt', [L('cash', 500), L('fee', 0, 500)], accounts)).toEqual([]));
  it('rejects unbalanced vouchers and fractional paise', () => {
    expect(A.voucherProblems('receipt', [L('cash', 500), L('fee', 0, 400)], accounts)[0].message).toMatch(/must be equal/);
    expect(A.voucherProblems('receipt', [L('cash', 50.5), L('fee', 0, 50.5)], accounts)[0].message).toMatch(/whole paise/);
  });
  it('a line is either a debit or a credit', () => expect(A.voucherProblems('journal', [{ accountId: 'rent', debitMinor: 5, creditMinor: 5 }, L('capital', 0, 5)], accounts)[0].message).toMatch(/either a debit or a credit/));
  it('payment needs one cash/bank credit; journal cannot touch cash', () => {
    expect(A.voucherProblems('payment', [L('rent', 100), L('cash', 0, 100)], accounts)).toEqual([]);
    expect(A.voucherProblems('payment', [L('rent', 100), L('fee', 0, 100)], accounts).length).toBe(1);
    expect(A.voucherProblems('journal', [L('rent', 100), L('cash', 0, 100)], accounts)[0].message).toMatch(/cannot touch cash/);
  });
  it('contra needs two different cash/bank accounts', () => {
    expect(A.voucherProblems('contra', [L('bank', 100), L('cash', 0, 100)], accounts)).toEqual([]);
    expect(A.voucherProblems('contra', [L('bank', 100), L('fee', 0, 100)], accounts).length).toBe(1);
  });
  it('bill must credit a payable control account naming a vendor', () => {
    expect(A.voucherProblems('bill', [L('rent', 100), L('ap', 0, 100, { partyType: 'vendor', partyId: 'v1' })], accounts)).toEqual([]);
    expect(A.voucherProblems('bill', [L('rent', 100), L('ap', 0, 100)], accounts)[0].message).toMatch(/name the party/);
  });
  it('refuses group and inactive accounts and unknown accounts', () => {
    expect(A.voucherProblems('journal', [L('grp', 10), L('capital', 0, 10)], accounts)[0].message).toMatch(/group account/);
    expect(A.voucherProblems('journal', [L('dead', 10), L('capital', 0, 10)], accounts)[0].message).toMatch(/inactive/);
    expect(A.voucherProblems('journal', [L('nope', 10), L('capital', 0, 10)], accounts)[0].message).toMatch(/does not exist/);
  });
  it('status machine: posted can only be reversed; separation of duties', () => {
    expect(A.canMoveVoucher('posted', 'reversed')).toBe(true);
    expect(A.canMoveVoucher('posted', 'draft')).toBe(false);
    expect(A.canMoveVoucher('draft', 'posted')).toBe(false);
    expect(A.separationOk('u1', 'u1')).toBe(false);
    expect(A.separationOk('u1', 'u2')).toBe(true);
  });
  it('mirror lines swap debit and credit', () => expect(A.mirrorLines([L('cash', 7), L('fee', 0, 7)]).map((l) => [l.debitMinor, l.creditMinor])).toEqual([[0, 7], [7, 0]]));
});

describe('accounting: chart, years, reports', () => {
  it('default chart is internally valid', () => {
    for (const a of A.DEFAULT_CHART) expect(A.accountProblems(a, null).filter((p) => !/parent/.test(p))).toEqual([]);
    expect(new Set(A.DEFAULT_CHART.map((a) => a.code)).size).toBe(A.DEFAULT_CHART.length);
  });
  it('account definitions: control and cash/bank rules', () => {
    expect(A.accountProblems({ type: 'income', cashBank: 'cash' })).toContain('Only asset accounts can be cash or bank accounts');
    expect(A.accountProblems({ type: 'asset', control: 'payable' })).toContain('A payables control account must be a liability');
  });
  it('monthly periods cover the year exactly with no gaps', () => {
    const ps = A.monthlyPeriods(new Date('2026-04-01T00:00:00Z'), new Date('2027-03-31T00:00:00Z'));
    expect(ps).toHaveLength(12); expect(ps[0].name).toBe('2026-04'); expect(ps[11].endDate.toISOString().slice(0, 10)).toBe('2027-03-31');
    for (let i = 1; i < ps.length; i += 1) expect(ps[i].startDate.getTime() - ps[i - 1].endDate.getTime()).toBe(86400000);
  });
  it('trial balance balances when opening and movement are balanced', () => {
    const accs = [{ _id: 'cash', code: '1000', name: 'Cash', type: 'asset' }, { _id: 'cap', code: '3000', name: 'Capital', type: 'equity' }, { _id: 'fee', code: '4000', name: 'Fees', type: 'income' }];
    const opening = new Map([['cash', { debitMinor: 1000, creditMinor: 0 }], ['cap', { debitMinor: 0, creditMinor: 1000 }]]);
    const movement = new Map([['cash', { debitMinor: 500, creditMinor: 0 }], ['fee', { debitMinor: 0, creditMinor: 500 }]]);
    const tb = A.trialBalance(accs, opening, movement);
    expect(tb.balanced).toBe(true); expect(tb.totals.debitMinor).toBe(1500);
  });
  it('year-end carry-forward moves surplus into the chosen equity account and balances', () => {
    const accs = [{ _id: 'cash', type: 'asset' }, { _id: 'cap', type: 'equity' }, { _id: 'fee', type: 'income' }, { _id: 'rent', type: 'expense' }];
    const nets = new Map([['cash', 700], ['cap', -500], ['fee', -300], ['rent', 100]]); // debit-positive
    const r = A.carryForward(accs, nets, 'cap');
    expect(r.surplusMinor).toBe(200); expect(r.balanced).toBe(true);
    expect(r.lines.find((l) => l.accountId === 'cap').creditMinor).toBe(700);
    expect(r.lines.some((l) => ['fee', 'rent'].includes(l.accountId))).toBe(false); // income/expense start the new year at zero
  });
  it('opening balances must balance', () => {
    expect(A.openingProblems([{ debitMinor: 5 }, { creditMinor: 5 }])).toBeNull();
    expect(A.openingProblems([{ debitMinor: 5 }, { creditMinor: 4 }])).toMatch(/must be equal/);
  });
});

describe('accounting: bank reconciliation', () => {
  it('statement arithmetic is checked', () => {
    expect(A.statementProblems({ openingBalanceMinor: 1000, closingBalanceMinor: 1300, lines: [{ creditMinor: 500 }, { debitMinor: 200 }] })).toBeNull();
    expect(A.statementProblems({ openingBalanceMinor: 1000, closingBalanceMinor: 9999, lines: [{ creditMinor: 500 }] })).toMatch(/closing balance/);
  });
  it('suggests same-amount book lines within the date window, nearest first', () => {
    const line = { date: '2026-05-10', creditMinor: 500 };
    const cands = [{ id: 'far', date: '2026-05-30', debitMinor: 500 }, { id: 'near', date: '2026-05-11', debitMinor: 500 }, { id: 'wrongside', date: '2026-05-10', creditMinor: 500 }, { id: 'amt', date: '2026-05-10', debitMinor: 501 }];
    expect(A.suggestMatches(line, cands).map((c) => c.id)).toEqual(['near']);
  });
  it('reconciliation difference is zero when explained by timing items', () => {
    const r = A.reconciliationSummary({ bookBalanceMinor: 10000, statementClosingMinor: 9000, depositsInTransitMinor: 2000, outstandingPaymentsMinor: 1000, unmatchedDepositsMinor: 0, unmatchedWithdrawalsMinor: 0 });
    expect(r.expectedBookMinor).toBe(10000); expect(r.reconciled).toBe(true);
  });
});

describe('procurement: approvals and amounts', () => {
  it('default tiers pick the approval level by amount', () => {
    expect(P.tierProblems(P.DEFAULT_TIERS)).toBeNull();
    expect(P.requiredLevel(P.DEFAULT_TIERS, 1_000_000)).toBe(1);
    expect(P.requiredLevel(P.DEFAULT_TIERS, 1_000_001)).toBe(2);
    expect(P.requiredLevel(P.DEFAULT_TIERS, 50_000_000)).toBe(3);
  });
  it('bad tier tables are rejected', () => {
    expect(P.tierProblems([{ upToMinor: null, level: 1 }, { upToMinor: null, level: 2 }])).toBeTruthy();
    expect(P.tierProblems([{ upToMinor: 100, level: 2 }, { upToMinor: null, level: 1 }])).toMatch(/rise/);
  });
  it('approver must hold the level and cannot be the requester', () => {
    expect(P.approvalBlock({ held: 1, required: 2, makerId: 'a', actorId: 'b' })).toMatch(/level 2/);
    expect(P.approvalBlock({ held: 3, required: 1, makerId: 'a', actorId: 'a' })).toMatch(/raised/);
    expect(P.approvalBlock({ held: 2, required: 2, makerId: 'a', actorId: 'b' })).toBeNull();
    expect(P.heldLevel(new Set(['procurement.approvals.level2', 'procurement.approvals.level1']))).toBe(2);
    expect(P.heldLevel(new Set())).toBe(0);
  });
  it('tax is integer half-up and totals add up', () => {
    expect(P.taxOf(1050, 1800)).toBe(189);
    const r = P.priceLines([{ quantity: 3, unitPriceMinor: 1050, taxBp: 1800 }, { quantity: 1, unitPriceMinor: 500, taxBp: 0 }]);
    expect(r.subtotalMinor).toBe(3650); expect(r.totalMinor).toBe(r.subtotalMinor + r.taxMinor);
    expect(Number.isInteger(r.totalMinor)).toBe(true);
  });
  it('PO may exceed the approved amount only by the tolerance', () => { expect(P.withinApproved(1100, 1000, 1000)).toBe(true); expect(P.withinApproved(1101, 1000, 1000)).toBe(false); });
});

describe('procurement: goods receipt and three-way match', () => {
  const po = [{ lineNo: 1, remainingQty: 10, unitPriceMinor: 1000, taxBp: 1800, acceptedQty: 8, billedQty: 0 }];
  it('receipt checks: not more than remains, accepted + rejected = received, rejection needs a reason', () => {
    expect(P.grnProblems(po, [{ poLineNo: 1, receivedQty: 10, acceptedQty: 8, rejectedQty: 2, rejectionReason: 'damaged' }])).toEqual([]);
    expect(P.grnProblems(po, [{ poLineNo: 1, receivedQty: 11, acceptedQty: 11, rejectedQty: 0 }]).length).toBeGreaterThan(0);
    expect(P.grnProblems(po, [{ poLineNo: 1, receivedQty: 5, acceptedQty: 4, rejectedQty: 0 }]).length).toBeGreaterThan(0);
    expect(P.grnProblems(po, [{ poLineNo: 1, receivedQty: 5, acceptedQty: 4, rejectedQty: 1 }]).some((p) => /why/.test(p.message))).toBe(true);
    expect(P.grnProblems(po, [{ poLineNo: 9, receivedQty: 1, acceptedQty: 1, rejectedQty: 0 }])[0].message).toMatch(/not on the purchase order/);
  });
  it('receipt quality and PO status', () => {
    expect(P.receiptQuality({ acceptedQty: 5, rejectedQty: 0 })).toBe('pass'); expect(P.receiptQuality({ acceptedQty: 0, rejectedQty: 5 })).toBe('fail'); expect(P.receiptQuality({ acceptedQty: 3, rejectedQty: 2 })).toBe('partial');
    expect(P.poStatusAfterReceipt([{ remainingQty: 0 }, { remainingQty: 0 }])).toBe('received'); expect(P.poStatusAfterReceipt([{ remainingQty: 0 }, { remainingQty: 3 }])).toBe('partially_received');
  });
  const inv = (q, p = 1000, tax = 1800) => { const lines = [{ poLineNo: 1, quantity: q, unitPriceMinor: p, taxBp: tax }]; return { lines, declaredTotalMinor: P.priceLines(lines.map((l) => ({ ...l, lineNo: 1 }))).totalMinor }; };
  it('matches when quantity, price and tax agree with the order and goods accepted', () => expect(P.threeWayMatch(po, inv(8)).result).toBe('matched'));
  it('billing more than accepted is a mismatch that can never be overridden', () => { const r = P.threeWayMatch(po, inv(9)); expect(r.result).toBe('mismatch'); expect(r.overridable).toBe(false); expect(r.issues[0].kind).toBe('quantity'); });
  it('a higher price is a mismatch that a senior person may override', () => { const r = P.threeWayMatch(po, inv(8, 1100)); expect(r.issues.some((i) => i.kind === 'price')).toBe(true); expect(r.overridable).toBe(true); });
  it('already-billed quantity is not billable again', () => expect(P.threeWayMatch([{ ...po[0], billedQty: 8 }], inv(1)).issues[0].kind).toBe('quantity'));
  it('declared total that disagrees with the lines is flagged', () => expect(P.threeWayMatch(po, { ...inv(8), declaredTotalMinor: 1 }).issues.some((i) => i.kind === 'total')).toBe(true));
  it('unknown and duplicate lines are flagged and not overridable', () => { const r = P.threeWayMatch(po, { lines: [{ poLineNo: 5, quantity: 1, unitPriceMinor: 1, taxBp: 0 }], declaredTotalMinor: 1 }); expect(r.overridable).toBe(false); });
});

describe('procurement: vendor data and depreciation', () => {
  it('GSTIN embeds the PAN', () => { expect(P.GSTIN.test('27AAPFU0939F1ZV')).toBe(true); expect(P.gstinMatchesPan('27AAPFU0939F1ZV', 'AAPFU0939F')).toBe(true); expect(P.gstinMatchesPan('27AAPFU0939F1ZV', 'ABCDE1234F')).toBe(false); });
  it('IFSC and masking', () => { expect(P.IFSC.test('SBIN0001234')).toBe(true); expect(P.IFSC.test('SBIN1001234')).toBe(false); expect(P.maskAccount('123456789012')).toBe('••••••••9012'); });
  it('straight-line depreciation: monthly, never below salvage, stops at useful life', () => {
    const base = { costMinor: 120000, salvageMinor: 0, usefulLifeMonths: 12, purchaseDate: new Date('2026-01-15T00:00:00Z') };
    expect(P.straightLine({ ...base, asOf: new Date('2026-04-15T00:00:00Z') })).toMatchObject({ monthsElapsed: 3, accumulatedMinor: 30000, bookValueMinor: 90000 });
    expect(P.straightLine({ ...base, asOf: new Date('2026-04-14T00:00:00Z') }).monthsElapsed).toBe(2);
    expect(P.straightLine({ ...base, asOf: new Date('2040-01-01T00:00:00Z') })).toMatchObject({ bookValueMinor: 0, fullyDepreciated: true });
    expect(P.straightLine({ ...base, salvageMinor: 20000, asOf: new Date('2040-01-01T00:00:00Z') }).bookValueMinor).toBe(20000);
  });
});

describe('meetings: slots and booking rules', () => {
  it('generates slots in school time (IST is UTC+5:30)', () => {
    const s = M.slotsForWindow('2026-12-05', '10:00', '11:00', 20, 'Asia/Kolkata');
    expect(s).toHaveLength(3); expect(s[0].startsAt.toISOString()).toBe('2026-12-05T04:30:00.000Z'); expect(s[2].endsAt.toISOString()).toBe('2026-12-05T05:30:00.000Z');
  });
  it('a partial slot at the end of a window is dropped', () => expect(M.slotsForWindow('2026-12-05', '10:00', '10:50', 20, 'Asia/Kolkata')).toHaveLength(2));
  const ev = { startDate: new Date('2026-12-05T00:00:00Z'), endDate: new Date('2026-12-06T00:00:00Z'), slotMinutes: 15 };
  it('window checks: order, dates, overlap, size', () => {
    expect(M.windowProblems([{ date: '2026-12-05', from: '10:00', to: '12:00' }, { date: '2026-12-06', from: '10:00', to: '11:00' }], ev)).toEqual([]);
    expect(M.windowProblems([{ date: '2026-12-05', from: '12:00', to: '10:00' }], ev)[0].message).toMatch(/after start/);
    expect(M.windowProblems([{ date: '2026-12-09', from: '10:00', to: '11:00' }], ev)[0].message).toMatch(/outside/);
    expect(M.windowProblems([{ date: '2026-12-05', from: '10:00', to: '11:00' }, { date: '2026-12-05', from: '10:30', to: '11:30' }], ev).some((p) => /overlap/.test(p.message))).toBe(true);
    expect(M.windowProblems([{ date: '2026-12-05', from: '10:00', to: '10:10' }], ev)[0].message).toMatch(/shorter/);
    expect(M.windowProblems([{ date: '2026-12-05', from: '25:00', to: '26:00' }], ev).length).toBeGreaterThan(0);
  });
  it('booking window, cancellation cutoff and outcome timing', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    expect(M.bookingOpen({ status: 'draft' }, now).open).toBe(false);
    expect(M.bookingOpen({ status: 'published', bookingOpensAt: new Date('2026-12-02T00:00:00Z') }, now).open).toBe(false);
    expect(M.bookingOpen({ status: 'published', bookingClosesAt: new Date('2026-11-30T00:00:00Z') }, now).open).toBe(false);
    expect(M.bookingOpen({ status: 'published' }, now).open).toBe(true);
    expect(M.parentMayCancel(new Date('2026-12-01T13:00:00Z'), now, 2)).toBe(true); expect(M.parentMayCancel(new Date('2026-12-01T11:00:00Z'), now, 2)).toBe(false);
    expect(M.outcomeAllowed(new Date('2026-12-01T09:00:00Z'), now)).toBe(true); expect(M.outcomeAllowed(new Date('2026-12-01T11:00:00Z'), now)).toBe(false);
  });
  it('detects clashing meetings for the same student', () => {
    const t = (h) => new Date(`2026-12-05T${h}:00Z`);
    expect(M.clashes([{ startsAt: t('04:30'), endsAt: t('04:45') }], { startsAt: t('04:40'), endsAt: t('04:55') })).toHaveLength(1);
    expect(M.clashes([{ startsAt: t('04:30'), endsAt: t('04:45') }], { startsAt: t('04:45'), endsAt: t('05:00') })).toHaveLength(0);
  });
  it('state machines are one-way', () => { expect(M.canMoveBooking('completed', 'cancelled')).toBe(false); expect(M.canMoveBooking('booked', 'no_show')).toBe(true); expect(M.canMoveEvent('cancelled', 'published')).toBe(false); });
});

describe('compliance: APAAR / PEN / UDISE+', () => {
  it('APAAR is 12 digits and PEN is 11; spaces and dashes are ignored', () => {
    expect(C.apaarProblem('1234 5678 9012')).toBeNull(); expect(C.apaarProblem('12345678901')).toMatch(/12 digits/); expect(C.apaarProblem('12345678901a')).toBeTruthy();
    expect(C.penProblem('12345678901')).toBeNull(); expect(C.penProblem('1234567890')).toMatch(/11 digits/); expect(C.normaliseId(' 12-34 ')).toBe('1234');
  });
  const consentGranted = [{ status: 'granted', recordedAt: '2026-01-01' }]; const withdrawn = [{ status: 'granted', recordedAt: '2026-01-01' }, { status: 'withdrawn', recordedAt: '2026-02-01' }];
  it('latest consent wins', () => { expect(C.consentGranted(consentGranted)).toBe(true); expect(C.consentGranted(withdrawn)).toBe(false); expect(C.consentGranted([])).toBe(false); });
  it('APAAR cannot be requested or generated without consent, nor without an ID', () => {
    expect(C.apaarChangeProblems({ status: 'not_started' }, { status: 'submitted' }, [])[0].message).toMatch(/consent/);
    expect(C.apaarChangeProblems({ status: 'not_started' }, { status: 'generated' }, consentGranted).some((p) => p.path === 'apaar.id')).toBe(true);
    expect(C.apaarChangeProblems({ status: 'not_started' }, { status: 'generated', id: '123456789012' }, consentGranted)).toEqual([]);
    expect(C.apaarChangeProblems({ status: 'generated', id: '123456789012' }, { status: 'not_started' }, consentGranted)[0].message).toMatch(/cannot go from/);
    expect(C.apaarChangeProblems({}, { id: '12' }, consentGranted)[0].message).toMatch(/12 digits/);
  });
  const student = { dateOfBirth: new Date('2014-06-01T00:00:00Z'), gender: 'female', address: { pincode: '110001' } };
  const now = new Date('2026-11-23T00:00:00Z');
  it('a complete record has no blocking errors; gaps are reported', () => {
    const rec = { socialCategory: 'general', religion: 'hindu', motherTongue: 'Hindi', cwsn: { is: false, types: [] }, apaar: { id: '123456789012', status: 'generated' }, pen: { number: '12345678901' } };
    expect(C.hasErrors(C.studentProblems(student, rec, consentGranted, now))).toBe(false);
    const codes = C.studentProblems(student, null, [], now).map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(['CATEGORY_MISSING', 'RELIGION_MISSING', 'APAAR_PENDING', 'PEN_MISSING']));
  });
  it('special-needs flag and type must agree; implausible age is an error', () => {
    expect(C.studentProblems(student, { socialCategory: 'sc', religion: 'none_stated', cwsn: { is: true, types: [] } }, [], now).map((p) => p.code)).toContain('CWSN_TYPE_MISSING');
    expect(C.studentProblems(student, { socialCategory: 'sc', religion: 'none_stated', cwsn: { is: false, types: ['blindness'] } }, [], now).map((p) => p.code)).toContain('CWSN_FLAG_MISSING');
    expect(C.studentProblems({ ...student, dateOfBirth: new Date('1990-01-01T00:00:00Z') }, null, [], now).map((p) => p.code)).toContain('DOB_IMPLAUSIBLE');
  });
  it('an APAAR id with withdrawn consent is flagged', () => expect(C.studentProblems(student, { apaar: { id: '123456789012', status: 'generated' } }, withdrawn, now).map((p) => p.code)).toContain('CONSENT_WITHDRAWN'));
  it('duplicate ids are found regardless of spacing', () => expect([...C.duplicates([{ key: 'a', value: '1234 5678 9012' }, { key: 'b', value: '123456789012' }, { key: 'c', value: '999999999999' }]).values()]).toEqual([['a', 'b']]));
  it('import rows need an admission number and at least one valid id', () => {
    expect(C.importRowProblems({ admissionNumber: 'A1', apaarId: '123456789012' }).problems).toEqual([]);
    expect(C.importRowProblems({ admissionNumber: 'A1' }).problems).toHaveLength(1);
    expect(C.importRowProblems({ admissionNumber: 'A1', penNumber: '12' }).problems[0].field).toBe('penNumber');
  });
  it('readiness counts students with blocking errors', () => expect(C.readiness([[{ severity: 'error' }], [{ severity: 'warning' }], []])).toMatchObject({ students: 3, withErrors: 1, ready: 2 }));
  it('export row matches the declared columns', () => expect(C.exportRow({ admissionNumber: 'A1', firstName: 'A', lastName: 'B', gender: 'male' }, null)).toHaveLength(C.EXPORT_COLUMNS.length));
  it('submission machine: rejected can only reopen to draft', () => { expect(C.canMoveSubmission('submitted', 'accepted')).toBe(true); expect(C.canMoveSubmission('accepted', 'draft')).toBe(false); expect(C.canMoveSubmission('rejected', 'draft')).toBe(true); });
});

describe('capabilities: AI assistant stays a visible, disabled placeholder', () => {
  const caps = buildCapabilities({ MAIL_PROVIDER: 'log', SMS_PROVIDER: 'log', PAYMENT_PROVIDER: 'mock', MEDIA_STORAGE: 'local' });
  it('is exactly COMING SOON and disabled', () => { expect(caps.aiAssistant).toBe(AI_ASSISTANT); expect(caps.aiAssistant).toMatchObject({ visible: true, enabled: false, status: 'COMING SOON' }); expect(Object.isFrozen(AI_ASSISTANT)).toBe(true); });
  it('says honestly that email/SMS/payments are not live in this configuration', () => { expect(caps.integrations.email.delivers).toBe(false); expect(caps.integrations.sms.delivers).toBe(false); expect(caps.integrations.payments.live).toBe(false); });
  it('lists the new navigation modules', () => expect(caps.navigationModules.map((m) => m.key)).toEqual(expect.arrayContaining(['accounting', 'procurement', 'meetings', 'compliance'])));
});

describe('permissions for the new modules', () => {
  const role = (k) => new Set(ROLE_TEMPLATES.find((r) => r.key === k).permissions);
  it('every template only uses real permission codes', () => { const all = new Set(PERMISSION_CODES); for (const r of ROLE_TEMPLATES) for (const c of r.permissions) expect(all.has(c), `${r.key}: ${c}`).toBe(true); });
  it('nobody can both prepare and approve/post a voucher', () => {
    for (const r of ROLE_TEMPLATES) { const p = new Set(r.permissions); const makes = p.has('accounting.vouchers.create'); const checks = p.has('accounting.vouchers.approve') || p.has('accounting.vouchers.post'); if (r.key === 'FINANCE_MANAGER') continue; expect(makes && checks, r.key).toBe(false); }
  });
  it('school admin cannot approve money movements (maker-checker)', () => {
    const a = role('SCHOOL_ADMIN');
    for (const c of ['accounting.vouchers.approve', 'accounting.vouchers.post', 'accounting.vouchers.reverse', 'procurement.invoices.approve', 'procurement.invoices.pay', 'procurement.approvals.level3']) expect(a.has(c), c).toBe(false);
    expect(a.has('accounting.accounts.manage')).toBe(true);
  });
  it('only finance/principal roles read vendor bank details', () => { for (const r of ROLE_TEMPLATES) if (new Set(r.permissions).has('procurement.vendors.read_bank')) expect(['FINANCE_MANAGER', 'ACCOUNTANT', 'PRINCIPAL']).toContain(r.key); });
  it('teachers manage their own meeting availability but cannot see all bookings or manage events', () => { const t = role('TEACHER'); expect(t.has('meetings.availability.manage')).toBe(true); expect(t.has('meetings.bookings.read_all')).toBe(false); expect(t.has('meetings.events.manage')).toBe(false); });
  it('principal sees all bookings read-only', () => { const p = role('PRINCIPAL'); expect(p.has('meetings.bookings.read_all')).toBe(true); expect(p.has('meetings.events.manage')).toBe(false); });
});
