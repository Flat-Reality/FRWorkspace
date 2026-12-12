import { useEffect, useState } from 'react';
import { ExternalLink, FilePenLine } from 'lucide-react';
import { callWorkspaceApi, startEntraLogin } from './storage';
import type { WorkspaceMember } from './types';

type OfficeDocument = { id: string; member_id: string; recipient: string; title: string; status: string };
const resumeKey = 'workspace-office-document';
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-line bg-paper px-4 text-sm font-semibold';

export function documentAction<T>(command: string, data = {}) {
  const sessionToken = JSON.parse(localStorage.getItem('flat-reality-workspace-session') || 'null')?.token;
  return callWorkspaceApi<T>({ action: 'office_documents', command, data, sessionToken });
}

export function OfficeSignatures({ member, entraIcon, archiveOnly = false, desktopScope }: { member: WorkspaceMember; entraIcon: string; archiveOnly?: boolean; desktopScope?: 'personal' | 'queue' }) {
  const [documents, setDocuments] = useState<OfficeDocument[]>([]);
  const [mode, setMode] = useState<'requests' | 'archive'>('requests');
  const [desktopFilter, setDesktopFilter] = useState<'pending_signer' | 'pending_company' | 'completed'>('pending_signer');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<OfficeDocument>();
  const [file, setFile] = useState<{ url: string; hash: string }>();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);

  async function load() {
    try { setDocuments((await documentAction<{ documents: OfficeDocument[] }>('onboarding_documents')).documents); }
    catch (err) { setError(err instanceof Error ? err.message : 'Documents could not be loaded.'); }
    finally { setReady(true); }
  }
  async function review(doc: OfficeDocument) {
    setError(''); setStatus(''); setFile(undefined); setName(''); setConsent(false); setSelected(doc);
    try { setFile(await documentAction('document_file', { id: doc.id, final: doc.status === 'completed' })); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not open the PDF.'); }
  }
  useEffect(() => { void load(); }, [member.id]);
  useEffect(() => {
    const resume = sessionStorage.getItem(resumeKey);
    const doc = documents.find(item => item.id === resume);
    if (doc) { sessionStorage.removeItem(resumeKey); void review(doc); }
  }, [documents]);

  async function sign() {
    if (!selected || !file || !consent || busy) return;
    setBusy(true); setError('');
    try {
      const { intent } = await documentAction<{ intent: string }>('intent', { id: selected.id, hash: file.hash });
      await documentAction('sign', { id: selected.id, intent, name, consent: true });
      setStatus(selected.status === 'pending_signer' ? 'Signed and sent to HR for countersignature.' : 'Both signatures are complete.');
      setSelected(undefined);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not sign the document.'); }
    finally { setBusy(false); }
  }
  async function reauthenticate(id: string) {
    sessionStorage.setItem(resumeKey, id);
    try { await startEntraLogin(true); }
    catch { sessionStorage.removeItem(resumeKey); setError('Microsoft Entra sign-in could not be started.'); }
  }
  const canSign = selected && (selected.status === 'pending_signer' && selected.member_id === member.id ||
    selected.status === 'pending_company' && member.isAdmin && selected.member_id !== member.id);
  const results = documents.filter(doc => desktopScope === 'queue' ? doc.status === 'pending_company' && doc.member_id !== member.id
    : desktopScope === 'personal' ? doc.member_id === member.id && doc.status === desktopFilter
      : archiveOnly ? doc.status === 'completed' && doc.member_id === member.id : mode === 'archive' ? doc.status === 'completed' : doc.status !== 'completed');
  return <section className="grid gap-4 rounded-lg border border-line bg-paper p-5 shadow-soft">
    <h2 className="flex items-center gap-2 text-xl font-semibold"><FilePenLine size={21} className="text-forest" />{desktopScope === 'queue' ? 'Countersignatures' : 'Document signatures'}</h2>
    {!archiveOnly && !desktopScope && <div className="flex flex-wrap gap-2">{([['requests', 'Signature requests'], ['archive', 'Completed signatures']] as const).map(([id, label]) => <button key={id} type="button" className={button} aria-pressed={mode === id} onClick={() => setMode(id)}>{label}</button>)}</div>}
    {desktopScope === 'personal' && <nav className="desktop-section-tabs" aria-label="Document status">{([['pending_signer', 'To sign'], ['pending_company', 'Waiting for HR'], ['completed', 'Signed']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={desktopFilter === id} onClick={() => { setDesktopFilter(id); setSelected(undefined); }}>{label}</button>)}</nav>}
    {status && <p role="status" className="text-sm text-emerald-700">{status}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!ready ? <p className="text-sm text-zinc-500">Loading documents...</p> : !results.length && !error ? <p className="text-sm text-zinc-500">No documents in this view.</p> : null}
    {results.map(doc => <article key={doc.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
      <div className="min-w-0"><h3 className="font-semibold">{doc.title}</h3><p className="text-sm text-zinc-600">{member.isAdmin ? doc.recipient + ' · ' : ''}{doc.status === 'completed' ? 'Fully signed' : doc.status === 'pending_company' ? 'Awaiting HR countersignature' : 'Awaiting participant signature'}</p></div>
      <button type="button" className={button} onClick={() => void review(doc)}>{doc.status === 'completed' ? 'View signed PDF' : 'Review PDF'}</button>
    </article>)}
    {selected && <div className="grid gap-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{selected.title}</h3><button type="button" className={button} onClick={() => { setSelected(undefined); setError(''); }}>Close PDF</button></div>
      {file && <><iframe className="h-[55vh] w-full rounded-lg border border-line" title={selected.title} src={file.url} sandbox="allow-same-origin" />
        <a className="inline-flex items-center gap-2 text-sm font-semibold text-forest" target="_blank" rel="noopener noreferrer" href={file.url}>Open PDF<ExternalLink size={15} /></a></>}
      {canSign && file && <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void sign(); }}>
        <label className="grid gap-1 text-sm font-semibold">Full legal name<input required value={name} onChange={(event) => setName(event.target.value)} className="min-h-11 rounded-lg border border-line px-3" /></label>
        <label className="flex items-start gap-2 text-sm"><input required type="checkbox" className="mt-1" checked={consent} onChange={(event) => setConsent(event.target.checked)} />I have read this PDF and agree to sign it electronically.</label>
        <div className="flex flex-wrap gap-3"><button type="submit" disabled={busy || !consent || !name.trim()} className="entra-gradient-button inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50"><img alt="" src={entraIcon} className="h-5 w-5" />Sign with Entra ID</button>
          <button type="button" className={button} onClick={() => void reauthenticate(selected.id)}>Sign in again with Entra</button></div>
      </form>}
    </div>}
  </section>;
}
