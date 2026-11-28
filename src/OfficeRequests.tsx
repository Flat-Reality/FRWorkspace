import { useState } from "react";
import { fileBase64, officeCommand } from './office-client';
import {
  ArrowLeft,
  CalendarDays,
  HeartPulse,
  Palmtree,
  Brain,
  FileText,
  Save,
} from "lucide-react";
import type { WorkspaceMember } from "./types";

type Kind = "pause" | "sick" | "mental";
type Draft = {
  id: string;
  kind: Kind;
  start: string;
  end: string;
  note: string;
  savedAt: string;
};
const options = {
  pause: {
    title: "Schedule a Pause",
    subtitle: "Plan some time away",
    icon: Palmtree,
    image: "pause.png",
  },
  sick: {
    title: "Sick Leave",
    subtitle: "Rest and recover",
    icon: HeartPulse,
    image: "sick.png",
  },
  mental: {
    title: "Mental Health Days",
    subtitle: "Make space to recharge",
    icon: Brain,
    image: "mental.png",
  },
};
const asset = (name: string) =>
  `${import.meta.env.BASE_URL}resources/eoffice/${name}`;
const field =
  "h-12 w-full min-w-0 rounded-lg border border-line bg-paper px-3 outline-none focus:border-forest focus:ring-2 focus:ring-forest/10";
const daysBetween = (a: string, b: string) =>
  a && b
    ? Math.round(
        (Date.parse(`${b}T12:00Z`) - Date.parse(`${a}T12:00Z`)) / 86400000,
      ) + 1
    : 0;

export function OfficeRequests({ member, onSubmitted }: { member: WorkspaceMember; onSubmitted?: () => Promise<void> }) {
  const storageKey = `workspace-office-drafts:${member.id}`;
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) || "[]");
      return Array.isArray(value)
        ? value.filter(
            (d: Draft) => d && d.kind in options && typeof d.start === "string",
          )
        : [];
    } catch {
      return [];
    }
  });
  const [kind, setKind] = useState<Kind | null>(null);
  const [id, setId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const [certificate, setCertificate] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [certificateConsent, setCertificateConsent] = useState(false);
  async function submit() {
    if(sending||!kind)return;
    if(!start||(end&&end<start)||(kind!=='pause'&&!end)){setError('Choose a valid start and end date.');return;}
    if(kind==='sick'&&(!certificate||!certificateConsent)){setError('Select a medical certificate and consent to confidential review.');return;}
    setSending(true);setError('');setMessage('');
    try {
      await officeCommand('submit',{id,kind,start,end,note:kind==='pause'?note:'',certificateConsent,file:certificate?await fileBase64(certificate):undefined});
      const next=drafts.filter(d=>d.id!==id);setDrafts(next);try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{/* The server submission is already durable. */}
      setKind(null);setCertificate(null);setMessage('Request submitted. Administrator notifications are queued for delivery. Your status changes only after approval.');
      await onSubmitted?.();
    }catch(e){setError(e instanceof Error?e.message:'Could not submit your request. Your form is preserved.');}
    finally{setSending(false);}
  }
  function open(next: Kind, draft?: Draft) {
    setKind(next);
    setId(draft?.id || crypto.randomUUID());
    setStart(draft?.start || "");
    setEnd(draft?.end || "");
    setNote(draft?.note || "");
    setCertificate(null);
    setCertificateConsent(false);
    setError("");
    setMessage("");
  }
  function save() {
    if (!kind) return;
    if (!start || (end && end < start)) {
      setError("Choose a start date and an end date on or after the start.");
      return;
    }
    const next: Draft = {
      id,
      kind,
      start,
      end,
      note: kind === "pause" ? note : "",
      savedAt: new Date().toISOString(),
    };
    const updated = [next, ...drafts.filter((d) => d.id !== id)];
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setDrafts(updated);
      setError("");
      setMessage(
        "Draft saved in this browser. It has not been submitted or emailed. Medical files are not saved with drafts.",
      );
    } catch {
      setError(
        "This browser could not save the draft. Your form is still open.",
      );
    }
  }
  const days = daysBetween(start, end || start);
  const config = kind ? options[kind] : null;
  return (
    <section className="grid gap-5" aria-labelledby="office-request-title">
      <div>
        <h2 id="office-request-title" className="text-xl font-semibold">
          Time away & wellbeing
        </h2>
        <p className="mt-2 text-sm text-zinc-500">
          Plan a pause, request sick leave support, or take time for your mental
          health.
        </p>
      </div>
      {!kind && message && <p role="status" className="rounded-lg bg-forest/10 p-4 text-sm text-forest">{message}</p>}
      <div className="grid gap-4 md:grid-cols-3">
        {(Object.keys(options) as Kind[]).map((key) => {
          const item = options[key];
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={key}
              aria-pressed={kind === key}
              onClick={() => open(key)}
              className={`overflow-hidden rounded-xl border bg-paper text-left shadow-soft transition hover:-translate-y-1 ${kind === key ? "border-forest ring-2 ring-forest/10" : "border-line"}`}
            >
              <img
                src={asset(item.image)}
                alt=""
                className="aspect-[16/9] w-full object-cover"
              />
              <span className="flex items-center gap-3 p-4">
                <Icon size={23} className="shrink-0 text-forest" />
                <span>
                  <span className="block font-semibold">{item.title}</span>
                  <span className="mt-1 block text-xs text-zinc-500">
                    {item.subtitle}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {kind && config && (
        <article className="overflow-hidden rounded-xl border border-line bg-paper shadow-soft">
          <div className="grid md:grid-cols-[1fr_1.2fr]">
            <img
              src={asset(config.image)}
              alt=""
              className="h-48 w-full object-cover md:h-full"
            />
            <div className="p-6 sm:p-8">
              <button
                type="button"
                className="mb-4 inline-flex items-center gap-2 text-sm text-zinc-500"
                onClick={() => setKind(null)}
              >
                <ArrowLeft size={15} />
                Back to eOffice
              </button>
              <h3 className="text-2xl font-semibold">{config.title}</h3>
              <div className="mt-4 grid gap-3 text-sm leading-6 text-zinc-600">
                {kind === "pause" && (
                  <>
                    <p>
                      Choose the period you would like to pause your work. You
                      can leave the end date open if your return date is not
                      known yet.
                    </p>
                    <p>
                      Payment or financial assistance is not implied by a pause
                      request.
                    </p>
                  </>
                )}
                {kind === "sick" && (
                  <>
                    <p>
                      Flat Reality may consider financial support during
                      incapacity for work when supported by a medical
                      certificate.
                    </p>
                    <p>
                      Up to <strong>20 paid calendar days per year</strong>,
                      after at least <strong>3 months of employment</strong>.
                      The first <strong>3 days of sick leave are unpaid</strong>
                      .
                    </p>
                    <p>
                      Any allowance is reviewed individually based on average
                      monthly earnings. There is no guaranteed minimum payment.
                    </p>
                  </>
                )}
                {kind === "mental" && (
                  <>
                    <p>
                      Take up to <strong>5 calendar days per year</strong> to
                      recover mentally. No reason or medical certificate is
                      required.
                    </p>
                    <p>
                      Financial support is available for consideration after at
                      least <strong>3 months of employment</strong>. Any
                      allowance depends on average monthly earnings; there is no
                      guaranteed minimum payment.
                    </p>
                    <p>
                      Unused days expire at the end of the calendar year.
                      Meetings and deadlines should be adjusted for your time
                      away. We recommend enabling Do Not Disturb in your work
                      apps.
                    </p>
                  </>
                )}
                {kind !== "pause" && (
                  <p>
                    Approved financial assistance is included in monthly payroll
                    and reported as standard income. The company typically does
                    not withhold this assistance.
                  </p>
                )}
              </div>
            </div>
          </div>
          <form
            className="grid gap-5 border-t border-line p-6 sm:p-8"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h4 className="flex items-center gap-2 font-semibold">
                <CalendarDays size={19} className="text-forest" />
                Your period
              </h4>
              <span className="rounded-full bg-forest/10 px-3 py-1 text-xs font-semibold text-forest">
                Draft
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm font-medium">
                {kind === "sick"
                  ? "Official start date of incapacity"
                  : "Start date"}{" "}
                *
                <input
                  className={field}
                  type="date"
                  required
                  value={start}
                  onChange={(e) => {
                    setStart(e.target.value);
                    setMessage("");
                  }}
                />
              </label>
              <label className="grid gap-2 text-sm font-medium">
                End date{" "}
                {kind === "pause" || kind === "sick" ? "(if known)" : "*"}
                <input
                  className={field}
                  type="date"
                  min={start || undefined}
                  required={kind === "mental"}
                  value={end}
                  onChange={(e) => {
                    setEnd(e.target.value);
                    setMessage("");
                  }}
                />
              </label>
            </div>
            {start && days > 0 && (
              <p className="rounded-lg bg-mist p-4 text-sm">
                {end
                  ? `${days} calendar day${days === 1 ? "" : "s"} (both dates included)`
                  : "Open-ended period; return date to be confirmed."}
                {kind === "mental" && days > 5 && (
                  <span className="mt-2 block text-amber-700">
                    Mental health allowance is 5 calendar days in each year. Requests spanning New Year are checked separately for each year.
                  </span>
                )}
                <span className="mt-1 block text-xs text-zinc-500">
                  Previously approved days and remaining annual allowance will
                  be checked during review.
                </span>
              </p>
            )}
            {kind === "sick" && (
              <label className="grid gap-2 rounded-lg border border-dashed border-line p-5 text-sm font-medium">
                Medical certificate *
                <span className="text-xs font-normal text-zinc-500">
                  Required for coverage review. PDF, JPEG or PNG, up to 10 MB.
                  Do not include medical details in a message.
                </span>
                <input
                  key={id}
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (
                      file &&
                      (file.size > 10 * 1024 * 1024 ||
                        ![
                          "application/pdf",
                          "image/jpeg",
                          "image/png",
                        ].includes(file.type))
                    ) {
                      setError("Choose a PDF, JPEG or PNG up to 10 MB.");
                      e.target.value = "";
                      setCertificate(null);
                    } else {
                      setCertificate(file || null);
                      setError("");
                    }
                  }}
                />
                {certificate && (
                  <span className="text-xs text-zinc-500">
                    The file will be uploaded privately when you submit. Only you and authorized administrators can access it.
                  </span>
                )}
              </label>
            )}
            {kind === 'sick' && <label className="flex gap-3 text-sm text-zinc-600"><input className="mt-1 accent-[#7F00FF]" type="checkbox" checked={certificateConsent} onChange={e=>setCertificateConsent(e.target.checked)} />I agree to confidential review of this medical certificate for my sick leave and coverage request. The file will not be attached to notification emails.</label>}
            {kind === "pause" && (
              <label className="grid gap-2 text-sm font-medium">
                Message (optional)
                <textarea
                  className="min-h-24 rounded-lg border border-line bg-paper p-3 focus:border-forest"
                  maxLength={2000}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setMessage("");
                  }}
                  placeholder="Anything you would like your reviewer to know"
                />
              </label>
            )}
            <div className="rounded-lg bg-mist p-4 text-sm text-zinc-600">
              Submission creates an eOffice request and notifies administrators. After approval, your account status will follow the approved dates. Saving a draft does not submit it.
            </div>
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
            {message && (
              <p role="status" className="text-sm text-forest">
                {message}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={sending}
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-forest px-4 text-sm font-semibold text-forest"
              >
                <Save size={16} />
                Save draft
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={()=>void submit()}
                className="h-11 rounded-lg bg-forest px-5 text-sm font-semibold text-white disabled:opacity-40"
              >
                {sending?'Submitting…':'Submit for review'}
              </button>
            </div>
          </form>
        </article>
      )}
      {!!drafts.length && (
        <div className="rounded-xl border border-line bg-paper p-5">
          <h3 className="flex items-center gap-2 font-semibold">
            <FileText size={18} className="text-forest" />
            Your drafts
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            Saved in this browser for your account. Not submitted.
          </p>
          <div className="mt-4 grid gap-2">
            {drafts.map((d) => (
              <button
                key={d.id}
                onClick={() => open(d.kind, d)}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-4 text-left text-sm"
              >
                <span>
                  <strong>{options[d.kind].title}</strong>
                  <span className="mt-1 block text-zinc-500">
                    {d.start}
                    {d.end ? ` → ${d.end}` : " · End date not set"}
                  </span>
                </span>
                <span className="text-xs font-semibold text-forest">
                  Continue draft
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
