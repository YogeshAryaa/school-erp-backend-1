/** Pure helpers for the gate pickup screen. */
export type Receiver = { type: 'authorized_pickup'; pickupAuthorizationId: string } | { type: 'guardian'; guardianId: string } | { type: 'other'; personName: string };

export const newEventKey = (): string => `gate_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

/** How the receiver was checked is decided by who they are, not typed by the guard: the app has no OTP step, so it never claims one. */
export const methodFor = (r: Receiver): 'authorized_list_match' | 'guardian_known' | undefined => (r.type === 'authorized_pickup' ? 'authorized_list_match' : r.type === 'guardian' ? 'guardian_known' : undefined);

export function buildReleasePayload(input: { studentId: string; receiver: Receiver; note?: string; eventKey: string }) {
  const { studentId, receiver, eventKey } = input;
  const method = methodFor(receiver);
  const note = (input.note ?? '').trim();
  return { studentId, receiver: receiver.type === 'other' ? { type: 'other' as const, personName: receiver.personName.trim() } : receiver, ...(method ? { method } : {}), ...(note ? { note } : {}), eventKey };
}

export const receiverProblem = (r: Receiver | null): string | undefined => {
  if (!r) return 'Choose who is collecting the child';
  if (r.type === 'other' && r.personName.trim().length < 2) return 'Enter the name of the person at the gate';
  return undefined;
};
