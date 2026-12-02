import { timeAwayPolicy, timeAwayPaymentReporting } from '../supabase/functions/_shared/time-away-policy';
import { useState } from 'react';
import { Brain, CalendarDays, ChevronLeft, ChevronRight, HeartPulse, Palmtree } from 'lucide-react';
import { officeCommand } from './office-client';
import type { WorkspaceMember } from './types';

const options = {
  pause: {
    title: 'Schedule a Pause', subtitle: 'Plan an inactive period', icon: Palmtree,
  },
  sick: {
    title: 'Paid Sick Support', subtitle: 'Rest and recover', icon: HeartPulse,
  },
  mental: {
    title: 'Mental Health Days', subtitle: 'Make space to recharge', icon: Brain,
  },
};

type Kind = keyof typeof options;
type Draft = { id: string; kind: Kind; start: string; end: string; note: string };
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const iso = (date: Date) => date.toISOString().slice(0, 10);
const inclusiveDays = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
const image = (kind: Kind) => `${import.meta.env.BASE_URL}resources/eoffice/${kind}.png`;
const field = 'rounded-lg border border-line bg-paper px-3 py-2 focus:border-forest focus:outline-none focus:ring-2 focus:ring-forest/20';
const iconButton = 'rounded-lg border border-line p-2 hover:bg-mist focus-visible:ring-2 focus-visible:ring-forest';

function periodError({ start, end, kind }: Draft) {
  if (!start || !end || end < start || !Number.isFinite(inclusiveDays(start, end))) return 'Choose a valid start and end date.';
  if (inclusiveDays(start, end) > 30) return 'Choose at most 30 calendar days per request.';
  if (kind === 'mental') {
    const year = start.slice(0, 4);
    const endYear = end.slice(0, 4);
    const firstYearEnd = year === endYear ? end : `${year}-12-31`;
    if (inclusiveDays(start, firstYearEnd) > 5 || (year !== endYear && inclusiveDays(`${endYear}-01-01`, end) > 5)) {
      return 'Choose at most five mental health days in each calendar year.';
    }
  }
  return '';
}

function Calendar({ start, end, onChange }: { start: string; end: string; onChange: (start: string, end: string) => void }) {
  const [visibleMonth, setVisibleMonth] = useState('');
  const date = new Date(`${visibleMonth || start.slice(0, 7) || iso(new Date()).slice(0, 7)}-01T00:00:00Z`);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const offset = (date.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const move = (delta: number) => setVisibleMonth(iso(new Date(Date.UTC(year, month + delta, 1))).slice(0, 7));
  const select = (day: string) => {
    if (!start || end) onChange(day, '');
    else if (day < start) onChange(day, start);
    else onChange(start, day);
  };

  return <section className="w-full max-w-md rounded-2xl border border-line bg-paper p-4" aria-label="Choose a date range">
    <header className="mb-4 flex items-center justify-between">
      <button type="button" className={iconButton} onClick={() => move(-1)} aria-label="Previous month"><ChevronLeft size={17} /></button>
      <h5 className="text-sm font-semibold" aria-live="polite">{monthFormat.format(date)}</h5>
      <button type="button" className={iconButton} onClick={() => move(1)} aria-label="Next month"><ChevronRight size={17} /></button>
    </header>
    <div className="grid grid-cols-7 gap-y-1 text-center text-xs">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span className="py-2 text-zinc-500" key={day}>{day}</span>)}
      {Array.from({ length: offset }, (_, i) => <span key={`space-${i}`} />)}
      {Array.from({ length }, (_, i) => {
        const value = new Date(Date.UTC(year, month, i + 1));
        const day = iso(value);
        const edge = day === start || day === end;
        const selected = edge || Boolean(start && end && day > start && day < end);
        return <button key={day} type="button" aria-label={dateFormat.format(value)} aria-pressed={selected}
          className={`min-h-9 font-medium focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest ${edge ? 'rounded-lg bg-forest text-white' : selected ? 'bg-forest/15 text-forest' : 'rounded-lg hover:bg-mist'}`}
          onClick={() => select(day)}>{i + 1}</button>;
      })}
    </div>
    <p className="mt-4 text-xs text-zinc-500">{start && !end ? 'Choose the last day.' : 'Choose the first and last day.'}</p>
  </section>;
}

export function OfficeRequests({ member, onSubmitted }: { member: WorkspaceMember; onSubmitted?: () => Promise<void> }) {
  const storageKey = `workspace-office-drafts:${member.id}`;
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    try {
      const loaded = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(loaded) ? loaded.filter(d => d && Object.prototype.hasOwnProperty.call(options, d.kind) && d.kind !== 'sick') : [];
    } catch { return []; }
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  function open(kind: Kind, saved?: Draft) {
    setDraft(saved || { id: crypto.randomUUID(), kind, start: '', end: '', note: '' });
    setError('');
    setMessage('');
  }

  function edit(changes: Partial<Draft>) {
    setDraft(previous => previous && { ...previous, ...changes });
    setError('');
    setMessage('');
  }

  function persist(next: Draft[]) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    setDrafts(next);
  }

  async function send(save: boolean) {
    if (!draft || sending || draft.kind === 'sick') return;
    const invalid = periodError(draft);
    if (invalid) { setError(invalid); return; }
    setError('');
    setMessage('');
    const otherDrafts = drafts.filter(item => item.id !== draft.id);
    if (save) {
      try {
        persist([draft, ...otherDrafts]);
        setMessage('Draft saved in this browser.');
      } catch { setError('This browser could not save the draft.'); }
      return;
    }

    setSending(true);
    try {
      await officeCommand('submit', draft);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not submit your request.');
      return;
    } finally { setSending(false); }

    try { persist(otherDrafts); } catch { setDrafts(otherDrafts); }
    setDraft(null);
    setMessage('Request submitted for administrator review.');
    try { await onSubmitted?.(); } catch { setError('The request was saved. Reopen eOffice to refresh your list.'); }
  }

  return <section className="grid gap-5" aria-labelledby="office-request-title">
    <h2 id="office-request-title" className="text-xl font-semibold">Time away & wellbeing</h2>
    <div className="grid gap-4 md:grid-cols-3">
      {(Object.keys(options) as Kind[]).map(kind => {
        const { title, subtitle, icon: Icon } = options[kind];
        return <button key={kind} type="button" aria-pressed={draft?.kind === kind} disabled={sending} onClick={() => open(kind)}
          className="overflow-hidden rounded-xl border border-line bg-paper text-left shadow-soft transition hover:-translate-y-1 aria-pressed:border-forest aria-pressed:ring-2 aria-pressed:ring-forest/15">
          <img src={image(kind)} alt="" className="aspect-video w-full object-cover" />
          <span className="flex items-center gap-3 p-4"><Icon size={22} className="shrink-0 text-forest" /><span>
            <strong className="block">{title}</strong><span className="mt-1 block text-xs text-zinc-500">{subtitle}</span>
          </span></span>
        </button>;
      })}
    </div>
    {draft && <article className="overflow-hidden rounded-xl border border-line bg-paper shadow-soft">
      <header className="grid gap-5 border-b border-line p-5 sm:grid-cols-[10rem_1fr] sm:items-center">
        <img src={image(draft.kind)} alt="" className="aspect-video w-full rounded-lg object-cover" />
        <div><h3 className="text-xl font-semibold">{options[draft.kind].title}</h3>
          <div className="mt-2 grid gap-2 text-sm leading-6 text-zinc-600">
            {draft.kind !== "pause" && <p className="font-semibold text-ink">{timeAwayPolicy[draft.kind].notice}</p>}
            <p>{timeAwayPolicy[draft.kind].description}</p>
            {draft.kind === "mental" && <p>{timeAwayPolicy.mental.paymentTerms}</p>}
            {draft.kind !== "pause" && <p>{timeAwayPaymentReporting}</p>}
          </div></div>
      </header>
      <form className="grid gap-5 p-5 sm:p-6" onSubmit={event => { event.preventDefault(); void send(false); }}>
        <h4 className="flex items-center gap-2 font-semibold"><CalendarDays size={18} className="text-forest" />Your dates</h4>
        <div className="grid gap-5 lg:grid-cols-[minmax(18rem,1fr)_1fr]">
          <Calendar key={draft.id} start={draft.start} end={draft.end} onChange={(start, end) => edit({ start, end })} />
          <div className="grid content-start gap-4">
            <label className="grid gap-2 text-sm">Start date<input className={field} type="date" required value={draft.start} onChange={event => edit({ start: event.target.value })} /></label>
            <label className="grid gap-2 text-sm">End date<input className={field} type="date" required min={draft.start || undefined} value={draft.end} onChange={event => edit({ end: event.target.value })} /></label>
            {draft.start && draft.end && draft.start <= draft.end && <p className="text-sm text-zinc-600">{inclusiveDays(draft.start, draft.end)} calendar day(s), inclusive</p>}
            {draft.kind === 'pause' && <label className="grid gap-2 text-sm">Message (optional)<textarea className={field} maxLength={2000} value={draft.note} onChange={event => edit({ note: event.target.value })} /></label>}
          </div>
        </div>
        {draft.kind !== 'sick' && <p className="text-sm text-zinc-500">An administrator reviews your request. Once approved, Workspace applies the selected dates.</p>}
        <div className="flex flex-wrap gap-3">
          {draft.kind !== 'sick' && <button type="button" disabled={sending} className="rounded-lg border border-line px-4 py-2 text-sm" onClick={() => void send(true)}>Save draft</button>}
          <button type="submit" disabled={sending || draft.kind === 'sick'} className="rounded-lg bg-forest px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{sending ? 'Submitting…' : 'Submit for review'}</button>
        </div>
      </form>
    </article>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-forest/10 p-3 text-sm text-forest">{message}</p>}
    {drafts.length > 0 && <section className="grid gap-3 rounded-xl border border-line bg-paper p-5">
      <h3 className="font-semibold">Your drafts</h3>
      {drafts.map(item => <button key={item.id} type="button" onClick={() => open(item.kind, item)} disabled={sending} className="flex flex-wrap justify-between gap-2 rounded-lg border border-line p-3 text-left text-sm">
        <strong>{options[item.kind].title}</strong><span>{item.start} → {item.end || 'Choose end date'}</span>
      </button>)}
    </section>}
  </section>;
}
