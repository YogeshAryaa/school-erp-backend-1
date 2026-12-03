/** Pure rules for the task screens (kept apart so they can be unit-tested). */
export type TaskItem = { label?: string; required?: boolean; done?: boolean };
export type Task = { _id?: string; id?: string; status?: string; checklist?: TaskItem[]; evidenceRequired?: boolean; requiresVerification?: boolean; assigneeStaffId?: string | null };

export const checklistBody = (index: number, done: boolean) => ({ items: [{ index, done }] });
export const requiredLeft = (t: Task): number => (t.checklist ?? []).filter((c) => c.required !== false && !c.done).length;

/** What the signed-in assignee may do next. The server still enforces every rule. */
export function nextSteps(t: Task, evidenceCount = 0): { claim: boolean; start: boolean; pause: boolean; resume: boolean; complete: boolean; evidence: boolean; completeBlockedBy?: string } {
  const s = t.status ?? '';
  const out = { claim: s === 'open' && !t.assigneeStaffId, start: s === 'open' && !!t.assigneeStaffId, pause: s === 'in_progress', resume: s === 'paused', complete: s === 'in_progress', evidence: s === 'in_progress' || s === 'completed', completeBlockedBy: undefined as string | undefined };
  if (out.complete) {
    const left = requiredLeft(t);
    if (left > 0) out.completeBlockedBy = `${left} required checklist item${left === 1 ? '' : 's'} not done`;
    else if (t.evidenceRequired && evidenceCount === 0) out.completeBlockedBy = 'A photo or file is required as evidence';
  }
  return out;
}

export const weekdayOptions = [{ value: '1', label: 'Monday' }, { value: '2', label: 'Tuesday' }, { value: '3', label: 'Wednesday' }, { value: '4', label: 'Thursday' }, { value: '5', label: 'Friday' }, { value: '6', label: 'Saturday' }, { value: '0', label: 'Sunday' }];

/** Schedule form -> API body: weekdays become numbers and recurrence fields that do not apply are dropped. */
export function scheduleToBody(b: any) {
  const r = { ...(b?.recurrence ?? {}) };
  if (Array.isArray(r.weekdays)) r.weekdays = r.weekdays.map((d: string | number) => Number(d)).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6);
  if (r.freq !== 'weekly') delete r.weekdays;
  if (r.freq !== 'monthly') delete r.dayOfMonth;
  return { ...b, recurrence: r };
}
