import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Bot, ChevronDown, Pencil, Trash2, UserPlus } from 'lucide-react';
import { callWorkspaceApi, getEntraAvatar } from './storage';

const permissions = ['None', 'Read only', 'Read & write'] as const;
const statuses = { active: 'Active', paused: 'Paused', suspended: 'Suspended' } as const;
type Agent = {
  id: string; name: string; email: string; permission: typeof permissions[number];
  responsible_member_id: string; monthly_cost_eur: number; status: keyof typeof statuses; entra_upn?: string | null;
};
type Person = { id: string; name: string; suspended: boolean; hasEntra: boolean; avatar?: string };
type Changes = { name: string; email: string; permission: string; responsibleMemberId: string; monthlyCost: string };
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-line bg-paper px-3 text-sm font-semibold disabled:opacity-50';
const input = 'min-h-11 w-full rounded-lg border border-line bg-paper px-3';
const euro = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' });

function AgentOwner({ person, token }: { person?: Person; token?: string }) {
  const [avatar, setAvatar] = useState('');
  const id = person?.id;
  const hasEntra = person?.hasEntra;
  useEffect(() => {
    if (!id || !token || !hasEntra) return;
    let active = true;
    void getEntraAvatar(token, id).then(url => { if (active) setAvatar(url); }).catch(() => undefined);
    return () => { active = false; };
  }, [id, token, hasEntra]);
  const name = person?.name ?? 'Former member';
  return <span className="flex min-w-0 items-center gap-1.5 font-medium" title={`Responsible person: ${name}`}>
    {avatar || person?.avatar ? <img src={avatar || person?.avatar} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover" /> :
      <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-paper text-[9px]">{name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span>}
    <span className="break-words">{name}</span>
  </span>;
}

export function HrAgentActions({ enroll, connect }: { enroll: () => void; connect: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) menu.current?.removeAttribute('open');
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  function choose(action: () => void) {
    menu.current?.removeAttribute('open');
    action();
  }
  return <details ref={menu} className="relative z-10" onKeyDown={event => {
    if (event.key === 'Escape' && menu.current?.open) {
      menu.current.open = false;
      menu.current.querySelector('summary')?.focus();
    }
  }}>
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-2 rounded-lg bg-ink px-4 text-sm font-semibold text-paper [&::-webkit-details-marker]:hidden">
      <UserPlus size={17} />Enroll User<ChevronDown size={16} />
    </summary>
    <div className="absolute right-0 mt-2 grid w-48 gap-1 rounded-lg border border-line bg-paper p-1 shadow-soft">
      <button type="button" className="flex min-h-10 items-center gap-2 rounded-md px-3 text-left text-sm hover:bg-mist" onClick={() => choose(enroll)}><UserPlus size={16} />Enroll User</button>
      <button type="button" className="flex min-h-10 items-center gap-2 rounded-md px-3 text-left text-sm hover:bg-mist" onClick={() => choose(connect)}><Bot size={17} />Connect Agent</button>
    </div>
  </details>;
}

export function HrAgents({ people, token, search, creating, onClose }: {
  people: Person[]; token?: string; search: string; creating: boolean; onClose: () => void;
}) {
  const [agents, setAgents] = useState<Agent[]>();
  const [editing, setEditing] = useState<Agent>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let active = true;
    callWorkspaceApi<{ agents: Agent[] }>({ action: 'list_agents', sessionToken: token })
      .then(result => { if (active) setAgents(result.agents); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load agents.'); });
    return () => { active = false; };
  }, [token]);

  function replace(agent: Agent) {
    setAgents(previous => previous?.some(item => item.id === agent.id)
      ? previous.map(item => item.id === agent.id ? agent : item) : [...(previous ?? []), agent]);
  }
  async function save(values: Changes) {
    const { agent, warning } = await callWorkspaceApi<{ agent: Agent; warning?: string }>({
      action: editing ? 'update_agent' : 'connect_agent', id: editing?.id, sessionToken: token, ...values,
    });
    replace(agent);
    setError(warning ?? '');
    setEditing(undefined);
    onClose();
  }
  async function mutate(agent: Agent, status?: Agent['status']) {
    if (busy || (!status && !window.confirm(`Delete ${agent.name} from HR and remove its associated Entra account, if any?`))) return;
    setBusy(agent.id);
    setError('');
    try {
      const result = await callWorkspaceApi<{ agent?: Agent }>({
        action: status ? 'update_agent' : 'delete_agent', id: agent.id, sessionToken: token, ...(status ? { status } : {}),
      });
      if (status && result.agent) replace(result.agent);
      if (!status) setAgents(previous => previous?.filter(item => item.id !== agent.id));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update the agent.'); }
    finally { setBusy(''); }
  }
  async function provision(agent: Agent) {
    setBusy(agent.id);
    setError('');
    try { replace((await callWorkspaceApi<{ agent: Agent }>({ action: 'provision_agent_entra', id: agent.id, sessionToken: token })).agent); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create the Entra account.'); }
    finally { setBusy(''); }
  }
  const visible = agents?.filter(agent => `${agent.name} ${agent.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="grid gap-3" aria-labelledby="hr-agents-title">
    <h2 id="hr-agents-title" className="flex items-center gap-2 text-lg font-semibold"><Bot size={19} />Agents</h2>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {!agents && !error && <p role="status" className="text-sm text-zinc-500">Loading agents...</p>}
    {visible?.length === 0 && <p className="text-sm text-zinc-500">{search.trim() ? 'No matching agents.' : 'No agents connected.'}</p>}
    <div className="grid gap-3 xl:grid-cols-2">
      {visible?.map(agent => <article key={agent.id} className="hr-agent-card grid min-w-0 gap-2 rounded-lg border border-line bg-paper p-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-paper text-forest"><Bot size={17} /></span>
          <div className="min-w-0 flex-1 break-words"><h3 className="font-semibold">{agent.name}</h3><p className="text-sm text-zinc-600">{agent.email}</p></div>
          <strong className="shrink-0 text-sm">{euro.format(agent.monthly_cost_eur)} <span className="font-normal text-zinc-600">/ mo</span></strong>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <AgentOwner key={agent.responsible_member_id} token={token} person={people.find(person => person.id === agent.responsible_member_id)} />
          <span className="text-zinc-600" title="Declared permission">{agent.permission === 'None' ? 'No permissions' : agent.permission}</span>
          {agent.entra_upn && <span className="text-zinc-600" title={agent.entra_upn}>Entra ID · Sign-in blocked</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select className={button + ' !min-h-8'} aria-label={`Status for ${agent.name}`} value={agent.status} disabled={Boolean(busy)} onChange={event => void mutate(agent, event.target.value as Agent['status'])}>
            {Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <button type="button" className={button + ' !h-8 !min-h-8 !w-8 !p-0'} disabled={Boolean(busy)} onClick={() => setEditing(agent)} aria-label={`Edit ${agent.name}`} title="Edit agent"><Pencil size={15} /></button>
          <button type="button" className={button + ' !h-8 !min-h-8 !w-8 !p-0 text-red-600'} disabled={Boolean(busy)} onClick={() => void mutate(agent)} aria-label={`Delete ${agent.name}`} title="Delete agent"><Trash2 size={15} /></button>
          {!agent.entra_upn && <button type="button" className={button + ' !min-h-8'} disabled={Boolean(busy)} onClick={() => void provision(agent)}>Create Entra ID</button>}
        </div>
      </article>)}
    </div>
    {(creating || editing) && <AgentForm agent={editing} people={people} onSave={save} onClose={() => { setEditing(undefined); onClose(); }} />}
  </section>;
}

function AgentForm({ agent, people, onSave, onClose }: {
  agent?: Agent; people: Person[]; onSave: (values: Changes) => Promise<void>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = people.filter(person => !person.suspended);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    setBusy(true);
    setError('');
    try { await onSave({ name: value('name'), email: value('email'), permission: value('permission'), responsibleMemberId: value('responsible'), monthlyCost: value('cost') }); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the agent.'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} aria-labelledby="agent-form-title" className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border border-line bg-paper p-5 text-ink shadow-soft backdrop:bg-black/50 sm:p-6">
    <form className="grid gap-4" onSubmit={submit}>
      <h2 id="agent-form-title" className="flex items-center gap-2 text-xl font-semibold"><Bot size={21} />{agent ? 'Edit Agent' : 'Connect Agent'}</h2>
      <label className="grid gap-1 text-sm font-medium">Name<input className={input} name="name" required maxLength={100} defaultValue={agent?.name} /></label>
      <label className="grid gap-1 text-sm font-medium">Email<input className={input} name="email" type="email" required maxLength={254} defaultValue={agent?.email} /></label>
      <label className="grid gap-1 text-sm font-medium">Declared permission<select className={input} name="permission" defaultValue={agent?.permission ?? 'None'}>{permissions.map(permission => <option key={permission}>{permission}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-medium"><span id="agent-responsible-label">Responsible person</span><select aria-labelledby="agent-responsible-label" className={input} name="responsible" required defaultValue={active.some(person => person.id === agent?.responsible_member_id) ? agent?.responsible_member_id : ''}><option value="">Select a person</option>{active.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-medium">Monthly cost (EUR)<input className={input} name="cost" type="number" min="0" max="9999999.99" step="0.01" required defaultValue={agent?.monthly_cost_eur ?? 0} /></label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={button + ' !border-forest !bg-forest text-white'} disabled={busy || !active.length}>{busy ? 'Saving...' : agent ? 'Save changes' : 'Connect Agent'}</button></div>
    </form>
  </dialog>;
}
