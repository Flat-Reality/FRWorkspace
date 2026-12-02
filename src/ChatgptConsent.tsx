import { useState } from 'react';
import { callWorkspaceApi, startEntraLogin } from './storage';
import type { WorkspaceSession } from './storage';

const pendingKey = 'workspace-chatgpt-consent';

export function pendingChatgptConsent() {
  const query = new URLSearchParams(location.search).get('connect_chatgpt');
  if (query && query.length <= 5000) sessionStorage.setItem(pendingKey, query);
  return sessionStorage.getItem(pendingKey);
}

export function ChatgptConsent({ query, session, name, onClose }: {
  query: string; session: WorkspaceSession | null; name: string; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function dismiss() {
    sessionStorage.removeItem(pendingKey);
    onClose();
  }

  async function handle(decision: 'approve' | 'deny') {
    setBusy(true);
    setError('');
    try {
      if (session?.authMethod !== 'entra') {
        if (decision === 'deny') { dismiss(); return; }
        await startEntraLogin(true);
        return;
      }
      const result = await callWorkspaceApi<{ redirect: string }>({ action: 'chatgpt_authorize', sessionToken: session?.token, query, decision });
      dismiss();
      location.replace(result.redirect);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not connect your account.');
    } finally { setBusy(false); }
  }

  return <main className="grid min-h-screen place-items-center bg-mist p-5 text-ink">
    <section className="grid w-full max-w-lg gap-5 rounded-2xl border border-line bg-paper p-6 shadow-soft sm:p-8">
      <h1 className="text-2xl font-semibold">Connect Flat Reality Workspace to ChatGPT</h1>
      <p className="text-sm leading-6 text-zinc-600">Connect as {name}. ChatGPT can read your profile, payments, LevelUp, guide, library, activity and document status. It can update your preferred name and portfolio link and submit time-away requests for review.</p>
      {session?.authMethod !== 'entra' && <p className="text-sm text-zinc-600">Sign in with Microsoft to authorize the connection.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="rounded-lg bg-forest px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={busy} onClick={() => void handle('approve')}>{session?.authMethod === 'entra' ? 'Allow connection' : 'Sign in with Microsoft'}</button>
        <button type="button" className="rounded-lg border border-line px-4 py-2" disabled={busy} onClick={() => void handle('deny')}>Cancel</button>
      </div>
    </section>
  </main>;
}

export function ChatgptConnection({ session }: { session: WorkspaceSession | null }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function disconnect() {
    setBusy(true);
    try {
      await callWorkspaceApi({ action: 'chatgpt_disconnect', sessionToken: session?.token });
      setMessage('ChatGPT has been disconnected from this Workspace account.');
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Could not disconnect ChatGPT.');
    } finally { setBusy(false); }
  }
  if (session?.authMethod !== 'entra') return null;
  return <section className="grid gap-3 rounded-xl border border-line bg-paper p-5 shadow-soft">
    <h3 className="text-lg font-semibold">ChatGPT</h3>
    <p className="text-sm text-zinc-600">Connect Flat Reality Workspace from the private Flat Reality plugin catalog in ChatGPT.</p>
    <button type="button" className="justify-self-start rounded-lg border border-line px-4 py-2 text-sm font-medium disabled:opacity-50" disabled={busy} onClick={() => void disconnect()}>Disconnect ChatGPT</button>
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
