import { useCallback, useEffect, useState } from 'react';
import { officeCommand } from './office-client';
import { OfficeRequests } from './OfficeRequests';
import type { WorkspaceMember } from './types';

type Request = {
  id: string;
  member_id: string;
  kind: 'pause' | 'mental' | 'sick';
  start_date: string;
  end_date: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  note: string;
  decision_note: string;
};
type Snapshot = { requests: Request[]; members: { id: string; name: string }[] };
const labels = { pause: 'Pause', mental: 'Mental Health Days', sick: 'Paid Sick Support' };
const statuses = { pending: 'Awaiting review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
const button = 'rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50';

export function OfficeWorkspace({ member, desktopScope }: { member: WorkspaceMember; desktopScope?: 'personal' | 'queue' }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [reviewTab, setReview] = useState(() => Boolean(member.isAdmin && new URLSearchParams(location.hash.split('?')[1]).has('review')));
  const review = Boolean(member.isAdmin && (desktopScope ? desktopScope === 'queue' : reviewTab));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [decision, setDecision] = useState('');
  const [selectedId, setSelectedId] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await officeCommand<Snapshot>('snapshot'));
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load time-away requests.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const update = () => { void refresh(); };
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  }, [refresh]);

  async function act(command: 'approve' | 'reject' | 'cancel', request: Request) {
    if (busy) return;
    setBusy(request.id);
    setError('');
    setMessage('');
    try {
      const result = await officeCommand<{ request: Request }>(command, { id: request.id, decision });
      setSelectedId('');
      setDecision('');
      setMessage(`${labels[request.kind]} · ${statuses[result.request.status]}`);
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update this request.');
    } finally { setBusy(''); }
  }

  const requests = snapshot?.requests ?? [];
  const visible = review ? (desktopScope ? requests.filter(request => request.status === 'pending') : requests) : requests.filter(request => request.member_id === member.id);
  const pendingCount = requests.filter(request => request.status === 'pending').length;

  return <section className="grid gap-5">
    {member.isAdmin && !desktopScope && <nav aria-label="Time-away requests" className="flex flex-wrap gap-2">
      <button type="button" className={button} aria-pressed={!review} onClick={() => setReview(false)}>My requests</button>
      <button type="button" className={button} aria-pressed={review} onClick={() => setReview(true)}>Review queue ({pendingCount})</button>
    </nav>}
    {!review && <OfficeRequests member={member} onSubmitted={refresh} />}
    <div className="grid gap-4 rounded-xl border border-line bg-paper p-5 shadow-soft">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{review ? 'Time-away review' : 'Your requests'}</h2>
        <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void refresh()}>Refresh</button>
      </header>
      {message && <p role="status" className="text-sm text-forest">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!error && !snapshot && <p className="text-sm text-zinc-500">Loading requests…</p>}
      {snapshot && !visible.length && <p className="text-sm text-zinc-500">No submitted requests yet.</p>}
      {visible.map(request => <article key={request.id} className={desktopScope ? 'grid gap-2 border-t border-line py-3 text-sm' : 'grid gap-2 rounded-lg border border-line p-4 text-sm'}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-semibold">{labels[request.kind]}</h3>
            {review && <p className="text-zinc-500">{snapshot?.members.find(entry => entry.id === request.member_id)?.name || request.member_id}</p>}
          </div>
          <span className="rounded-full bg-forest/10 px-2.5 py-1 text-xs font-medium text-forest">{statuses[request.status]}</span>
        </div>
        <p>{request.start_date} → {request.end_date}</p>
        {request.note && <p className="whitespace-pre-wrap">{request.note}</p>}
        {request.decision_note && <p className="whitespace-pre-wrap text-zinc-600">Review message · {request.decision_note}</p>}
        {request.status === 'pending' && (review ? selectedId === request.id ? <>
          <label className="grid gap-2">Review message (optional)<textarea className="rounded-lg border border-line p-2" maxLength={2000} value={decision} onChange={event => setDecision(event.target.value)} /></label>
          {request.member_id === member.id && <p className="text-zinc-500">A different administrator can approve your request.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button + ' bg-forest text-white'} disabled={Boolean(busy) || request.member_id === member.id} onClick={() => void act('approve', request)}>Approve</button>
            <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void act('reject', request)}>Reject</button>
            <button type="button" className={button} disabled={Boolean(busy)} onClick={() => setSelectedId('')}>Back</button>
          </div>
        </> : <button type="button" className={button + ' justify-self-start'} onClick={() => { setSelectedId(request.id); setDecision(''); }}>Review request</button>
          : <button type="button" className={button + ' justify-self-start'} disabled={Boolean(busy)} onClick={() => {
            if (selectedId === request.id) void act('cancel', request);
            else { setSelectedId(request.id); setDecision(''); }
          }}>{selectedId === request.id ? 'Confirm cancellation' : 'Cancel request'}</button>)}
      </article>)}
    </div>
  </section>;
}
