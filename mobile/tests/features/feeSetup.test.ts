import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { BACKEND, backendAvailable } from '../helpers/backend';
import { MODULES as modules } from '../../src/registry';
import { buildBody, initialValues, validateFields } from '../../src/engine/formData';
import {
  assignCheck, assignFields, assignResultText, assignToBody, categoryFields, generateFields, generateResultText, generateToBody, lateFeeResultText,
  planCheck, planFields, planToBody, planToForm, structureCheck, structureFields, structureLiveNote, structureToBody, structureToForm,
} from '../../src/features/finance/feeSetupLogic';

const url = (rel: string) => pathToFileURL(`${BACKEND}/src/modules/${rel}`).href;
const ID = '507f1f77bcf86cd799439011';
const ID2 = '507f1f77bcf86cd799439012';
const screen = (mod: string, id: string): any => modules.find((m) => m.key === mod)!.screens.find((s) => s.id === id);

const structureValues = () => ({
  academicSessionId: ID, classId: ID2, name: ' Class 5 fees ',
  items: [{ categoryId: ID, name: 'Tuition', amountPaise: '12,000' }, { categoryId: ID2, name: 'Transport', amountPaise: '2500.50' }],
  installments: [{ label: 'Term 1', dueDate: '2026-04-10', percent: '50' }, { label: 'Term 2', dueDate: '2026-10-10', percent: '50' }],
});
const planValues = () => ({
  name: 'Teacher plan', effectiveFrom: '2026-04-01', effectiveUntil: '', overtimeRateMinorPerHour: '150',
  components: [
    { code: 'BASIC', name: 'Basic', type: 'earning', calc: 'basic' },
    { code: 'HRA', name: 'House rent', type: 'earning', calc: 'percent_of_basic', percent: '40' },
    { code: 'TRAVEL', name: 'Travel', type: 'earning', calc: 'fixed', amountMinor: '1,500' },
    { code: 'PF', name: 'Provident fund', type: 'deduction', calc: 'percent_of_basic', percent: '12' },
  ],
});

test('structure form builds a body the backend accepts, in paise and basis points', { skip: !backendAvailable }, async () => {
  const { structureBody, structureUpdate } = await import(url('fees/validation.js'));
  const create = buildBody({ fields: structureFields(true), toBody: structureToBody }, structureValues());
  assert.equal(create.items[0].amountPaise, 1200000);
  assert.equal(create.items[1].amountPaise, 250050);
  assert.deepEqual(create.installments.map((i: any) => i.percentBp), [5000, 5000]);
  assert.ok(!('percent' in create.installments[0]));
  const parsed = structureBody.safeParse(create);
  assert.ok(parsed.success, JSON.stringify((parsed as any).error?.issues));
  const edit = buildBody({ fields: structureFields(false), toBody: structureToBody }, structureValues());
  assert.ok(!('classId' in edit) && !('academicSessionId' in edit));
  const upd = structureUpdate.safeParse(edit);
  assert.ok(upd.success, JSON.stringify((upd as any).error?.issues));
});

test('structure check agrees with the backend installment rules', { skip: !backendAvailable }, async () => {
  const { structureBody } = await import(url('fees/validation.js'));
  const variants: Record<string, (v: any) => void> = {
    ok: () => {},
    sharesShort: (v) => { v.installments[1].percent = '40'; },
    sharesOver: (v) => { v.installments[1].percent = '60'; },
    thirds: (v) => { v.installments = [{ label: 'Part A', dueDate: '2026-04-01', percent: '33.33' }, { label: 'Part B', dueDate: '2026-05-01', percent: '33.33' }, { label: 'Part C', dueDate: '2026-06-01', percent: '33.34' }]; },
    sameDate: (v) => { v.installments[1].dueDate = '2026-04-10'; },
    backwards: (v) => { v.installments[1].dueDate = '2026-01-10'; },
    noInstallments: (v) => { v.installments = []; },
    noItems: (v) => { v.items = []; },
    zeroAmount: (v) => { v.items[0].amountPaise = '0'; },
  };
  for (const [name, mutate] of Object.entries(variants)) {
    const v: any = structureValues();
    mutate(v);
    const local = structureCheck(v) === undefined;
    const body = buildBody({ fields: structureFields(true), toBody: structureToBody }, v);
    const server = structureBody.safeParse(body).success;
    assert.equal(local, server, `${name}: local says ${structureCheck(v)}, server ${server}`);
  }
  assert.match(structureCheck({ ...structureValues(), installments: [{ label: 'A', dueDate: '2026-04-01', percent: '60' }] })!, /60%/);
});

test('structure live note, form round-trip and field validation', () => {
  assert.equal(structureLiveNote({ items: [], installments: [] }), undefined);
  assert.equal(structureLiveNote(structureValues() as any)!.tone, 'success');
  assert.equal(structureLiveNote({ ...structureValues(), installments: [{ percent: '70' }, { percent: '50' }] } as any)!.tone, 'danger');
  assert.equal(structureLiveNote({ ...structureValues(), installments: [{ percent: '30' }] } as any)!.tone, 'neutral');
  const server = {
    name: 'Fees', items: [{ categoryId: ID, name: 'Tuition', amountPaise: 1200000 }],
    installments: [{ label: 'T1', dueDate: '2026-04-10T00:00:00.000Z', percentBp: 3333 }, { label: 'T2', dueDate: '2026-10-10T00:00:00.000Z', percentBp: 6667 }],
  };
  const form: any = structureToForm(server);
  assert.equal(form.items[0].amountPaise, '12000');
  assert.equal(form.installments[0].dueDate, '2026-04-10');
  assert.equal(form.installments[0].percent, '33.33');
  const back = buildBody({ fields: structureFields(false), toBody: structureToBody }, { ...initialValues(structureFields(false), form) });
  assert.deepEqual(back.installments.map((i: any) => i.percentBp), [3333, 6667]);
  assert.equal(back.items[0].amountPaise, 1200000);
  assert.equal(structureCheck(form), undefined);
  const errs = validateFields(structureFields(true), initialValues(structureFields(true), {}));
  assert.ok(errs.name && errs.academicSessionId && errs.classId);
});

test('category form matches the backend', { skip: !backendAvailable }, async () => {
  const { categoryBody, categoryUpdate } = await import(url('fees/validation.js'));
  const create = buildBody({ fields: categoryFields(true) }, { name: ' Tuition ', code: 'TUI', type: 'tuition' });
  assert.ok(categoryBody.safeParse(create).success);
  assert.ok(categoryBody.safeParse(buildBody({ fields: categoryFields(true) }, { name: 'Misc', code: 'MISC' })).success);
  const edit = buildBody({ fields: categoryFields(false) }, { name: 'Tuition fee', type: 'tuition' });
  assert.ok(!('code' in edit));
  assert.ok(categoryUpdate.safeParse(edit).success);
  const bad = validateFields(categoryFields(true), { name: 'X', code: 'a b', type: '' });
  assert.ok(bad.name && bad.code);
  const real = (await import('node:fs')).readFileSync(`${BACKEND}/src/modules/fees/validation.js`, 'utf8');
  const enumText = /catType = z\.enum\(\[([^\]]+)\]/.exec(real)![1];
  const options = (categoryFields(true).find((f) => f.name === 'type') as any).options.map((o: any) => o.value);
  assert.deepEqual(options, [...enumText.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
});

test('assignment form sends exactly one of section or students', { skip: !backendAvailable }, async () => {
  const { assignBody } = await import(url('fees/validation.js'));
  const bySection = buildBody({ fields: assignFields(), toBody: assignToBody }, { feeStructureId: ID, mode: 'section', sectionId: ID2, studentIds: [ID] });
  assert.deepEqual(bySection, { feeStructureId: ID, sectionId: ID2 });
  assert.ok(assignBody.safeParse(bySection).success);
  const byStudents = buildBody({ fields: assignFields(), toBody: assignToBody }, { feeStructureId: ID, mode: 'students', sectionId: ID2, studentIds: [ID, ID2] });
  assert.deepEqual(byStudents, { feeStructureId: ID, studentIds: [ID, ID2] });
  assert.ok(assignBody.safeParse(byStudents).success);
  assert.ok(assignCheck({ mode: 'students', studentIds: [] }));
  assert.ok(assignCheck({ mode: 'students', studentIds: Array(501).fill(ID) }));
  assert.ok(assignCheck({ mode: 'section', sectionId: '' }));
  assert.equal(assignCheck({ mode: 'section', sectionId: ID }), undefined);
  assert.match(assignResultText({ requested: 10, created: 7, alreadyAssigned: 3 }), /7 students; 3 already/);
  assert.match(assignResultText({ requested: 0, created: 0, alreadyAssigned: 0 }), /nothing was assigned/);
  assert.equal(assignResultText({ requested: 1, created: 1, alreadyAssigned: 0 }), 'Assigned to 1 student.');
});

test('invoice generation counts installments from 1 and matches the backend', { skip: !backendAvailable }, async () => {
  const { generateBody } = await import(url('fees/validation.js'));
  const body = buildBody({ fields: generateFields(), toBody: generateToBody }, { feeStructureId: ID, installmentNumber: '1', issueDate: '' });
  assert.deepEqual(body, { feeStructureId: ID, installmentIndex: 0 });
  assert.ok(generateBody.safeParse(body).success);
  const dated = buildBody({ fields: generateFields(), toBody: generateToBody }, { feeStructureId: ID, installmentNumber: '12', issueDate: '2026-04-01' });
  assert.deepEqual(dated, { feeStructureId: ID, installmentIndex: 11, issueDate: '2026-04-01' });
  assert.ok(generateBody.safeParse(dated).success);
  assert.ok(validateFields(generateFields(), { feeStructureId: ID, installmentNumber: '13' }).installmentNumber);
  assert.equal(generateResultText({ created: 3, skipped: 2 }), '3 invoices created; 2 skipped because they already exist.');
  assert.equal(generateResultText({ created: 1, skipped: 0 }), '1 invoice created.');
  assert.match(lateFeeResultText({ applied: 0, enabled: false }), /switched off/);
  assert.match(lateFeeResultText({ applied: 4, enabled: true }), /4 overdue invoices/);
  assert.match(lateFeeResultText({ applied: 0, enabled: true }), /No overdue/);
});

test('salary plan form matches the backend plan rules', { skip: !backendAvailable }, async () => {
  const { planBody, planUpdate } = await import(url('payroll/validation.js'));
  const { PLAN_PROBLEMS } = await import(url('payroll/rules.js'));
  const body = buildBody({ fields: planFields(), toBody: planToBody }, planValues());
  assert.equal(body.overtimeRateMinorPerHour, 15000);
  assert.deepEqual(body.components[0], { code: 'BASIC', name: 'Basic', type: 'earning', calc: 'basic' });
  assert.equal(body.components[1].percentBp, 4000);
  assert.equal(body.components[2].amountMinor, 150000);
  assert.ok(!('percent' in body.components[1]));
  const parsed = planBody.safeParse(body);
  assert.ok(parsed.success, JSON.stringify((parsed as any).error?.issues));
  assert.ok(planUpdate.safeParse(body).success);
  assert.deepEqual(PLAN_PROBLEMS(body.components), []);

  const variants: Record<string, (v: any) => void> = {
    ok: () => {},
    twoBasics: (v) => { v.components[1] = { code: 'B2', name: 'Basic 2', type: 'earning', calc: 'basic' }; },
    noBasic: (v) => { v.components.shift(); },
    basicDeduction: (v) => { v.components[0].type = 'deduction'; },
    dupCode: (v) => { v.components[1].code = 'BASIC'; },
    fixedNoAmount: (v) => { v.components[2].amountMinor = ''; },
    percentNoValue: (v) => { v.components[1].percent = ''; },
    untilBeforeFrom: (v) => { v.effectiveUntil = '2026-01-01'; },
    untilAfterFrom: (v) => { v.effectiveUntil = '2027-03-31'; },
    noComponents: (v) => { v.components = []; },
  };
  for (const [name, mutate] of Object.entries(variants)) {
    const v: any = planValues();
    mutate(v);
    const local = planCheck(v) === undefined;
    const b = buildBody({ fields: planFields(), toBody: planToBody }, v);
    const server = planBody.safeParse(b).success && (!b.components || PLAN_PROBLEMS(b.components).length === 0);
    assert.equal(local, server, `${name}: local says ${planCheck(v)}, server ${server}`);
  }
});

test('salary plan edit form round-trips the stored plan', () => {
  const stored = {
    name: 'Teacher plan', effectiveFrom: '2026-04-01T00:00:00.000Z', overtimeRateMinorPerHour: 15000,
    components: [
      { code: 'BASIC', name: 'Basic', type: 'earning', calc: 'basic' },
      { code: 'HRA', name: 'House rent', type: 'earning', calc: 'percent_of_basic', percentBp: 4000 },
      { code: 'TRAVEL', name: 'Travel', type: 'earning', calc: 'fixed', amountMinor: 150000 },
    ],
  };
  const form = planToForm(stored);
  assert.equal(form.effectiveFrom, '2026-04-01');
  assert.equal(form.components[1].percent, '40');
  assert.equal(form.components[2].amountMinor, '1500');
  const body = buildBody({ fields: planFields(), toBody: planToBody }, initialValues(planFields(), form));
  assert.equal(body.overtimeRateMinorPerHour, 15000);
  assert.deepEqual(body.components.map((c: any) => [c.code, c.percentBp ?? c.amountMinor ?? null]), [['BASIC', null], ['HRA', 4000], ['TRAVEL', 150000]]);
  assert.equal(planCheck(form), undefined);
});

test('setup screens are wired with the right permissions and ids', () => {
  const structures = screen('fees', 'structures');
  assert.equal(structures.create.permission, 'fees.structures.manage');
  assert.equal(structures.detail.edit.when({ status: 'draft' }), true);
  assert.equal(structures.detail.edit.when({ status: 'active' }), false);
  const plans = screen('payroll', 'plans');
  assert.equal(plans.create.permission, 'payroll.salary_plans.manage');
  assert.equal(plans.detail.edit.when({ status: 'retired' }), false);
  assert.equal(screen('fees', 'categories').create.permission, 'fees.categories.manage');
  assert.equal(screen('fees', 'assignments').create.permission, 'fees.assignments.manage');
  assert.deepEqual(screen('fees', 'invoice-jobs').anyPermission, ['fees.invoices.create', 'fees.invoices.adjust']);
  assert.equal(typeof screen('fees', 'assignments').list.enrich, 'function');
});
