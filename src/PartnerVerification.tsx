import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, KeyRound, ShieldCheck } from 'lucide-react';
import { callWorkspaceApi } from './storage';

const fields = [['addressStreet', 'Street address'], ['addressCity', 'City'], ['addressState', 'State or province'], ['addressPostalCode', 'Postal code'], ['addressCountry', 'Country of residence']] as const;
type Address = Record<(typeof fields)[number][0], string>;
type Preview = { name?: string; address?: Address; completed?: boolean; sent?: boolean };
function credentialBrowserKey() {
  const storageKey = 'workspace-partner-credential-browser';
  const saved = localStorage.getItem(storageKey);
  if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(storageKey, key);
  return key;
}

export function PartnerVerification({ mode, token, code }: { mode: string; token: string; code?: string }) {
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credentials, setCredentials] = useState<{ username: string; password: string }>();
  const claim = mode === 'partner-credentials';
  useEffect(() => {
    if (claim) return;
    let active = true;
    void callWorkspaceApi<Preview>({ action: 'partner_preview', token }).then(value => { if (active) setPreview(value); }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [claim, token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      if (claim) {
        const browserKey = credentialBrowserKey();
        setCredentials(await callWorkspaceApi({ action: 'partner_claim', token, code, browserKey }));
      } else {
        setPreview(await callWorkspaceApi<Preview>({ action: 'partner_complete', token, employmentId: form.get('employmentId'), address: Object.fromEntries(fields.map(([key]) => [key, form.get(key)])) }));
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.'); }
    finally { setBusy(false); }
  }

  const input = 'h-11 w-full rounded-lg border border-line bg-paper px-3 text-ink';
  return <main className="min-h-screen bg-mist px-4 py-8 text-ink sm:py-12">
    <article className="mx-auto max-w-xl overflow-hidden rounded-lg border border-line bg-paper shadow-soft">
      {!claim && <img className="max-h-56 w-full object-cover" src={`${import.meta.env.BASE_URL}email/onboarding.jpg`} alt="" />}
      <div className="grid gap-5 p-5 sm:p-8">
        <p className="text-sm font-semibold text-forest">Flat Reality Partners</p>
        <h1 className="text-2xl font-semibold">{claim ? 'Your Entra credentials' : preview?.completed ? 'Verification complete' : 'Complete your enrollment'}</h1>
        {!claim && !preview && !error && <p role="status">Checking your invitation...</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {preview?.sent && <p role="status" className="flex items-start gap-2"><CheckCircle2 className="shrink-0 text-emerald-500" size={20} />Check your personal email for your Entra username and temporary password link.</p>}
        {credentials ? <div className="grid gap-3"><label className="grid gap-1 text-sm">Entra username<input readOnly value={credentials.username} className={input} /></label><label className="grid gap-1 text-sm">Temporary password<input readOnly autoComplete="off" value={credentials.password} className={input} /></label><p className="text-sm text-zinc-600">You can reveal this password again in the same browser within 10 minutes of your first request.</p><a className="font-semibold text-forest" href={import.meta.env.BASE_URL}>Open Workspace</a></div> :
          (claim || preview && !preview.sent) && <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
            {!claim && !preview?.completed && <><p className="text-sm">Welcome, {preview?.name}. Enter your Employment ID and confirm your address.</p>
              <label className="grid gap-1 text-sm font-medium">Employment ID<input className={input} name="employmentId" required maxLength={64} /></label>
              <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key, label]) => <label key={key} className={`grid gap-1 text-sm font-medium ${key === 'addressStreet' ? 'sm:col-span-2' : ''}`}>{label}<input className={input} name={key} defaultValue={preview?.address?.[key]} readOnly={key === 'addressCountry'} required={key === 'addressStreet' || key === 'addressCity'} maxLength={180} /></label>)}</div></>}
            <button disabled={busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-forest px-4 text-sm font-semibold text-white disabled:opacity-60">{claim ? <KeyRound size={17} /> : <ShieldCheck size={17} />}{busy ? 'Please wait...' : claim ? 'Reveal temporary password' : preview?.completed ? 'Retry sending credentials' : 'Complete Verification'}</button>
          </form>}
      </div>
    </article>
  </main>;
}
