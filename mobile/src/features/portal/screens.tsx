import React, { useState } from 'react';
import { View } from 'react-native';
import { api, newIdempotencyKey } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import type { CustomScreenProps } from '../../engine/types';
import { downloadAndShare, openSignedLink, pickFile, buildFormData } from '../../lib/files';
import { formatDate, formatDateTime, formatMoney, getId, humanize, statusTone } from '../../lib/format';
import { useAppNav } from '../../nav/useAppNav';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, KeyValue, ListItem, Loading, Screen, SectionTitle, Stat, StatGrid, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { CERTIFICATE_TYPES, buildBookingPayload, buildCancelPayload, buildCertificateRequest, buildCheckoutPayload, buildHomeworkText, partAmountPaise } from './payloads';
import { launchPayment, paymentsAvailable } from './paymentLauncher';
import { ReceiptPanel } from '../finance/receipt';

const scopeOf = (moduleKey: string) => (moduleKey === 'studentPortal' ? 'student' : 'parent') as 'parent' | 'student';
const baseOf = (moduleKey: string, params: Record<string, string>) => (scopeOf(moduleKey) === 'parent' ? `/portal/parent/children/${params.childId}` : '/portal/student');

type Child = { id: string; name: string; admissionNumber?: string; className?: string | null; sectionName?: string | null; relationship?: string; canViewFees?: boolean; canViewResults?: boolean };

const classLine = (c: { className?: string | null; sectionName?: string | null; admissionNumber?: string }) => [[c.className, c.sectionName].filter(Boolean).join(' '), c.admissionNumber ? `Adm. ${c.admissionNumber}` : ''].filter(Boolean).join(' · ');

// ------------------------------------------------------------------ parent: children + hub
export function ChildrenScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const state = useAsync(async () => (await api.get<{ children: Child[] }>('/portal/parent/children')).data.children ?? [], []);
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length === 0 && !state.error ? (
        <EmptyState icon="people-outline" title="No children linked" message="Your account is not linked to a student yet. Please ask the school office to verify your link." />
      ) : (state.data ?? []).map((c) => (
        <ListItem key={c.id} icon="person-circle-outline" title={c.name} subtitle={classLine(c)} meta={c.relationship ? humanize(c.relationship) : undefined} onPress={() => nav.openScreen(moduleKey, 'child', { childId: c.id })} />
      ))}
    </Screen>
  );
}

type Tile = { id: string; title: string; icon: string; needs?: 'fees' | 'results'; parentOnly?: boolean };
const TILES: Tile[] = [
  { id: 'attendance', title: 'Attendance', icon: 'calendar-outline' },
  { id: 'homework', title: 'Homework', icon: 'document-text-outline' },
  { id: 'timetable', title: 'Timetable', icon: 'time-outline' },
  { id: 'results', title: 'Results', icon: 'ribbon-outline', needs: 'results' },
  { id: 'fees', title: 'Fees', icon: 'cash-outline', needs: 'fees' },
  { id: 'transport', title: 'School bus', icon: 'bus-outline' },
  { id: 'library', title: 'Library', icon: 'book-outline' },
  { id: 'certificates', title: 'Certificates', icon: 'document-outline', parentOnly: true },
  { id: 'meetings', title: 'Teacher meetings', icon: 'chatbubbles-outline', parentOnly: true },
  { id: 'pickup', title: 'Pick-up people', icon: 'people-outline', parentOnly: true },
];

function TileList({ moduleKey, params, child, student }: { moduleKey: string; params: Record<string, string>; child?: Child; student?: boolean }) {
  const nav = useAppNav();
  return (
    <View>
      {TILES.filter((t) => !(student && t.parentOnly)).filter((t) => !(t.needs === 'fees' && child && child.canViewFees === false)).filter((t) => !(t.needs === 'results' && child && child.canViewResults === false)).map((t) => (
        <ListItem key={t.id} icon={t.icon} title={t.title} onPress={() => nav.openScreen(moduleKey, t.id, params)} />
      ))}
    </View>
  );
}

export function ChildHubScreen({ moduleKey, params }: CustomScreenProps) {
  const state = useAsync(async () => {
    const kids = (await api.get<{ children: Child[] }>('/portal/parent/children')).data.children ?? [];
    return kids.find((k) => k.id === params.childId) ?? null;
  }, [params.childId]);
  const child = state.data;
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : child === null ? <EmptyState title="Child not found" message="This child is no longer linked to your account." /> : child ? (
        <View>
          <Card><T variant="h2">{child.name}</T><T tone="muted">{classLine(child)}</T></Card>
          <SectionTitle>Open</SectionTitle>
          <TileList moduleKey={moduleKey} params={params} child={child} />
        </View>
      ) : null}
    </Screen>
  );
}

export function StudentHomeScreen({ moduleKey, params }: CustomScreenProps) {
  const state = useAsync(async () => (await api.get<{ profile: Child & { firstName?: string; lastName?: string } }>('/portal/student/profile')).data.profile, []);
  const p = state.data;
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : p ? <Card><T variant="h2">{[p.firstName, p.lastName].filter(Boolean).join(' ')}</T><T tone="muted">{classLine(p)}</T></Card> : null}
      <SectionTitle>Open</SectionTitle>
      <TileList moduleKey={moduleKey} params={params} student />
    </Screen>
  );
}

// ------------------------------------------------------------------ fees
type Invoice = { _id?: string; id?: string; invoiceNumber?: string; label?: string; dueDate?: string; totalPaise?: number; paidPaise?: number; balancePaise?: number; state?: string };
type PaymentRow = { _id?: string; id?: string; amountPaise?: number; method?: string; displayStatus?: string; status?: string; receiptNumber?: string; capturedAt?: string; createdAt?: string };

export function FeesScreen({ moduleKey, params }: CustomScreenProps) {
  const scope = scopeOf(moduleKey);
  const path = scope === 'parent' ? `${baseOf(moduleKey, params)}/fee-account` : '/portal/student/fees';
  const state = useAsync(async () => (await api.get<{ student?: { name?: string }; totals?: Record<string, number>; invoices?: Invoice[]; payments?: PaymentRow[] }>(path)).data, [path]);
  const [picked, setPicked] = useState<Record<string, string>>({}); // invoiceId -> typed rupees ('' = full balance)
  const [busy, setBusy] = useState(false);
  const [receiptFor, setReceiptFor] = useState('');
  const d = state.data;
  const open = (d?.invoices ?? []).filter((i) => (i.balancePaise ?? 0) > 0 && i.state !== 'void');
  const canPay = scope === 'parent' && paymentsAvailable();

  const toggle = (id: string) => setPicked((p) => { const n = { ...p }; if (id in n) delete n[id]; else n[id] = ''; return n; });
  const pay = async () => {
    const items: { invoiceId: string; amountPaise?: number }[] = [];
    for (const inv of open) {
      const id = getId(inv);
      if (!(id in picked)) continue;
      const r = partAmountPaise(picked[id], inv.balancePaise ?? 0);
      if (r.error) { alertError(new Error(`${inv.invoiceNumber ?? 'Invoice'}: ${r.error}`)); return; }
      items.push({ invoiceId: id, amountPaise: r.paise });
    }
    if (!items.length) { alertInfo('Choose what to pay', 'Tick one or more invoices first.'); return; }
    setBusy(true);
    try {
      const { data } = await api.post<{ paymentId: string; orderId: string; keyId: string; amountPaise: number; currency: string }>(`${baseOf(moduleKey, params)}/payments/checkout`, buildCheckoutPayload(items), { idempotencyKey: newIdempotencyKey() });
      await launchPayment(data, d?.student?.name ?? 'Student');
      // The server (via the payment provider's webhook) is the only authority on whether money arrived.
      await state.reload();
      alertInfo('Payment submitted', 'We will show it as paid once the school receives confirmation from the bank. Pull down to refresh in a moment.');
      setPicked({});
    } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  const t = d?.totals ?? {};
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : d ? (
        <View>
          <StatGrid>
            <Stat label="Total billed" value={formatMoney(t.billedPaise)} />
            <Stat label="Paid" value={formatMoney(t.paidPaise)} tone="success" />
            <Stat label="Outstanding" value={formatMoney(t.outstandingPaise)} tone={(t.outstandingPaise ?? 0) > 0 ? 'warning' : 'neutral'} />
            <Stat label="Overdue" value={formatMoney(t.overduePaise)} tone={(t.overduePaise ?? 0) > 0 ? 'danger' : 'neutral'} />
          </StatGrid>
          {scope === 'parent' && !canPay ? <Card><T variant="caption">Online payment is not enabled in this app. Please pay at the school office; your payment will appear here once the school records it.</T></Card> : null}
          <SectionTitle>Invoices</SectionTitle>
          {(d.invoices ?? []).length === 0 ? <T variant="caption">No invoices yet.</T> : (d.invoices ?? []).map((inv) => {
            const id = getId(inv); const payable = canPay && (inv.balancePaise ?? 0) > 0 && inv.state !== 'void'; const on = id in picked;
            return (
              <Card key={id || inv.invoiceNumber} onPress={payable ? () => toggle(id) : undefined}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <T bold style={{ flex: 1 }}>{inv.label ?? inv.invoiceNumber ?? 'Invoice'}</T>
                  <Badge text={humanize(inv.state ?? '')} tone={statusTone(inv.state)} />
                </View>
                <T variant="caption">{inv.invoiceNumber ?? ''}{inv.dueDate ? ` · due ${formatDate(inv.dueDate)}` : ''}</T>
                <KeyValue label="Total" value={formatMoney(inv.totalPaise)} />
                <KeyValue label="Paid" value={formatMoney(inv.paidPaise)} />
                <KeyValue label="Balance" value={formatMoney(inv.balancePaise)} last={!payable} />
                {payable ? <ChipRow><Chip label={on ? 'Selected to pay' : 'Select to pay'} selected={on} onPress={() => toggle(id)} /></ChipRow> : null}
                {payable && on ? <TextField label="Amount to pay now (₹)" value={picked[id]} onChangeText={(v) => setPicked((p) => ({ ...p, [id]: v }))} keyboardType="numbers-and-punctuation" placeholder={`Full balance ${formatMoney(inv.balancePaise)}`} /> : null}
              </Card>
            );
          })}
          {canPay && open.length ? <Button title="Pay selected online" onPress={pay} loading={busy} disabled={Object.keys(picked).length === 0} /> : null}
          <SectionTitle>Payments</SectionTitle>
          {(d.payments ?? []).length === 0 ? <T variant="caption">No payments recorded.</T> : (d.payments ?? []).map((p) => {
            const id = getId(p); const shown = p.displayStatus ?? p.status;
            return (
              <View key={id}>
              <ListItem title={formatMoney(p.amountPaise)} subtitle={`${humanize(p.method ?? '')}${p.receiptNumber ? ` · ${p.receiptNumber}` : ''}`} meta={formatDateTime(p.capturedAt ?? p.createdAt)} badge={shown ? { text: humanize(shown), tone: statusTone(shown) } : undefined}
                onPress={scope === 'parent' && p.status === 'captured' ? () => setReceiptFor(receiptFor === id ? '' : id) : undefined} />
              {receiptFor === id ? <ReceiptPanel path={`${baseOf(moduleKey, params)}/payments/${id}/receipt`} /> : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </Screen>
  );
}

// ------------------------------------------------------------------ homework
type Hw = { id: string; title: string; description?: string; subject?: string | null; dueAt?: string; maxMarks?: number; dueState?: string; submission?: { state?: string; submittedAt?: string; late?: boolean; feedback?: string | null; marks?: number | null } };
type Doc = { _id?: string; id?: string; originalName?: string; category?: string };

function HomeworkCard({ hw, base, scope, reload }: { hw: Hw; base: string; scope: 'parent' | 'student'; reload: () => void }) {
  const [openIt, setOpenIt] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const res = useAsync(async () => (await api.get<{ resources: Doc[] }>(`${base}/homework/${hw.id}/resources`)).data.resources ?? [], [hw.id], openIt);
  const state = hw.submission?.state ?? 'missing';
  const canSubmit = scope === 'student' && hw.dueState !== 'closed' && state !== 'graded';

  const openDoc = async (docId: string) => { try { const { data } = await api.post<{ url: string }>(`${base}/homework/${hw.id}/resources/${docId}/download-link`); await openSignedLink(data.url); } catch (e) { alertError(e); } };
  const submit = async () => {
    if (!text.trim()) { alertInfo('Write your answer first'); return; }
    setBusy(true);
    try { await api.post(`/portal/student/homework/${hw.id}/submissions`, buildHomeworkText(text)); setText(''); reload(); alertInfo('Submitted'); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const attach = async () => {
    const f = await pickFile('any'); if (!f) return;
    setBusy(true);
    try { await api.upload(`/portal/student/homework/${hw.id}/submission/documents`, buildFormData({}, 'file', f)); alertInfo('File uploaded'); reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  return (
    <Card onPress={() => setOpenIt(!openIt)}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T bold style={{ flex: 1 }}>{hw.title}</T>
        <Badge text={humanize(state)} tone={statusTone(state)} />
      </View>
      <T variant="caption">{[hw.subject, hw.dueAt ? `due ${formatDateTime(hw.dueAt)}` : '', hw.dueState ? humanize(hw.dueState) : ''].filter(Boolean).join(' · ')}</T>
      {openIt ? (
        <View style={{ marginTop: 8 }}>
          {hw.description ? <T>{hw.description}</T> : null}
          {hw.submission?.feedback ? <KeyValue label="Teacher feedback" value={hw.submission.feedback} /> : null}
          {hw.submission?.marks !== null && hw.submission?.marks !== undefined ? <KeyValue label="Marks" value={`${hw.submission.marks}${hw.maxMarks ? ` / ${hw.maxMarks}` : ''}`} /> : null}
          <SectionTitle>Attachments</SectionTitle>
          {res.loading ? <Loading /> : res.error ? <ErrorBanner error={res.error} onRetry={res.reload} /> : (res.data ?? []).length === 0 ? <T variant="caption">No attachments.</T> : (res.data ?? []).map((d) => <ListItem key={getId(d)} icon="attach-outline" title={d.originalName ?? 'File'} onPress={() => openDoc(getId(d))} />)}
          {canSubmit ? (
            <View>
              <SectionTitle>Your answer</SectionTitle>
              <TextField label="Answer" value={text} onChangeText={setText} multiline maxLength={5000} />
              <Button title={state === 'missing' ? 'Submit' : 'Resubmit'} onPress={submit} loading={busy} />
              <View style={{ marginTop: 8 }}><Button title="Attach a file" variant="secondary" onPress={attach} disabled={busy} /></View>
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

export function HomeworkScreen({ moduleKey, params }: CustomScreenProps) {
  const base = baseOf(moduleKey, params); const scope = scopeOf(moduleKey);
  const state = useAsync(async () => (await api.get<{ homework: Hw[] }>(`${base}/homework`)).data.homework ?? [], [base]);
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length === 0 && !state.error ? <EmptyState icon="document-text-outline" title="No homework" message="Nothing has been set yet." /> : (state.data ?? []).map((h) => <HomeworkCard key={h.id} hw={h} base={base} scope={scope} reload={state.reload} />)}
    </Screen>
  );
}

// ------------------------------------------------------------------ certificates (parent)
type Cert = { _id?: string; id?: string; certificateType?: string; purpose?: string; status?: string; certificateNumber?: string; createdAt?: string; issuedAt?: string };

export function CertificatesScreen({ moduleKey, params }: CustomScreenProps) {
  const base = baseOf(moduleKey, params);
  const state = useAsync(async () => (await api.get<{ certificates: Cert[] }>(`${base}/certificates`)).data.certificates ?? [], [base]);
  const [type, setType] = useState<string>(CERTIFICATE_TYPES[0]);
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const request = async () => {
    setBusy(true);
    try { await api.post(`${base}/certificates`, buildCertificateRequest(type, purpose)); setPurpose(''); await state.reload(); alertInfo('Request sent', 'The school will review it and you will be notified.'); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      <Card>
        <T bold>Request a certificate</T>
        <ChipRow>{CERTIFICATE_TYPES.map((c) => <Chip key={c} label={humanize(c)} selected={type === c} onPress={() => setType(c)} />)}</ChipRow>
        <TextField label="Purpose (optional)" value={purpose} onChangeText={setPurpose} maxLength={200} />
        <Button title="Send request" onPress={request} loading={busy} />
      </Card>
      <SectionTitle>Your requests</SectionTitle>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length === 0 ? <T variant="caption">No certificates yet.</T> : (state.data ?? []).map((c) => {
        const id = getId(c);
        return <ListItem key={id} icon="document-outline" title={humanize(c.certificateType ?? 'certificate')} subtitle={c.purpose} meta={c.certificateNumber ?? formatDate(c.createdAt)} badge={c.status ? { text: humanize(c.status), tone: statusTone(c.status) } : undefined}
          onPress={c.status === 'issued' ? async () => { try { await downloadAndShare(`${base}/certificates/${id}/pdf`, { filename: `certificate-${c.certificateNumber ?? id}` }); } catch (e) { alertError(e); } } : undefined} />;
      })}
    </Screen>
  );
}

// ------------------------------------------------------------------ parent-teacher meetings
type MeetEvent = { _id?: string; id?: string; title?: string; startDate?: string; endDate?: string; mode?: string; bookingOpen?: boolean; location?: string };
type Teacher = { staffId: string; name?: string; isClassTeacher?: boolean; myBookingSlotId?: string | null; slots?: { slotId: string; startsAt: string; endsAt: string; available: boolean }[] };
type Booking = { _id?: string; id?: string; teacherName?: string; startsAt?: string; status?: string; topic?: string; event?: { title?: string } };

export function MeetingsScreen({ moduleKey, params }: CustomScreenProps) {
  const base = baseOf(moduleKey, params);
  const events = useAsync(async () => (await api.get<{ events: MeetEvent[] }>(`${base}/meetings/events`)).data.events ?? [], [base]);
  const bookings = useAsync(async () => (await api.get<{ bookings: Booking[] }>(`${base}/meetings/bookings`)).data.bookings ?? [], [base]);
  const [eventId, setEventId] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const detail = useAsync(async () => (await api.get<{ event: MeetEvent; teachers: Teacher[] }>(`${base}/meetings/events/${eventId}`)).data, [base, eventId], !!eventId);
  const [busy, setBusy] = useState(false);

  const refreshAll = async () => { await Promise.all([bookings.reload(), eventId ? detail.reload() : Promise.resolve()]); };
  const book = async (slotId: string) => {
    setBusy(true);
    try { await api.post(`${base}/meetings/events/${eventId}/bookings`, buildBookingPayload(slotId, topic)); setTopic(''); await refreshAll(); alertInfo('Meeting booked'); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const cancel = async (b: Booking) => {
    if (!(await confirmAsync('Cancel this meeting?', undefined, 'Cancel meeting', true))) return;
    try { await api.post(`${base}/meetings/bookings/${getId(b)}/cancel`, buildCancelPayload('')); await refreshAll(); } catch (e) { alertError(e); }
  };

  return (
    <Screen onRefresh={refreshAll} refreshing={events.refreshing || bookings.refreshing}>
      <SectionTitle>My bookings</SectionTitle>
      {bookings.error ? <ErrorBanner error={bookings.error} onRetry={bookings.reload} /> : null}
      {bookings.loading ? <Loading /> : (bookings.data ?? []).length === 0 ? <T variant="caption">No meetings booked.</T> : (bookings.data ?? []).map((b) => (
        <ListItem key={getId(b)} icon="chatbubble-outline" title={b.teacherName ?? 'Teacher'} subtitle={`${formatDateTime(b.startsAt)}${b.event?.title ? ` · ${b.event.title}` : ''}`} badge={b.status ? { text: humanize(b.status), tone: statusTone(b.status) } : undefined} onPress={b.status === 'booked' ? () => cancel(b) : undefined} />
      ))}
      <SectionTitle>Book a meeting</SectionTitle>
      {events.error ? <ErrorBanner error={events.error} onRetry={events.reload} /> : null}
      {events.loading ? <Loading /> : (events.data ?? []).length === 0 ? <T variant="caption">No meeting days are open right now.</T> : (
        <ChipRow>{(events.data ?? []).map((e) => <Chip key={getId(e)} label={e.title ?? 'Event'} selected={eventId === getId(e)} onPress={() => setEventId(getId(e))} />)}</ChipRow>
      )}
      {eventId ? (
        detail.loading ? <Loading /> : detail.error ? <ErrorBanner error={detail.error} onRetry={detail.reload} /> : detail.data ? (
          <View>
            {!detail.data.event?.bookingOpen ? <Card><T variant="caption">Booking is not open for this event right now.</T></Card> : null}
            <TextField label="What would you like to discuss? (optional)" value={topic} onChangeText={setTopic} maxLength={300} />
            {(detail.data.teachers ?? []).map((t) => (
              <Card key={t.staffId}>
                <T bold>{t.name ?? 'Teacher'}{t.isClassTeacher ? ' · Class teacher' : ''}</T>
                {t.myBookingSlotId ? <Badge text="Booked" tone="success" /> : null}
                {(t.slots ?? []).length === 0 ? <T variant="caption">No slots available.</T> : (
                  <ChipRow>{(t.slots ?? []).filter((s) => s.available).map((s) => <Chip key={s.slotId} label={formatDateTime(s.startsAt)} onPress={busy || !detail.data?.event?.bookingOpen ? undefined : () => book(s.slotId)} />)}</ChipRow>
                )}
              </Card>
            ))}
          </View>
        ) : null
      ) : null}
    </Screen>
  );
}
