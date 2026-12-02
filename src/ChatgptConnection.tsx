import { useState } from 'react';
import { callWorkspaceApi } from './storage';
import type { WorkspaceSession } from './storage';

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
