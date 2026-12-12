const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

const origin = process.env.WORKSPACE_TEST_URL || 'http://127.0.0.1:5187';
const fixture = `
import { emptyMember, initialLevels, initialRewards, initialGuidePages } from '/src/data.ts';
const me = { ...emptyMember, id: 'qa', fullName: 'Taylor Morgan', preferredName: 'Taylor',
  employmentId: 'QA-1', jobRole: 'Developer', status: 'active', isAdmin: window.qaAdmin,
  contractType: 'CORE TEAM', benefitPrograms: ['FR Partners'], entraSetupCompleted: true };
let state = { members: [me], levels: initialLevels, rewards: initialRewards, guidePages: initialGuidePages,
  workRecords: [], scheduleShifts: [], scheduleCompletions: [], fileProjects: [{ id: 'test-project', name: 'Test Project', resources: [
    { id: 'doc', type: 'Document file', title: 'Project guide', url: 'https://example.com/doc' },
    { id: 'repo', type: 'GitHub resource', title: 'Game repository', url: 'https://github.com/example/game' },
  ] }], teamsInvites: [{ id: 'test-teams', audience: 'all', projects: [], memberIds: [], title: 'Test channel', url: 'https://teams.live.com/' }] };
export const isSupabaseConfigured = true;
export const supabase = { functions: { async invoke(name, { body }) {
  if (body.action === 'list_agents') return { data: { agents: [] }, error: null };
  if (body.action === 'connect_agent') return { data: { agent: { id: 'test-agent', name: body.name, email: body.email,
    permission: body.permission, responsible_member_id: body.responsibleMemberId, monthly_cost_eur: Number(body.monthlyCost), status: 'active' } }, error: null };
  if (body.action === 'update_agent') return { data: { agent: { id: 'test-agent', name: 'Dot', email: 'dot@example.com',
    permission: 'None', responsible_member_id: 'qa', monthly_cost_eur: 20, status: body.status } }, error: null };
  if (body.action === 'delete_agent') return { data: { ok: true }, error: null };
  if (name === 'upwork-oauth') return { data: { snapshot: { connected: false, contracts: [], timeEntries: [], profile: null } }, error: null };
  if (name === 'github-integration' || name === 'steam-integration') return { data: { snapshot: { connected: false } }, error: null };
  const replies = {
    load: { state }, policy_status: { consentRequired: false }, save: { entraSyncWarnings: [] },
    office: { requests: [], members: [] }, office_documents: { documents: [
      { id: 'own', member_id: 'qa', title: 'NDA test', status: 'pending_signer' },
      { id: 'review', member_id: 'other', recipient: 'Another member', title: 'GDPR test', status: 'pending_company' },
    ] }, timesheet: { timesheet: { entries: [], timer: null } },
  };
  return { data: replies[body.action] || {}, error: null };
} }, auth: { getSession: async () => ({ data: { session: null }, error: null }) } };
`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const errors = [];
  async function visit(width, admin, colorScheme = 'light') {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, reducedMotion: 'reduce' });
    await context.route(/^https:\/\//, route => route.abort());
    await context.route('**/src/supabase.ts', route => route.fulfill({ contentType: 'application/javascript', body: fixture }));
    await context.addInitScript(admin => {
      window.qaAdmin = admin;
      localStorage.setItem('flat-reality-workspace-session', JSON.stringify({ memberId: 'qa', token: 'test', authMethod: 'entra', expiresAt: Date.now() + 60_000 }));
    }, admin);
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.getByRole('heading', { name: 'Welcome back, Taylor' }).waitFor();
    return page;
  }
  const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  try {
    const desktop = await visit(1050, true);
    const nav = desktop.getByRole('navigation', { name: 'Workspace', exact: true });
    await desktop.getByRole('heading', { name: 'Needs attention' }).waitFor().catch(async error => {
      console.error(await desktop.locator('body').innerText(), errors);
      throw error;
    });
    await noOverflow(desktop);
    const teamsSetup = nav.getByRole('button', { name: 'Teams Access', exact: true });
    assert.equal(await teamsSetup.locator('img').count(), 1);
    await teamsSetup.click();
    await desktop.getByRole('textbox', { name: 'Microsoft account email' }).fill('test@example.com');
    await desktop.getByRole('button', { name: 'Request access', exact: true }).click();
    await desktop.getByRole('button', { name: 'Continue', exact: true }).click();
    const invites = desktop.locator('a[href^="https://teams.live.com/"]');
    for (const invite of await invites.all()) await invite.click();
    await nav.getByRole('button', { name: 'Resources', exact: true }).click();
    await teamsSetup.waitFor();
    assert.equal(await teamsSetup.locator('img, svg').count(), 0);
    await nav.getByRole('button', { name: 'SharePoint', exact: true }).click();
    await desktop.getByRole('link', { name: 'Project guide' }).waitFor();
    assert.equal(await desktop.getByRole('link', { name: 'Game repository' }).count(), 0);
    await desktop.getByRole('button', { name: 'Repositories', exact: true }).click();
    await desktop.getByRole('link', { name: 'Game repository' }).waitFor();
    await desktop.getByRole('button', { name: 'Downloads', exact: true }).click();
    await desktop.getByText('Steamworks.NET', { exact: true }).waitFor();
    await nav.getByRole('button', { name: 'Sign Documents' }).click();
    await desktop.getByRole('heading', { name: 'NDA test' }).waitFor();
    assert.equal(await desktop.getByRole('heading', { name: 'GDPR test' }).count(), 0);
    await desktop.getByRole('button', { name: 'Waiting for HR' }).click();
    assert.equal(await desktop.getByRole('heading', { name: 'NDA test' }).count(), 0);
    await nav.getByRole('button', { name: 'Review Queue' }).click();
    await desktop.getByRole('heading', { name: 'GDPR test' }).waitFor();
    await nav.getByRole('button', { name: 'People' }).click();
    await desktop.getByRole('heading', { name: 'People', exact: true }).waitFor();
    await desktop.locator('summary').filter({ hasText: 'Enroll User' }).click();
    await desktop.getByRole('button', { name: 'Connect Agent', exact: true }).click();
    const form = desktop.getByRole('dialog', { name: 'Connect Agent' });
    await form.getByLabel('Name', { exact: true }).fill('Dot');
    await form.getByLabel('Email', { exact: true }).fill('dot@example.com');
    await form.getByLabel('Responsible person', { exact: true }).selectOption('qa');
    await form.getByLabel('Monthly cost (EUR)', { exact: true }).fill('20');
    await form.getByRole('button', { name: 'Connect Agent', exact: true }).click();
    const agent = desktop.locator('.hr-agent-card').filter({ hasText: 'Dot' });
    await agent.waitFor();
    assert.match(await agent.innerText(), /Taylor/);
    await agent.getByLabel('Status for Dot').selectOption('suspended');
    await desktop.waitForFunction(() => document.querySelector('[aria-label="Status for Dot"]')?.value === 'suspended');
    desktop.once('dialog', dialog => dialog.accept());
    await agent.getByRole('button', { name: 'Delete Dot' }).click();
    await agent.waitFor({ state: 'detached' });
    await desktop.getByRole('button', { name: /Taylor.*QA-1/ }).click();
    assert.equal(await nav.isVisible(), true);
    await noOverflow(desktop);
    await desktop.getByRole('button', { name: 'Collapse sidebar' }).click();
    await nav.getByRole('button', { name: 'HR', exact: true }).click();
    await nav.getByRole('button', { name: 'People' }).waitFor();
    await desktop.getByRole('button', { name: 'Profile menu' }).click();
    await desktop.locator('.profile-quick-menu').getByRole('button', { name: 'profile', exact: true }).click();
    for (const label of ['Profile', 'Contact', 'Payments', 'Skills', 'Integrations']) {
      await desktop.locator('.profile-tabs').getByRole('button', { name: label, exact: true }).waitFor();
    }
    await desktop.locator('.profile-tabs').getByRole('button', { name: 'Integrations' }).click();
    await desktop.getByRole('heading', { name: 'Connected services' }).waitFor();
    await desktop.getByRole('heading', { name: 'Steamworks' }).waitFor();
    await noOverflow(desktop);
    const mobile = await visit(390, false);
    const mobileNav = mobile.locator('.mobile-tabbar');
    assert.deepEqual(await mobileNav.locator('button').allTextContents(), ['Home', 'Timesheet', 'Guide', 'eOffice', 'LevelUp!', 'Profile']);
    await mobile.getByRole('heading', { name: 'Jump To' }).waitFor();
    assert.equal(await mobile.getByRole('heading', { name: 'Needs attention' }).count(), 0);
    await mobileNav.getByRole('button', { name: 'eOffice' }).click();
    await mobile.getByRole('heading', { name: 'eOffice', exact: true }).waitFor();
    await noOverflow(mobile);
    const dark = await visit(1200, true, 'dark');
    const darkNav = dark.getByRole('navigation', { name: 'Workspace', exact: true });
    await dark.getByRole('heading', { name: 'Needs attention' }).waitFor();
    const surfaces = await dark.evaluate(() => ['html', '.workspace-sidebar', '.desktop-attention'].map(selector =>
      getComputedStyle(document.querySelector(selector)).backgroundColor));
    assert.equal(new Set(surfaces).size, 3, 'dark canvas, sidebar and panel should be distinct');
    await darkNav.getByRole('button', { name: 'People', exact: true }).click();
    const enroll = dark.locator('summary').filter({ hasText: 'Enroll User' });
    const colors = await enroll.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    const luminance = color => color.match(/\d+/g).slice(0, 3).map(Number).map(n => n / 255)
      .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
      .reduce((sum, n, index) => sum + n * [.2126, .7152, .0722][index], 0);
    const [low, high] = colors.map(luminance).sort((a, b) => a - b);
    assert.ok((high + .05) / (low + .05) >= 4.5, 'dark primary command must remain readable');
    await noOverflow(dark);
    assert.deepEqual(errors, []);
    console.log('Desktop HR, sidebar, profile and unchanged mobile navigation passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
