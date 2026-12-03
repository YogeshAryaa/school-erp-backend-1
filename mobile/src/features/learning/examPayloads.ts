export const MARK_STATUSES = ['present', 'absent', 'exempt'] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];
export type MarkEntry = { status: MarkStatus; marks?: string };

/** Returns a message when typed marks are not acceptable for this paper (server re-checks everything). */
export function marksProblem(e: MarkEntry | undefined, maxMarks: number): string | undefined {
  if (!e) return 'Not marked';
  if (e.status !== 'present') return undefined;
  if (e.marks === undefined || e.marks.trim() === '') return 'Enter marks';
  const n = Number(e.marks);
  if (!Number.isFinite(n) || n < 0) return 'Invalid marks';
  if (n > maxMarks) return `Maximum is ${maxMarks}`;
  return undefined;
}

/** Body for PUT /exam-subjects/{id}/marks. Marks are sent only for "present" students. */
export function buildMarksPayload(order: string[], entries: Record<string, MarkEntry | undefined>) {
  return {
    entries: order.filter((id) => entries[id]).map((id) => {
      const e = entries[id] as MarkEntry;
      return e.status === 'present' ? { studentId: id, status: e.status, marks: Number(e.marks) } : { studentId: id, status: e.status };
    }),
  };
}

/** Body for POST /exam-subjects/{id}/review. A "return" needs a note of at least 3 characters. */
export function buildReviewPayload(decision: 'approve' | 'return', note: string): { decision: 'approve' | 'return'; note?: string } {
  const n = note.trim();
  return n ? { decision, note: n.slice(0, 300) } : { decision };
}

export function buildResultCorrection(subjectId: string, status: MarkStatus, marks: string, reason: string) {
  const body: { subjectId: string; status: MarkStatus; marks?: number; reason: string } = { subjectId, status, reason: reason.trim() };
  if (status === 'present' && marks.trim() !== '' && Number.isFinite(Number(marks))) body.marks = Number(marks);
  return body;
}
export const buildDecisionPayload = (note: string): { note?: string } => (note.trim() ? { note: note.trim().slice(0, 300) } : {});
