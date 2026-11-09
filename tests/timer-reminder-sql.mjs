import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '../work/email-tools/node_modules/@electric-sql/pglite/dist/index.js';

const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;
  create table workspace_state(id text primary key,state jsonb,updated_at timestamptz);
  create table workspace_sessions(token_hash text primary key,member_id text,expires_at timestamptz,idle_expires_at timestamptz,auth_method text);`);
const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
await db.exec(await migration('20261030133450_workspace_timesheets'));
await db.exec((await migration('20261102160301_workspace_email_automation')).split('-- Reuse the existing private cron token;')[0]);
await db.exec(await migration('20261109210801_timer_reminder'));

await db.transaction(async tx => {
  const cases = [
    ['expired', '4 hours', '-1 hour', null, true],
    ['idle-expired', '4 hours', '1 hour', '-1 minute', true],
    ['still-active', '4 hours', '1 hour', '1 minute', false],
    ['exactly-three', '3 hours', '-1 minute', null, false],
    ['stopped', '4 hours', '-1 hour', null, false],
    ['unbound', '4 hours', '-1 hour', null, false],
  ];
  await tx.query(`insert into workspace_state values('workspace',$1,now())`, [JSON.stringify({ members: cases.map(([id]) => ({ id, entraEmail: `${id}@example.org`, status: 'active' })), workRecords: [] })]);
  for (const [id, elapsed, expiry, idle] of cases) {
    await tx.query(`insert into workspace_sessions values($1,$1,now()+$2::interval,now()+$3::interval,'entra')`, [id, expiry, idle]);
    await tx.query(`insert into workspace_timesheets(member_id,timer_session_hash,document) values($1,$2,jsonb_build_object('entries','[]'::jsonb,'timer',jsonb_strip_nulls(jsonb_build_object('id','session-timer','start',now()-$3::interval,'end',case when $1='stopped' then now() end))))`, [id, id === 'unbound' ? null : id, elapsed]);
  }
  await tx.exec(`insert into workspace_sessions values('other-browser','expired',now()+interval '1 day',now()+interval '1 hour','entra');
    insert into workspace_email_queue(dedupe_key,member_id,recipient,content) values('unrelated','expired','expired@example.org','{"kind":"announcement"}');
    select workspace_queue_timer_reminders(); select workspace_queue_timer_reminders();`);
  const claimed = (await tx.query('select member_id from workspace_claim_timer_reminders() order by member_id')).rows;
  assert.deepEqual(claimed.map(row => row.member_id), cases.filter(row => row[4]).map(row => row[0]).sort());
  await tx.exec(`update workspace_timesheets set document=jsonb_set(document,'{timer}','null') where member_id='expired'`);
  assert.equal((await tx.query(`select workspace_timer_reminder_eligible('expired','timer-reminder:expired:session-timer') as eligible`)).rows[0].eligible, false);
  await tx.exec(`delete from workspace_email_queue where dedupe_key like 'timer-reminder:%'; select workspace_queue_timer_reminders()`);
  assert.equal((await tx.query('select count(*)::int as count from workspace_email_queue')).rows[0].count, 1);
});
await db.exec('set role anon');
await assert.rejects(db.query('select workspace_queue_timer_reminders()'), /permission denied/);
await db.close();
console.log('Timer reminder SQL checks passed.');
