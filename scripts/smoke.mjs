// Loads every page in a headless browser with a mocked Trello client and fails
// on any JavaScript error. Run: npm run smoke   (needs Playwright + Chromium)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 8765;
const BASE = `http://127.0.0.1:${PORT}`;

const MOCK = `
(() => {
  const data = {};
  const bucket = (scope) => (data[scope] ||= { shared: {} }).shared;
  const cardsList = [
    { id: 'c1', name: 'Acme Ltd — year end', desc: 'Client sends records by email.\\n- bank statements\\n- sales invoices', url: 'https://trello.com/c/abc123', attachments: [{ name: 'Engagement letter.pdf', url: 'https://example.com/el.pdf' }], idList: 'l1', idShort: 7, dueComplete: false, labels: [{ id: 'lb1', name: 'VAT', color: 'green' }], members: [], due: '2026-12-01T17:00:00.000Z', dateLastActivity: '2026-11-20T10:00:00.000Z', badges: { checkItems: 4, checkItemsChecked: 3 } },
    { id: 'c2', name: 'Beta Ltd — bookkeeping', idList: 'l2', idShort: 8, dueComplete: true, labels: [], members: [], dateLastActivity: '2026-11-19T10:00:00.000Z', badges: { checkItems: 0, checkItemsChecked: 0 } }
  ];
  function makeT() {
    return {
      get: async (scope, vis, key, def) => (key in bucket(scope) ? bucket(scope)[key] : def),
      set: async (scope, vis, key, val) => { bucket(scope)[key] = val; },
      remove: async (scope, vis, key) => { delete bucket(scope)[key]; },
      getAll: async () => data,
      card: async () => ({ ...cardsList[0] }),
      cards: async () => cardsList,
      lists: async () => [{ id: 'l1', name: 'To do' }, { id: 'l2', name: 'Done' }],
      list: async () => ({ id: 'l1', name: 'To do' }),
      board: async () => ({ id: 'b1', name: 'Board', labels: [{ id: 'lb1', name: 'VAT', color: 'green' }], members: [{ id: 'm1', fullName: 'Ann Example', username: 'ann' }] }),
      member: async () => ({ id: 'm1', fullName: 'Ann Example', username: 'ann' }),
      arg: (k) => new URLSearchParams(location.search).get(k),
      render: (fn) => { window.__render = fn; return fn(); },
      sizeTo: async () => {}, signUrl: (u) => u, popup: async (o) => { window.__lastPopup = o; }, modal: async (o) => { window.__lastModal = o; }, closePopup: async () => {}, closeModal: async () => {},
      showCard: async () => {}, alert: () => {},
      getOAuth2ApiClient: () => ({ getAccessToken: async () => window.__token || null, authorize: async () => {}, redirectUriCallback: async () => {} })
    };
  }
  window.TrelloPowerUp = {
    initialize: (caps) => { window.__caps = caps; },
    iframe: () => makeT()
  };
  window.__makeT = makeT;

  window.__seed = () => {
    bucket('card').priority = 'high';
    bucket('card').company = { number: '00000006', name: 'TEST LTD', status: 'active', accountsDue: '2026-12-31', csDue: '2026-11-30', accountsMadeUpTo: '2026-03-31', ctPaymentDue: '2027-01-01', officers: [{ n: 'DOE, Jane', r: 'director', a: '2010-01-01' }], fetchedAt: Date.now() };
    bucket('card').crm = { vat: { on: true, stage: 'In progress', period: '2026-06-30' }, accounts: { on: true, stage: 'Filed', period: '2026-03-31' } };
    bucket('card').children = ['c2'];
    bucket('card').views = { total: 3, viewers: { m1: { n: 'Ann Example', u: 'ann', at: Date.now(), c: 3 } } };
    bucket('card').schedule = [{ id: 'x', type: 'archive', temp: true, at: Date.now() + 86400000 }];
    bucket('c1').priority = 'urgent'; bucket('c1').crm = bucket('card').crm; bucket('c1').company = bucket('card').company; bucket('c1').views = bucket('card').views;
    bucket('board').routines = [{ id: 'r1', name: 'VAT quarter', steps: ['Request records', '↳ Chase if late', 'Prepare return'] }];
    bucket('board').audit = { members: { m1: { n: 'Ann Example', u: 'ann', first: Date.now() - 1e8, last: Date.now(), v: 4 } }, log: [{ m: 'm1', at: Date.now() }] };
    bucket('board').scheduleLog = [{ at: Date.now(), card: 'Old card', what: 'Archive', ok: true }];
  };
  if (window.__autoSeed) window.__seed();
  if (window.__initCompany) bucket('card').company = window.__initCompany;
})();`;

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', 'public'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const problems = [];
const browser = await chromium.launch();
const context = await browser.newContext();
await context.route('https://p.trellocdn.com/power-up.min.js', (route) => route.fulfill({ contentType: 'application/javascript', body: MOCK }));

async function visit(path, seed, after) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('requestfailed', (r) => { if (!r.url().includes('trellocdn')) errors.push(`request failed: ${r.url()}`); });
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  if (seed) { await page.evaluate(() => { window.__seed(); return window.__render ? window.__render() : null; }); await page.waitForTimeout(300); }
  if (after) await after(page, errors);
  await page.waitForTimeout(200);
  const text = (await page.textContent('body')).trim().replace(/\s+/g, ' ').slice(0, 90);
  console.log(`${errors.length ? '✗' : '✓'} ${path}  ${text}`);
  errors.forEach((e) => problems.push(`${path}: ${e}`));
  await page.close();
}

// Connector: every capability must resolve with the mocked client.
await visit('/index.html', false, async (page, errors) => {
  const result = await page.evaluate(async () => {
    const t = window.__makeT();
    window.__seed();
    const out = {};
    for (const [name, fn] of Object.entries(window.__caps)) {
      try {
        if (name === 'board-buttons') { const bs = await fn(t); for (const b of bs) { window.__lastModal = null; await b.callback(t); const o = window.__lastModal || window.__lastPopup; const r = await fetch(o.url); if (r.status !== 200) throw new Error(`${b.text} opens ${o.url} (${r.status})`); } out[name] = bs.map((b) => b.text); }
        else if (name === 'list-sorters') { const s = await fn(t); out[name] = await s[0].callback(t, { cards: await t.cards() }); }
        else if (['show-settings', 'show-authorization', 'on-enable', 'remove-data'].includes(name)) { await fn(t); out[name] = 'ok'; }
        else out[name] = await fn(t);
      } catch (e) { out[name] = `ERROR ${e.message}`; }
    }
    // Feature switches: per-card override, then board default.
    await t.set('card', 'shared', 'features', { priority: true, company: false, crm: true, subtasks: true, checklist: true, history: true, viewers: true, schedule: false, routines: true });
    out.__afterOverride = { badges: (await window.__caps['card-badges'](t)).map((b) => b.text), buttons: (await window.__caps['card-buttons'](t)).map((b) => b.text) };
    await t.remove('card', 'shared', 'features');
    await t.set('board', 'shared', 'settings', { defaults: { crm: false } });
    out.__afterDefault = { badges: (await window.__caps['card-badges'](t)).map((b) => b.text) };
    await t.remove('board', 'shared', 'settings');
    return out;
  });
  const ov = result.__afterOverride;
  if (ov.badges.some((b) => /Accounts|Temp/.test(b)) || ov.buttons.some((b) => /Schedule|Temporary/.test(b))) errors.push(`feature override not respected: ${JSON.stringify(ov)}`);
  if (!ov.badges.some((b) => b.startsWith('⬆'))) errors.push('priority badge should remain with override');
  if (result.__afterDefault.badges.some((b) => b.startsWith('VAT'))) errors.push(`board default not respected: ${JSON.stringify(result.__afterDefault)}`);
  console.log('  after override:', ov.badges.join(' | '), '//', ov.buttons.join(' | '));
  delete result.__afterOverride; delete result.__afterDefault;
  for (const [k, v] of Object.entries(result)) {
    if (typeof v === 'string' && v.startsWith('ERROR')) errors.push(`${k}: ${v}`);
  }
  const badges = result['card-badges'] || [];
  if (!Array.isArray(badges) || badges.length < 4) errors.push(`expected several card badges, got ${JSON.stringify(badges)}`);
  console.log('  capabilities:', Object.keys(result).join(', '));
  console.log('  card-badges:', badges.map((b) => b.text).join(' | '));
  console.log('  sorter:', JSON.stringify(result['list-sorters']));
});

await visit('/views/card-back.html', true, async (page, errors) => {
  const count = await page.locator('.tabs button.tab').count();
  for (let i = 0; i < count; i += 1) {
    await page.locator('.tabs button.tab').nth(i).click();
    await page.waitForTimeout(300);
    const label = await page.locator('.tabs button.tab').nth(i).textContent();
    const body = (await page.locator('#tab-body').textContent()).trim().replace(/\s+/g, ' ').slice(0, 70);
    console.log(`  tab ${label}: ${body}`);
  }
  // Several tabs at once: toggle mode, pick three, switch layout, remember it, go back to one.
  await page.locator('.tab-tool', { hasText: 'Several tabs' }).click();
  await page.locator('.tabs button.tab', { hasText: 'Company' }).click();
  await page.locator('.tabs button.tab', { hasText: 'Client stages' }).click();
  await page.locator('.tabs button.tab', { hasText: 'Subtasks' }).click();
  await page.waitForTimeout(300);
  const panels = await page.locator('#tab-body .panel > header span').allTextContents();
  console.log(`  several tabs: ${panels.join(' | ')}`);
  if (panels.length < 3 || !panels.includes('Company') || !panels.includes('Client stages') || !panels.includes('Subtasks')) errors.push(`several tabs not shown: ${panels.join(', ')}`);
  if (!(await page.locator('#tab-body.panels.stack').count())) errors.push('panels should be stacked');
  // Move panels up and down; the tab bar follows.
  const panelOrder = () => page.locator('#tab-body .panel > header > span:first-child').allTextContents();
  const before = await panelOrder();
  await page.locator('button[aria-label="Move Subtasks up"]').click();
  await page.waitForTimeout(200);
  const after = await panelOrder();
  const si = before.indexOf('Subtasks');
  if (after[si - 1] !== 'Subtasks' || after[si] !== before[si - 1]) errors.push(`Move up did not swap panels: ${before.join(',')} -> ${after.join(',')}`);
  if (!(await page.locator(`button[aria-label="Move ${after[0]} up"]`).isDisabled())) errors.push('the top panel cannot move further up');
  const bar = (await page.locator('.tabs button.tab').allTextContents()).map((x) => x.replace(/^[☑☐]/, ''));
  if (bar.indexOf('Subtasks') > bar.indexOf(after[si])) errors.push(`tab bar should follow the panel order: ${bar.join(',')}`);
  await page.locator('button[aria-label="Move Subtasks down"]').click();
  await page.waitForTimeout(200);
  if ((await panelOrder()).join(',') !== before.join(',')) errors.push('Move down did not undo Move up');
  await page.locator('button[aria-label="Move Company down"]').click();
  await page.waitForTimeout(200);
  const moved = await panelOrder();
  const savedOrder = await page.evaluate(() => JSON.parse(localStorage.getItem('keel:card-panels')).order);
  if (!savedOrder || savedOrder.indexOf('company') < savedOrder.indexOf(moved[0].toLowerCase().includes('client') ? 'crm' : moved[0].toLowerCase())) errors.push(`panel order not remembered: ${JSON.stringify(savedOrder)}`);
  console.log(`  panel order: ${before.join(' > ')}  then  ${moved.join(' > ')}`);
  if (process.env.SHOTS) { await page.setViewportSize({ width: 760, height: 900 }); await page.screenshot({ path: `${process.env.SHOTS}/card-several.png`, fullPage: true }); }
  if (await page.locator('.tab-tool', { hasText: /Side by side|Stack/ }).count()) errors.push('there should be no side-by-side layout any more');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('keel:card-panels')));
  if (!saved.several || saved.open.length < 3) errors.push(`panel choice not remembered: ${JSON.stringify(saved)}`);
  await page.locator('button[aria-label="Hide Subtasks"]').click();
  await page.waitForTimeout(200);
  if (await page.locator('.panel > header', { hasText: 'Subtasks' }).count()) errors.push('× did not hide the panel');
  await page.locator('.tab-tool', { hasText: 'One tab' }).click();
  await page.waitForTimeout(200);
  if (await page.locator('#tab-body .panel').count()) errors.push('one-tab mode still shows panels');
  // Ctrl-click adds a panel straight away.
  await page.locator('.tabs button.tab', { hasText: 'Who viewed' }).click({ modifiers: ['Control'] });
  await page.waitForTimeout(200);
  if ((await page.locator('#tab-body .panel').count()) !== 2) errors.push('Ctrl-click should add a second panel');
  await page.evaluate(() => localStorage.removeItem('keel:card-panels'));
  await page.locator('.tab-tool', { hasText: 'One tab' }).click();
  // Client stages: changing the stage records today's date; the date can be typed key by key
  // (every digit kept) and must be 2020 or later; the period end comes from the card title.
  await page.locator('.tabs button.tab', { hasText: 'Client stages' }).click();
  await page.waitForTimeout(300);
  if (await page.locator('input[aria-label="VAT return period end"]').count()) errors.push('the period end box should be gone');
  if (!/Period end: .*saved earlier/.test(await page.locator('#tab-body').textContent())) errors.push('should explain where the period end comes from');
  await page.locator('select[aria-label="VAT return stage"]').selectOption('Review');
  await page.waitForTimeout(300);
  const todayIso = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  let crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if (crmNow.vat.stage !== 'Review' || crmNow.vat.changed !== todayIso) errors.push(`stage change not dated: ${JSON.stringify(crmNow.vat)}`);
  if ((await page.locator('input[aria-label="VAT return stage changed"]').inputValue()) !== todayIso) errors.push('stage changed box should show today');
  await page.locator('.track', { hasText: 'VAT return' }).locator('button', { hasText: 'Next stage' }).click();
  await page.waitForTimeout(300);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if (crmNow.vat.stage !== 'Sent for approval') errors.push(`Next stage did not move on: ${crmNow.vat.stage}`);
  const changedBox = page.locator('input[aria-label="VAT return stage changed"]');
  if ((await changedBox.getAttribute('min')) !== '2020-01-01') errors.push('stage changed date should not allow dates before 2020');
  await changedBox.focus();
  for (const k of '09302026') { await page.keyboard.type(k); await page.waitForTimeout(80); }
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  console.log(`  stage changed typed key by key: ${crmNow.vat.changed}`);
  if (crmNow.vat.changed !== '2026-09-30') errors.push(`typing the year lost digits: saved ${crmNow.vat.changed}`);
  const box2 = page.locator('input[aria-label="VAT return stage changed"]');
  await box2.fill('2019-03-31');
  await box2.press('Enter');
  await page.waitForTimeout(400);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if (crmNow.vat.changed !== '2026-09-30') errors.push(`a 2019 date should be refused, saved ${crmNow.vat.changed}`);
  // Leaving a half-typed date keeps the saved one.
  const box3 = page.locator('input[aria-label="VAT return stage changed"]');
  await box3.focus();
  await page.keyboard.type('0');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(400);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if (crmNow.vat.changed !== '2026-09-30') errors.push(`a half-typed date should not clear the saved one, saved ${crmNow.vat.changed}`);
  // Choose the tracks that apply: turn VAT off (not VAT registered), PAYE on.
  const chip = (name) => page.locator('.track-picker button', { hasText: name });
  if ((await chip('VAT return').getAttribute('aria-pressed')) !== 'true') errors.push('VAT should start selected (seeded)');
  await chip('VAT return').click();
  await page.waitForTimeout(300);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if (crmNow.vat.on !== false || crmNow.vat.stage !== 'Sent for approval') errors.push(`turning VAT off should keep its data but stop tracking: ${JSON.stringify(crmNow.vat)}`);
  if (await page.locator('.track', { hasText: 'VAT return' }).count()) errors.push('an unselected track should be hidden');
  await chip('PAYE').click();
  await page.waitForTimeout(300);
  if (!(await page.locator('.track', { hasText: 'PAYE / payroll' }).count())) errors.push('selecting PAYE should show it');
  // Collapse a track, then collapse/expand all.
  await page.locator('.track', { hasText: 'PAYE / payroll' }).locator('.track-toggle').click();
  await page.waitForTimeout(200);
  if (await page.locator('.track', { hasText: 'PAYE / payroll' }).locator('select').count()) errors.push('collapsed track still shows its details');
  const collapsedSaved = await page.evaluate(() => JSON.parse(localStorage.getItem('keel:crm-collapsed')));
  if (!collapsedSaved || !Object.values(collapsedSaved)[0].includes('paye')) errors.push(`collapse not remembered: ${JSON.stringify(collapsedSaved)}`);
  await page.locator('.track-picker button', { hasText: 'Collapse all' }).click();
  await page.waitForTimeout(200);
  if (await page.locator('.track select').count()) errors.push('Collapse all left details open');
  await page.locator('.track-picker button', { hasText: 'Expand all' }).click();
  await page.waitForTimeout(200);
  if ((await page.locator('.track').count()) !== (await page.locator('.track select').count())) errors.push('Expand all left tracks collapsed');
  // Deadline: automatic, set by hand (typed key by key), back to automatic.
  const acc = page.locator('input[aria-label="Year-end accounts deadline"]');
  if ((await acc.inputValue()) !== '2026-12-31') errors.push(`accounts deadline should start automatic (2026-12-31), got ${await acc.inputValue()}`);
  await acc.focus();
  for (const k of '01152027') await page.keyboard.type(k);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if (crmNow.accounts.deadline !== '2027-01-15') errors.push(`hand-set deadline not saved: ${JSON.stringify(crmNow.accounts)}`);
  if (!(await page.locator('.track', { hasText: 'Year-end accounts' }).locator('.pill', { hasText: 'Set by hand' }).count())) errors.push('hand-set deadline should be marked');
  await page.locator('.track', { hasText: 'Year-end accounts' }).locator('button', { hasText: 'Use automatic' }).click();
  await page.waitForTimeout(300);
  crmNow = await page.evaluate(() => window.__makeT().get('card', 'shared', 'crm'));
  if ('deadline' in crmNow.accounts) errors.push('Use automatic should remove the hand-set deadline');
  if ((await page.locator('input[aria-label="Year-end accounts deadline"]').inputValue()) !== '2026-12-31') errors.push('deadline box should show the automatic date again');
  if (process.env.SHOTS) {
    await page.locator('.track', { hasText: 'PAYE / payroll' }).locator('.track-toggle').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${process.env.SHOTS}/client-stages.png`, fullPage: true });
  }
  await page.evaluate(() => localStorage.removeItem('keel:crm-collapsed'));
});
// Company tab: search by name, pick a result, snapshot is saved; a pre-search worker gives a clear message.
const PROXY = 'https://proxy.test';
const companyJson = { number: 'SC000001', name: 'ACME (SCOTLAND) LTD', status: 'active', type: 'ltd', incorporated: '2001-02-03', address: '2 Road, Glasgow', sic: [],
  accounts: { nextDue: '2026-12-31', nextMadeUpTo: '2026-03-31', overdue: false, lastMadeUpTo: '2025-03-31', ard: '31/03' },
  confirmation: { nextDue: '2026-12-01', nextMadeUpTo: '2026-11-17', overdue: false }, officers: [] };
let oldWorker = false;
const proxyCalls = [];
const fakeWorker = (route) => {
  proxyCalls.push(route.request().url());
  const url = new URL(route.request().url());
  const reply = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  if (url.pathname === '/search') return oldWorker ? reply(404, { error: 'Use /company/{companyNumber}' }) : reply(200, { items: [
    { number: 'SC000001', name: 'ACME (SCOTLAND) LTD', status: 'active', incorporated: '2001-02-03', address: '2 Road, Glasgow' },
    { number: '00000099', name: 'ACME OLD LTD', status: 'dissolved', address: '9 Lane, Leeds' }] });
  if (url.pathname === '/company/SC000001') return reply(200, companyJson);
  return reply(404, { error: 'Company not found' });
};
await context.route(`${PROXY}/**`, fakeWorker);
await context.route('https://trello-companies-house-proxy.kabooom.workers.dev/**', fakeWorker);
await visit('/views/card-back.html', false, async (page, errors) => {
  // No board Proxy URL saved: the built-in CH_PROXY_URL is used.
  await page.locator('.tabs button', { hasText: 'Company' }).click();
  await page.locator('#tab-body input[type=text]').fill('acme');
  await page.locator('#tab-body button.primary').click();
  await page.locator('#tab-body .card-list li').first().waitFor();
  if (!proxyCalls.some((u) => u.startsWith('https://trello-companies-house-proxy.kabooom.workers.dev/search'))) errors.push(`default proxy not used: ${proxyCalls.join(', ')}`);
  await page.evaluate((proxy) => { const t = window.__makeT(); return t.set('board', 'shared', 'settings', { chProxyUrl: proxy }).then(() => window.__render()); }, PROXY);
  await page.locator('.tabs button', { hasText: 'Company' }).click();
  const input = page.locator('#tab-body input[type=text]');
  const button = page.locator('#tab-body button.primary');
  await input.fill('acme');
  if ((await button.textContent()) !== 'Search') errors.push(`button should read Search for a name, got ${await button.textContent()}`);
  await button.click();
  await page.locator('#tab-body .card-list li').first().waitFor();
  const rows = await page.locator('#tab-body .card-list li').count();
  if (rows !== 2) errors.push(`expected 2 search results, got ${rows}`);
  await page.locator('#tab-body .card-list li', { hasText: 'ACME (SCOTLAND) LTD' }).click();
  await page.locator('#tab-body dl.kv').first().waitFor();
  const saved = await page.evaluate(() => window.__makeT().get('card', 'shared', 'company'));
  if (!saved || saved.number !== 'SC000001' || saved.accountsDue !== '2026-12-31') errors.push(`snapshot not saved after picking: ${JSON.stringify(saved)}`);
  if (!(await page.locator('#tab-body').textContent()).includes('ACME (SCOTLAND) LTD')) errors.push('picked company not shown');
  await input.fill('sc 000001');
  if ((await button.textContent()) !== 'Refresh') errors.push(`button should read Refresh for the saved number, got ${await button.textContent()}`);
  oldWorker = true;
  await input.fill('acme');
  await button.click();
  await page.waitForTimeout(300);
  const status = await page.locator('#status').textContent();
  // The browser logs the deliberate 404 from the simulated old worker; that one is expected.
  for (let i = errors.length - 1; i >= 0; i -= 1) if (/status of 404/.test(errors[i])) errors.splice(i, 1);
  if (!/updated proxy worker/.test(status)) errors.push(`old worker should explain the update, got: ${status}`);
  console.log('  search flow: results', rows, '· saved', saved && saved.name, '· old worker:', status.slice(0, 60));
});

// Opening a card refreshes its Companies House details (unless checked in the last minute).
for (const [label, age, expectCall] of [['stale', 3 * 86400000, true], ['just checked', 10000, false]]) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.addInitScript((at) => { window.__initCompany = { number: 'SC000001', name: 'OLD NAME LTD', status: 'active', accountsDue: '2025-12-31', fetchedAt: at }; }, Date.now() - age);
  const before = proxyCalls.length;
  await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const called = proxyCalls.slice(before).some((u) => u.endsWith('/company/SC000001'));
  const saved = await page.evaluate(() => window.__makeT().get('card', 'shared', 'company'));
  if (called !== expectCall) errors.push(`${label}: lookup on open ${called ? 'made' : 'not made'}`);
  if (expectCall) {
    if (saved.name !== 'ACME (SCOTLAND) LTD' || saved.accountsDue !== '2026-12-31' || Date.now() - saved.fetchedAt > 60000) errors.push(`${label}: snapshot not refreshed: ${JSON.stringify(saved)}`);
    await page.locator('.tabs button', { hasText: 'Company' }).click();
    const text = await page.locator('#tab-body').textContent();
    if (!text.includes('ACME (SCOTLAND) LTD') || text.includes('OLD NAME')) errors.push(`${label}: Company tab shows old details`);
  } else if (saved.name !== 'OLD NAME LTD') errors.push(`${label}: snapshot changed without a lookup`);
  errors.forEach((e) => problems.push(`company refresh on open: ${e}`));
  console.log(`${errors.length ? '✗' : '✓'} company refresh on open (${label})`);
  await page.close();
}

// --- Fields: set up, fill in, visible fields, badges, table, views, CSV ----------
const store = { boards: {}, cards: {}, views: [], logs: {}, ticks: {}, cardTickDefs: {}, seen: {} };
await context.route('https://trello-companies-house-proxy.kabooom.workers.dev/fields/**', async (route) => {
  const req = route.request();
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, PATCH, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Accept, Content-Type, Authorization' };
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  const reply = (status, body) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
  if (req.headers().authorization !== 'Bearer test-token') return reply(401, { error: 'Authorise Clerkly first' });
  const [, kind, id, sub] = new URL(req.url()).pathname.match(/^\/fields\/(board|card)\/([^/]+)(?:\/(views|sample|log|ticks|seen))?/);
  const body = req.postData() ? JSON.parse(req.postData()) : null;
  const boardOf = () => store.boards.b1 || { fields: [], updatedAt: 0 };
  if (sub === 'views') { store.views = body.views; return reply(200, { views: store.views }); }
  if (sub === 'ticks' && kind === 'board') { store.tickDefs = body.defs; return reply(200, { defs: body.defs }); }
  if (sub === 'ticks') {
    const mine = (store.ticks[id] = store.ticks[id] || {});
    if (req.method() === 'PATCH') for (const [k, v] of Object.entries(body.states)) { if (v === null) delete mine[k]; else mine[k] = v; }
    if (req.method() === 'PUT') store.cardTickDefs[id] = body.cardDefs && body.cardDefs.length ? body.cardDefs : null;
    return reply(200, { states: mine, defs: store.tickDefs || null, cardDefs: store.cardTickDefs[id] || null });
  }
  if (sub === 'seen') {
    const list = (store.seen[id] = store.seen[id] || []);
    if (req.method() === 'DELETE') { list.length = 0; return reply(200, { cleared: true }); }
    if (req.method() === 'POST') {
      if (list[0] && Date.now() - list[0].at < 30 * 60 * 1000) return reply(200, { recorded: false });
      list.unshift({ at: Date.now(), member: 'Ann Example', memberId: 'm1' });
      return reply(200, { recorded: true });
    }
    return reply(200, { views: list });
  }
  if (sub === 'log') {
    const list = (store.logs[id] = store.logs[id] || []);
    if (req.method() === 'POST') { const ev = { at: Date.now(), member: 'Ann Example', kind: body.kind, data: body.data }; list.unshift(ev); return reply(200, { event: ev }); }
    return reply(200, { events: list });
  }
  if (kind === 'board' && req.method() === 'GET') return reply(200, { ...boardOf(), views: store.views, cards: store.cards });
  if (kind === 'board' && req.method() === 'PUT') {
    if (body.updatedAt !== boardOf().updatedAt) return reply(409, { error: 'Someone else changed the fields' });
    store.boards.b1 = { fields: body.fields, updatedAt: Date.now() };
    return reply(200, store.boards.b1);
  }
  const card = store.cards[id] || { values: {}, visible: null };
  if (req.method() === 'GET') return reply(200, { boardId: 'b1', fields: boardOf().fields, values: card.values, visible: card.visible });
  if (body.values) for (const [k, v] of Object.entries(body.values)) { if (v === null || v === false) delete card.values[k]; else card.values[k] = v; }
  if ('visible' in body) card.visible = body.visible;
  store.cards[id] = card;
  return reply(200, { boardId: 'b1', values: card.values, visible: card.visible });
});

async function fieldsPage(path) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.addInitScript(() => { window.__token = 'test-token'; });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  return { page, errors };
}
// SHOTS=dir npm run smoke  saves screenshots of the Fields pages.
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null);
const done = async ({ page, errors }, label) => { errors.forEach((e) => problems.push(`${label}: ${e}`)); console.log(`${errors.length ? '✗' : '✓'} ${label}`); await page.close(); };
const fieldNames = () => (store.boards.b1 ? store.boards.b1.fields : []).map((f) => f.name);

{ // Card with no fields yet offers set-up, and the button opens a page that exists.
  const p = await fieldsPage('/views/card-back.html');
  await p.page.locator('.tabs button', { hasText: 'Fields' }).click();
  await p.page.locator('#tab-body button', { hasText: 'Set up fields' }).click();
  const opened = await p.page.evaluate(async () => { const o = window.__lastModal; const r = await fetch(o.url); return { url: o.url, status: r.status, tab: o.args && o.args.tab }; });
  if (opened.status !== 200 || !opened.url.endsWith('/views/fields-board.html') || opened.tab !== 'manage') p.errors.push(`Set up fields opens a broken page: ${JSON.stringify(opened)}`);
  await done(p, 'fields: empty board offers set-up');
}
{ // Add / edit fields: gallery, rename, options, layout, section tab, reorder, save.
  const p = await fieldsPage('/views/fields-board.html?tab=manage');
  const { page } = p;
  const addFromGallery = async (name) => {
    if (!(await page.locator('.gallery').count())) await page.locator('.fm-side-head button', { hasText: '+ Add' }).click();
    await page.locator(`button[aria-label="Add ${name}"]`).click();
  };
  if (!(await page.locator('.gcard').count())) p.errors.push('gallery not shown for an empty board');
  await page.locator('input[aria-label="Search field types"]').fill('vat');
  if ((await page.locator('.gcard').count()) !== 1) p.errors.push(`gallery search should find 1, found ${await page.locator('.gcard').count()}`);
  await page.locator('input[aria-label="Search field types"]').fill('');
  await shot(page, 'fields-gallery');
  await addFromGallery('VAT status');
  await addFromGallery('Company number');
  await addFromGallery('Year end');
  await page.locator('.kv-row', { hasText: 'Editor width' }).locator('select').selectOption('third');
  await addFromGallery('Section Tab');
  await page.locator('input.fname').fill('Accounts Schedules Things to Check');
  await addFromGallery('Things to check');
  await page.locator('input.fname').fill('Debtors');
  await page.locator('.check-row', { hasText: 'Required' }).locator('input').check();
  await addFromGallery('Rating Field');
  await page.locator('button[aria-label="Move up"]').click();
  // Options editing on VAT.
  await page.locator('.fm-list li', { hasText: 'VAT Status' }).click();
  await page.locator('.check-row', { hasText: 'Show field name on card front' }).locator('input').check();
  if (!/Unsaved/.test(await page.locator('.savebar').textContent())) p.errors.push('unsaved indicator missing');
  if (!(await page.locator('.preview-card .ftabs button', { hasText: 'Accounts Schedules' }).count())) p.errors.push('preview does not show the section tab');
  await shot(page, 'fields-manage');
  await page.locator('.savebar button', { hasText: 'Save fields' }).click();
  await page.waitForTimeout(400);
  const names = fieldNames();
  const expect = ['VAT Status', 'Company Number', 'Year end', 'Accounts Schedules Things to Check', 'Rating', 'Debtors'];
  if (names.join('|') !== expect.join('|')) p.errors.push(`fields not saved as expected: ${names.join('|')}`);
  const saved = Object.fromEntries((store.boards.b1 ? store.boards.b1.fields : []).map((f) => [f.name, f]));
  if (!saved['Year end'] || saved['Year end'].width !== 'third' || !saved.Debtors || !saved.Debtors.required || saved['Accounts Schedules Things to Check'].type !== 'section' || !saved['VAT Status'].badgeName) p.errors.push(`field options not saved: ${JSON.stringify(saved).slice(0, 300)}`);
  if (!/Fields saved/.test(await page.locator('#status').textContent())) p.errors.push('no saved message');
  // An empty name is refused.
  await addFromGallery('Text Field');
  await page.locator('input.fname').fill('');
  await page.locator('.savebar button', { hasText: 'Save fields' }).click();
  if (!/needs a name/.test(await page.locator('#status').textContent())) p.errors.push('empty field name was not refused');
  await page.locator('.savebar button', { hasText: 'Discard' }).click();
  if ((await page.locator('.fm-list li').count()) !== 6) p.errors.push('discard did not restore the saved fields');
  console.log('  fields defined:', names.join(' | '));
  await done(p, 'fields: add / edit');
}
const F = () => Object.fromEntries(store.boards.b1.fields.map((f) => [f.name, f]));
{ // Fill in a card: segment buttons, date, section tab, notes, rating, required, visible fields.
  const p = await fieldsPage('/views/card-back.html');
  const { page } = p;
  await page.locator('.tabs button', { hasText: 'Fields' }).click();
  await page.locator('.segmented button', { hasText: 'Non-VAT' }).click();
  await page.waitForTimeout(200);
  await page.locator('input[aria-label="Year end"]').fill('2026-08-31');
  await page.locator('input[aria-label="Year end"]').press('Enter');
  await page.waitForTimeout(200);
  if (!(await page.locator('.ftabs button', { hasText: 'Accounts Schedules' }).count())) p.errors.push('section tab missing on the card');
  if (!(await page.locator('.fcell.missing', { hasText: 'Debtors' }).count())) p.errors.push('required empty field not marked');
  await page.locator('.fcell', { hasText: 'Debtors' }).locator('.notes-view').click();
  await page.locator('textarea').fill('Debtors:\n- August 2026 sales missing\n- Sales not received?\nCreditors:\n- Wages - 750.80 difference');
  await page.locator('.fcell button', { hasText: 'Save' }).click();
  await page.locator('.notes h4').first().waitFor();
  const heads = await page.locator('.notes h4').allTextContents();
  if (heads.join('|') !== 'Debtors:|Creditors:' || (await page.locator('.notes li').count()) !== 3) p.errors.push(`notes rendered wrong: ${heads}`);
  if (await page.locator('.fcell.missing', { hasText: 'Debtors' }).count()) p.errors.push('required mark not cleared after filling');
  await page.locator('.stars button[aria-label="3 of 5"]').click();
  await page.waitForTimeout(200);
  const f = F();
  const v = store.cards.c1.values;
  if (v[f['VAT Status'].id] !== f['VAT Status'].options[1].id || v[f['Year end'].id] !== '2026-08-31' || v[f.Rating.id] !== 3 || !/Wages/.test(v[f.Debtors.id] || '')) p.errors.push(`card values wrong: ${JSON.stringify(v)}`);
  await page.locator('.segmented button', { hasText: /^VAT$/ }).click();
  await page.waitForTimeout(200);
  await shot(page, 'fields-card');
  // Visible fields picker.
  await page.locator('button', { hasText: 'Visible fields' }).click();
  await page.locator('.picker button', { hasText: 'None' }).click();
  await page.waitForTimeout(200);
  if (!/No fields are shown/.test(await page.locator('#tab-body').textContent())) p.errors.push('None did not hide fields');
  await page.locator('.picker-item', { hasText: 'VAT Status' }).locator('input').check();
  await page.waitForTimeout(200);
  if (JSON.stringify(store.cards.c1.visible) !== JSON.stringify([f['VAT Status'].id])) p.errors.push(`visible list wrong: ${JSON.stringify(store.cards.c1.visible)}`);
  await shot(page, 'fields-picker');
  await page.locator('.picker button', { hasText: 'Board default' }).click();
  await page.waitForTimeout(200);
  if (store.cards.c1.visible !== null) p.errors.push('board default not restored');
  console.log('  card values:', JSON.stringify(store.cards.c1.values).slice(0, 100));
  await done(p, 'fields: card tab');
}
{ // Badges from the connector, and card-front deadline choices from settings.
  const p = await fieldsPage('/index.html');
  const badges = await p.page.evaluate(async () => { const t = window.__makeT(); window.__seed(); return (await window.__caps['card-badges'](t)).map((b) => `${b.text}/${b.color || ''}`); });
  if (!badges.includes('VAT Status: VAT/green')) p.errors.push(`VAT badge missing: ${badges.join(' | ')}`);
  if (!badges.some((b) => b.startsWith('Accounts'))) p.errors.push('Accounts deadline badge missing by default');
  const after = await p.page.evaluate(async () => {
    const t = window.__makeT();
    await t.set('card', 'shared', 'company', { ...(await t.get('card', 'shared', 'company')), ctReturnDue: '2027-03-31' });
    await t.set('board', 'shared', 'settings', { cardBadges: { accounts: false, crm_vat: false, ctReturn: true } });
    const out = (await window.__caps['card-badges'](t)).map((b) => b.text);
    await t.remove('board', 'shared', 'settings');
    return out;
  });
  if (after.some((b) => b.startsWith('Accounts') || b.startsWith('VAT: ')) || !after.some((b) => b.startsWith('CT600'))) p.errors.push(`deadline choices not respected: ${after.join(' | ')}`);
  console.log('  badges:', badges.join(' | '));
  console.log('  with choices:', after.join(' | '));
  await done(p, 'fields: card-front badges + deadline choices');
}
{ // Settings popup saves the deadline choices and keeps other settings.
  const p = await fieldsPage('/views/settings.html');
  const { page } = p;
  await page.evaluate(() => window.__makeT().set('board', 'shared', 'settings', { chProxyUrl: '', custom: 'keep-me' }));
  await page.evaluate(() => window.__render());
  await page.locator('input[aria-label="Bookkeeping target months after the period end"]').fill('2');
  await page.locator('input[aria-label="Bookkeeping target days after the period end"]').fill('14');
  await page.locator('label', { hasText: 'Accounts due' }).locator('input').uncheck();
  await page.locator('label', { hasText: 'CT600 return' }).locator('input').check();
  await page.locator('button', { hasText: 'Save settings' }).click();
  await page.waitForTimeout(200);
  const s = await page.evaluate(() => window.__makeT().get('board', 'shared', 'settings'));
  if (!s || s.cardBadges.accounts !== false || s.cardBadges.ctReturn !== true || s.custom !== 'keep-me') p.errors.push(`settings not saved right: ${JSON.stringify(s)}`);
  if (!s || !s.crmRules || s.crmRules.bookkeeping.months !== 2 || s.crmRules.bookkeeping.days !== 14) p.errors.push(`bookkeeping rule not saved: ${JSON.stringify(s && s.crmRules)}`);
  await shot(page, 'settings-deadlines');
  await done(p, 'settings: card-front deadlines');
}
{ // Table view: inline edit, sort, filter, group, columns, saved view, CSV.
  const f = F();
  store.cards.c2 = { values: { [f['Year end'].id]: '2026-03-31', [f['Company Number'].id]: '07654321' }, visible: null };
  const p = await fieldsPage('/views/fields-board.html');
  const { page } = p;
  await page.locator('.ftable tbody tr:not(.group-row)').first().waitFor();
  const rows = () => page.locator('.ftable tbody tr:not(.group-row)').count();
  if ((await rows()) !== 2) p.errors.push(`expected 2 rows, got ${await rows()}`);
  // Inline segment edit on Beta.
  const beta = page.locator('.ftable tbody tr', { hasText: 'Beta Ltd' });
  await beta.locator('.segmented button', { hasText: 'Non-VAT' }).click();
  await page.waitForTimeout(200);
  if (store.cards.c2.values[f['VAT Status'].id] !== f['VAT Status'].options[1].id) p.errors.push('inline segment edit not saved');
  // Click-to-edit text cell.
  await beta.locator('td.t-text').click();
  await beta.locator('td.t-text input').fill('01111111');
  await beta.locator('td.t-text input').press('Enter');
  await page.waitForTimeout(300);
  if (store.cards.c2.values[f['Company Number'].id] !== '01111111') p.errors.push(`inline text edit not saved: ${JSON.stringify(store.cards.c2.values)}`);
  // Sort by Year end.
  await page.locator('th', { hasText: 'Year end' }).click();
  const first = await page.locator('.ftable tbody tr:not(.group-row)').first().locator('td').first().textContent();
  if (!/Beta/.test(first)) p.errors.push(`sort wrong, first row ${first}`);
  // Filter VAT Status is VAT.
  await page.locator('.tb', { hasText: 'Filter' }).click();
  await page.locator('.tpanel button', { hasText: '+ Add filter' }).click();
  await page.locator('.tpanel .prow select').nth(2).selectOption({ label: 'VAT' });
  if ((await rows()) !== 1) p.errors.push(`filter should leave 1 row, got ${await rows()}`);
  await page.locator('.tpanel button[aria-label="Remove filter"]').click();
  // Group by VAT Status.
  await page.locator('.tb', { hasText: 'Group by' }).click();
  await page.locator('.tpanel select').selectOption({ label: 'VAT Status' });
  const groups = await page.locator('.group-row').allTextContents();
  if (groups.length !== 2) p.errors.push(`expected 2 groups, got ${groups.join(' / ')}`);
  // Hide a column.
  await page.locator('.tb', { hasText: 'Columns' }).click();
  await page.locator('.col-grid label', { hasText: 'Members' }).locator('input').uncheck();
  if (await page.locator('th', { hasText: 'Members' }).count()) p.errors.push('Members column still shown');
  await shot(page, 'fields-table');
  // Save as a new view.
  await page.locator('.view-tabs button[aria-label="New view"]').click();
  await page.locator('.view-tabs input').fill('VAT clients');
  await page.locator('.view-tabs input').press('Enter');
  await page.waitForTimeout(300);
  if (store.views.length !== 1 || store.views[0].name !== 'VAT clients' || store.views[0].groupBy !== f['VAT Status'].id) p.errors.push(`view not saved: ${JSON.stringify(store.views)}`);
  // CSV.
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.tb', { hasText: 'Export to spreadsheet' }).click()]);
  const csv = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  if (!/"Name","List","VAT Status","Company Number","Year end","Rating","Debtors","Card link"/.test(csv) || !/August 2026 sales missing/.test(csv)) p.errors.push(`csv wrong: ${csv.slice(0, 200)}`);
  console.log('  table rows:', 2, '· groups:', groups.length, '· csv bytes:', csv.length);
  await done(p, 'fields: table view');
}
{ // Print / handover: choose sections, reorder, options, handover note, board default, print.
  store.ticks.c1 = { i2: 'waiting', i3: 'almost' };
  await context.route('https://api.trello.com/1/cards/*/checklists**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify([{ id: 'k1', name: 'Year end', pos: 1, checkItems: [{ id: 'i1', name: 'Bank reconciled', state: 'complete', pos: 1 }, { id: 'i2', name: 'Accruals reviewed', state: 'incomplete', pos: 2 }, { id: 'i3', name: '↳ Wages accrual', state: 'incomplete', pos: 3 }] }]) }));
  await context.route('https://api.trello.com/1/cards/*/actions**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify([1, 2, 3, 4, 5, 6].map((n) => ({ type: 'commentCard', date: `2026-11-${String(20 - n).padStart(2, '0')}T10:00:00.000Z`, memberCreator: { fullName: 'Ann Example' }, data: { text: `Comment number ${n}` } }))) }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.addInitScript(() => { window.__token = 'test-token'; window.__autoSeed = true; window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/views/print.html`, { waitUntil: 'networkidle' });
  await page.locator('.p-page h1').waitFor();
  const headings = async () => page.locator('.p-section h2').allTextContents();
  let h = await headings();
  for (const want of ['Card summary', 'Description', 'Fields', 'Client stages', 'Companies House', 'Checklists', 'Subtasks & parent', 'Latest comments']) if (!h.includes(want)) errors.push(`preview is missing ${want}: ${h.join(', ')}`);
  if (h.includes('Attachments')) errors.push('attachments should be off by default');
  if (h.includes('Handover note')) errors.push('an empty handover note should be left out');
  const text = await page.locator('.print-preview').textContent();
  for (const want of ['Acme Ltd — year end', 'Board › To do', 'High', 'bank statements', 'TEST LTD', 'Accruals reviewed', 'Wages accrual', 'Beta Ltd', 'Comment number 1', 'Prepared by Ann Example']) if (!text.includes(want)) errors.push(`preview is missing "${want}"`);
  if (text.includes('Comment number 6')) errors.push('only the latest 5 comments should print by default');
  // The card link is left out of the footer unless asked for.
  const footer = () => page.locator('.p-footer').first().textContent();
  if ((await footer()).includes('trello.com/c/abc123')) errors.push(`card link in the footer by default: ${await footer()}`);
  await page.locator('label', { hasText: 'Card link in the footer' }).locator('input').check();
  await page.waitForTimeout(200);
  if (!(await footer()).includes('https://trello.com/c/abc123')) errors.push(`footer link option: ${await footer()}`);
  await page.locator('label', { hasText: 'Card link in the footer' }).locator('input').uncheck();
  await page.waitForTimeout(200);
  // Untick a section, move one, change options.
  await page.locator('input[aria-label="Print Companies House"]').uncheck();
  if ((await headings()).includes('Companies House')) errors.push('unticked section still printed');
  await page.locator('button[aria-label="Move Client stages up"]').click();
  h = await headings();
  if (h.indexOf('Client stages') > h.indexOf('Fields')) errors.push(`moving up did not change the order: ${h.join(', ')}`);
  await page.locator('select[aria-label="Latest comments: How many"]').selectOption('3');
  if ((await page.locator('.p-comment').count()) !== 3) errors.push('comment count option not applied');
  { // Checklists print like the Checklist tab: numbered, each box showing its tick state.
    const rows = await page.locator('.print-preview .p-checklist .p-checks li').evaluateAll((lis) => lis.map((li) => [li.querySelector('.p-tick').textContent, li.querySelector('.p-tick').className.replace('p-tick ', ''), li.querySelector('.p-num').textContent, li.querySelector('.p-check-name').textContent, (li.querySelector('.p-state') || {}).textContent || ''].join(' ')));
    const want = ['✓ green 1 Bank reconciled ', '⏳ orange 2 Accruals reviewed Waiting', '◕ lime 2.1 Wages accrual Almost complete'];
    if (JSON.stringify(rows) !== JSON.stringify(want)) errors.push(`printed checklist: ${JSON.stringify(rows)}`);
    const counts = await page.locator('.print-preview .p-check-counts').textContent();
    if (!/Almost complete 1/.test(counts) || !/Waiting 1/.test(counts)) errors.push(`printed state counts: ${counts}`);
    // State labels line up against the right edge, whatever the item's length.
    const edges = await page.locator('.print-preview .p-checklist .p-state').evaluateAll((ns) => ns.map((n) => [Math.round(n.getBoundingClientRect().right), Math.round(n.closest('li').getBoundingClientRect().right)]));
    if (edges.length !== 2 || edges.some(([r, li]) => Math.abs(r - li) > 1) || edges[0][0] !== edges[1][0]) errors.push(`state labels not on the right edge: ${JSON.stringify(edges)}`);
    const adjust = await page.locator('.print-preview .p-tick').first().evaluate((n) => getComputedStyle(n).printColorAdjust || getComputedStyle(n).webkitPrintColorAdjust);
    if (adjust !== 'exact') errors.push(`tick colours may drop when printing (print-color-adjust: ${adjust})`);
  }
  await page.locator('.print-sections li', { hasText: 'Checklists' }).locator('label', { hasText: 'Only open items' }).locator('input').check();
  if ((await page.locator('.print-preview').textContent()).includes('Bank reconciled')) errors.push('done checklist items still printed');
  await page.locator('input[aria-label="Print Attachments"]').check();
  if (!(await page.locator('.print-preview').textContent()).includes('Engagement letter.pdf')) errors.push('attachments not printed');
  // Handover note: printed at the top and saved on the card.
  await page.locator('textarea[aria-label="Handover note"]').fill('Waiting on:\n- August sales\n- Director loan statement');
  await page.waitForTimeout(900);
  if ((await headings())[0] !== 'Handover note') errors.push('handover note should print first');
  const saved = await page.evaluate(() => window.__makeT().get('card', 'shared', 'handover'));
  if (!/Director loan/.test(saved || '')) errors.push(`handover note not saved on the card: ${saved}`);
  // Always A4: no paper choice; sheets are A4.
  if (await page.locator('select[aria-label="Paper"]').count()) errors.push('there should be no paper choice (always A4)');
  const sheetMm = await page.evaluate(() => { const s = document.querySelector('article.p-sheet'); const mm = s.getBoundingClientRect().width / 210; return [Math.round(s.getBoundingClientRect().width / mm), Math.round(s.getBoundingClientRect().height / mm)]; });
  if (sheetMm.join('x') !== '210x297') errors.push(`sheets should be A4, got ${sheetMm.join('x')} mm`);
  // Board default, then a fresh open uses it.
  await page.locator('button', { hasText: 'Save as board default' }).click();
  await page.waitForTimeout(200);
  const board = await page.evaluate(() => window.__makeT().get('board', 'shared', 'printLayout'));
  if (!board || JSON.stringify(board).length > 600 || !board.sections.some((s) => s.id === 'company' && s.on === false)) errors.push(`board default not saved compactly: ${JSON.stringify(board)}`);
  await page.locator('.print-actions button.primary').click();
  if ((await page.evaluate(() => window.__printed)) !== 1) errors.push('Print button did not print');
  // What actually prints: only the page.
  await page.emulateMedia({ media: 'print' });
  if (await page.locator('.print-editor').isVisible()) errors.push('the editor should not print');
  await page.emulateMedia({ media: 'screen' });
  // Several sheets: nothing may run past the bottom of a sheet; a section that does not fit
  // moves to the next sheet; one taller than a sheet continues with "(continued)".
  const sheetCheck = () => page.evaluate(() => {
    const mm = document.querySelector('article.p-sheet').getBoundingClientRect().width / 210;
    const sheets = [...document.querySelectorAll('article.p-sheet')];
    const out = { sheets: sheets.length, overflow: [], headings: [] };
    sheets.forEach((s, i) => {
      const bottom = s.getBoundingClientRect().bottom - (14 + (s.querySelector('.p-footer') ? 9 : 0)) * mm;
      for (const child of s.querySelector('.p-sheet-content').children) if (child.getBoundingClientRect().bottom > bottom + 1) out.overflow.push(`sheet ${i + 1}: ${child.textContent.slice(0, 40)}`);
      out.headings.push([...s.querySelectorAll('h2')].map((h) => h.textContent));
    });
    return out;
  });
  await page.locator('select[aria-label="Latest comments: How many"]').selectOption('25');
  await page.locator('select[aria-label="Text size"]').selectOption('large');
  let pg = await sheetCheck();
  if (pg.overflow.length) errors.push(`content cut off: ${pg.overflow.join(' | ')}`);
  const all = pg.headings.flat().map((x) => x.replace(' (continued)', ''));
  if (new Set(all).size !== all.length && !pg.headings.flat().some((x) => x.includes('(continued)'))) errors.push(`a section was split without "(continued)": ${JSON.stringify(pg.headings)}`);
  console.log(`  print: ${pg.sheets} A4 sheets · ${pg.headings.map((h, i) => `${i + 1}: ${h.join(', ')}`).join(' / ')}`);
  // A handover note taller than a whole sheet continues on the next sheet.
  const long = ['Outstanding:', ...Array.from({ length: 70 }, (_, i) => `- item ${i + 1}`)].join('\n');
  await page.locator('textarea[aria-label="Handover note"]').fill(long);
  await page.waitForTimeout(300);
  pg = await sheetCheck();
  if (pg.overflow.length) errors.push(`long section cut off: ${pg.overflow.join(' | ')}`);
  if (!pg.headings.flat().includes('Handover note (continued)')) errors.push(`tall section should continue: ${JSON.stringify(pg.headings)}`);
  if (pg.headings[0][0] !== 'Handover note') errors.push('handover note should start on sheet 1');
  const items = await page.locator('article.p-sheet .p-sec-handover li').count();
  if (items !== 70) errors.push(`continued section lost or repeated items: ${items} of 70`);
  console.log(`  print (long note): ${pg.sheets} sheets · ${pg.headings.map((h, i) => `${i + 1}: ${h.join(', ')}`).join(' / ')}`);
  // On paper: one PDF page per sheet.
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, ...(process.env.SHOTS ? { path: `${process.env.SHOTS}/handover.pdf` } : {}) });
  // As printed with the browser's default settings (background graphics off).
  if (process.env.SHOTS) await page.pdf({ preferCSSPageSize: true, printBackground: false, path: `${process.env.SHOTS}/handover-plain.pdf` });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  if (pages !== pg.sheets) errors.push(`PDF has ${pages} pages for ${pg.sheets} sheets`);
  console.log(`  print: PDF pages ${pages}`);
  await page.emulateMedia({ media: 'screen' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/print-editor.png`, fullPage: false });
  await page.close();
  errors.forEach((x) => problems.push(`print: ${x}`));
  console.log(`${errors.length ? '✗' : '✓'} print: handover layout editor`);
}

{ // Client stage changes are recorded and shown in the History tab with Trello's actions.
  const restored = [];
  await context.route((url) => url.pathname.endsWith('/actions') && url.searchParams.get('filter') === 'updateCard:desc', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify([
      { id: 'd2', type: 'updateCard', date: '2026-11-21T09:00:00.000Z', memberCreator: { fullName: 'Bea Example' }, data: { old: { desc: 'Client sends records by email.\n- bank statements\n- purchase invoices' } } },
      { id: 'd1', type: 'updateCard', date: '2026-11-10T09:00:00.000Z', memberCreator: { fullName: 'Ann Example' }, data: { old: { desc: '' } } }]) }));
  await context.route('https://api.trello.com/1/cards/c1', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept' } });
    restored.push(JSON.parse(req.postData() || '{}'));
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.addInitScript(() => { window.__token = 'test-token'; window.__autoSeed = true; });
  await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
  await page.locator('.tabs button.tab', { hasText: 'Client stages' }).click();
  await page.locator('select[aria-label="VAT return stage"]').selectOption('Review');
  await page.waitForTimeout(400);
  await page.locator('.track-picker button', { hasText: 'PAYE' }).click();
  await page.waitForTimeout(400);
  const acc = page.locator('input[aria-label="Year-end accounts deadline"]');
  await acc.focus();
  for (const k of '01152027') await page.keyboard.type(k);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.locator('.track', { hasText: 'Year-end accounts' }).locator('button', { hasText: 'Use automatic' }).click();
  await page.waitForTimeout(400);
  const log = store.logs.c1 || [];
  const kinds = log.map((e) => `${e.kind}:${e.data.track}`).reverse();
  if (kinds.join(',') !== 'stage:vat,track:paye,deadline:accounts,deadline:accounts') errors.push(`changes not recorded: ${kinds.join(',')}`);
  if (!log.some((e) => e.kind === 'stage' && e.data.from === 'In progress' && e.data.to === 'Review')) errors.push('stage move should record from and to');
  await page.locator('.tabs button.tab', { hasText: 'History' }).click();
  await page.locator('ul.log li').first().waitFor();
  const lines = await page.locator('ul.log li').allTextContents();
  for (const want of ['Ann Example moved VAT return from In progress to Review', 'Ann Example started tracking PAYE / payroll', 'set the Year-end accounts deadline to', 'set the Year-end accounts deadline back to automatic', 'commented']) {
    if (!lines.some((l) => l.includes(want))) errors.push(`history is missing "${want}"`);
  }
  if (!lines[0].includes('Client stages')) errors.push('the newest entry (a stage change just now) should come first');
  await page.locator('.history-filter button', { hasText: 'Client stages' }).click();
  const only = await page.locator('ul.log li').allTextContents();
  if (only.length !== 4 || only.some((l) => l.includes('commented'))) errors.push(`filter should show only the 4 stage changes: ${only.length}`);
  // Description saves: differences between saves, full text, restore.
  await page.locator('.history-filter button', { hasText: 'Description' }).click();
  const descRows = await page.locator('ul.log li.desc-event').allTextContents();
  if (descRows.length !== 2 || !descRows[0].includes('Bea Example edited the description') || !descRows[0].includes('+1 −1') || !descRows[1].includes('Ann Example added the description')) errors.push(`description saves wrong: ${descRows.join(' | ')}`);
  await page.locator('ul.log li.desc-event').first().locator('button', { hasText: 'Show changes' }).click();
  const ins = await page.locator('.diff ins').allTextContents();
  const dels = await page.locator('.diff del').allTextContents();
  if (ins.join('').trim() !== 'sales' || dels.join('').trim() !== 'purchase') errors.push(`diff wrong: +${JSON.stringify(ins)} -${JSON.stringify(dels)}`);
  if (!(await page.locator('.diff-line', { hasText: 'Client sends records by email.' }).count())) errors.push('unchanged context line missing');
  await page.locator('button', { hasText: 'Show the full text after this save' }).click();
  if (!(await page.locator('.desc-full li', { hasText: 'sales invoices' }).count())) errors.push('full text after the save not shown');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/history.png`, fullPage: true });
  const restoreBtn = page.locator('button', { hasText: 'Restore the text from before this save' });
  await restoreBtn.click();
  if (restored.length) errors.push('restore should ask for a second click');
  await page.locator('button', { hasText: 'Click again to restore' }).click();
  await page.waitForTimeout(300);
  if (restored.length !== 1 || restored[0].desc !== 'Client sends records by email.\n- bank statements\n- purchase invoices') errors.push(`restore sent the wrong text: ${JSON.stringify(restored)}`);
  console.log(`  history: ${lines.length} entries, newest: ${lines[0].replace(/\s+/g, ' ').slice(0, 90)}`);
  await page.close();
  errors.forEach((x) => problems.push(`history: ${x}`));
  console.log(`${errors.length ? '✗' : '✓'} history: client stage changes`);
}

{ // Every field type from the gallery works on a card, in the table and in the export.
  await context.route('https://api.trello.com/1/boards/*/checklists**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify([{ idCard: 'c1', name: 'Year end', checkItems: [{ state: 'complete' }, { state: 'incomplete' }] }, { idCard: 'c1', name: 'VAT return', checkItems: [{ state: 'complete' }, { state: 'complete' }] }]) }));
  const setup = await fieldsPage('/views/card-back.html');
  const catalogue = await setup.page.evaluate(async () => {
    const m = await import('/js/lib/fields.js');
    return m.TEMPLATES.map((tpl) => ({ group: tpl.group, name: tpl.name, field: m.fromTemplate(tpl) }));
  });
  await setup.page.close();
  // One checklist field filtered by name, to exercise the Trello checklist lookup.
  catalogue.find((c) => c.field.type === 'checklist').field.checklist = 'VAT';
  store.boards.b1 = { fields: catalogue.map((c) => c.field), updatedAt: Date.now() };
  store.cards = {};
  store.views = [];
  const p = await fieldsPage('/views/card-back.html');
  const { page } = p;
  await page.locator('.tabs button', { hasText: 'Fields' }).click();
  await page.locator('.fcell').first().waitFor();
  const valueFields = catalogue.filter((c) => !['section', 'header'].includes(c.field.type));
  const cells = await page.locator('.fcell').count();
  if (cells !== valueFields.length) p.errors.push(`expected ${valueFields.length} fields on the card, got ${cells}`);
  const failures = [];
  const stored = (id) => (store.cards.c1 ? store.cards.c1.values[id] : undefined);
  const settle = () => page.waitForTimeout(60);
  for (const { group, name, field: f } of valueFields) {
    const cell = page.locator(`.fcell[data-field="${f.id}"]`);
    const label = `${group} / ${name}`;
    try {
      let expect;
      switch (f.type) {
        case 'checkbox': await cell.locator('button.toggle').click(); expect = true; break;
        case 'rating': await cell.locator(`button[aria-label="3 of ${f.max || 5}"]`).click(); expect = 3; break;
        case 'progress': await cell.locator('input[type=range]').fill('40'); await cell.locator('input[type=range]').dispatchEvent('change'); expect = 40; break;
        case 'number': await cell.locator('input[type=number]').fill('12.5'); await cell.locator('input[type=number]').dispatchEvent('change'); expect = 12.5; break;
        case 'duration': await cell.locator('input').fill('1h 30m'); await cell.locator('input').dispatchEvent('change'); expect = 90; break;
        case 'member': await cell.locator('button.chip').first().click(); expect = ['m1']; break;
        case 'cardref': await cell.locator('input[type=search]').fill('beta'); await cell.locator('button.result').first().click(); expect = ['c2']; break;
        case 'choice':
          if (f.display === 'dropdown') await cell.locator('select').selectOption(f.options[1].id);
          else await cell.locator('.segmented button').nth(1).click();
          expect = f.options[1].id; break;
        case 'tick': {
          // Click the box, the states appear with their icons; pick one and the menu closes.
          await cell.locator('button.status-tick').click();
          const items = cell.locator('.tick-menu button[role=menuitemradio]');
          if ((await items.count()) !== f.options.length) failures.push(`${label}: menu shows ${await items.count()} states, expected ${f.options.length}`);
          const icons = await cell.locator('.tick-menu button[role=menuitemradio] .tick-box').allTextContents();
          if (icons.join('') !== f.options.map((o) => o.icon).join('')) failures.push(`${label}: menu icons ${icons.join(' ')}`);
          await items.nth(3).click();
          await settle();
          if (await cell.locator('.tick-menu').count()) failures.push(`${label}: menu still open after picking`);
          const face = await cell.locator('button.status-tick .tick-box').textContent();
          if (face !== f.options[3].icon) failures.push(`${label}: box shows "${face}", expected ${f.options[3].icon}`);
          if (process.env.SHOTS && name === 'Status Tick') {
            await cell.locator('button.status-tick').click();
            await cell.screenshot({ path: `${process.env.SHOTS}/tick-menu.png` });
            await page.keyboard.press('Escape');
            if (await cell.locator('.tick-menu').count()) failures.push(`${label}: Escape did not close the menu`);
          }
          expect = f.options[3].id; break;
        }
        case 'multi': await cell.locator('button.chip').nth(0).click(); await settle(); await cell.locator('button.chip').nth(1).click(); expect = [f.options[0].id, f.options[1].id]; break;
        case 'text': await cell.locator('input').fill('Hello'); await cell.locator('input').dispatchEvent('change'); expect = 'Hello'; break;
        case 'url': await cell.locator('input').fill('https://example.com/a'); await cell.locator('input').dispatchEvent('change'); expect = 'https://example.com/a'; break;
        case 'email': await cell.locator('input').fill('a@b.co'); await cell.locator('input').dispatchEvent('change'); expect = 'a@b.co'; break;
        case 'phone': await cell.locator('input').fill('020 7946 0000'); await cell.locator('input').dispatchEvent('change'); expect = '020 7946 0000'; break;
        case 'notes': await cell.locator('.notes-view').click(); await cell.locator('textarea').fill('Debtors:\n- one'); await cell.locator('button', { hasText: 'Save' }).click(); expect = 'Debtors:\n- one'; break;
        case 'date': {
          const inp = cell.locator('input');
          const type = await inp.getAttribute('type');
          const inputs = { time: ['10:15', '10:15'], 'datetime-local': ['2026-12-01T10:15', 'iso'], month: ['2026-12', '2026-12-01'], number: ['2027', '2027-01-01'], date: ['2026-12-01', '2026-12-01'] };
          const [raw, want] = inputs[type];
          await inp.fill(raw);
          if (['date', 'datetime-local', 'month'].includes(type)) await inp.press('Enter'); else await inp.dispatchEvent('change');
          expect = want;
          break;
        }
        case 'checklist': { const t = await cell.textContent(); if (!/2\/2/.test(t)) failures.push(`${label}: shows "${t}" (expected VAT checklist 2/2)`); continue; }
        case 'cardid': { const t = await cell.textContent(); if (!t.includes('7')) failures.push(`${label}: shows "${t}"`); continue; }
        case 'carddate': { const t = await cell.textContent(); if (!/20|19|2026|2020|1970/.test(t)) failures.push(`${label}: shows "${t}"`); continue; }
        default: failures.push(`${label}: no test for type ${f.type}`); continue;
      }
      await settle();
      const got = stored(f.id);
      const ok = expect === 'iso' ? typeof got === 'string' && /^2026-12-01T\d\d:15:00\.000Z$/.test(got) : JSON.stringify(got) === JSON.stringify(expect);
      if (!ok) failures.push(`${label}: stored ${JSON.stringify(got)}, expected ${JSON.stringify(expect)}`);
      // The value shows back on the card.
      const shown = await cell.textContent();
      if (f.type === 'rating' && !shown.length) failures.push(`${label}: nothing shown`);
    } catch (err) {
      failures.push(`${label}: ${err.message.split('\n')[0]}`);
    }
  }
  failures.forEach((x) => p.errors.push(x));
  await shot(page, 'fields-all-card');
  console.log(`  every field type: ${valueFields.length - failures.length}/${valueFields.length} work on the card`);
  await done(p, 'fields: every gallery type on a card');

  const tp = await fieldsPage('/views/fields-board.html');
  await tp.page.locator('.ftable tbody tr:not(.group-row)').first().waitFor();
  const heads = await tp.page.locator('.ftable thead th').count();
  if (heads !== valueFields.length + 3) tp.errors.push(`expected ${valueFields.length + 3} columns, got ${heads}`);
  const acme = tp.page.locator('.ftable tbody tr', { hasText: 'Acme' });
  for (const want of ['#7', '1h 30m', '01:30', '12.5', '£12.50', '1,250%', '1.25E1', '12.5%', 'Ann Example', 'Beta Ltd', '2/2']) {
    if (!(await acme.textContent()).includes(want)) tp.errors.push(`table row is missing "${want}"`);
  }
  const [download] = await Promise.all([tp.page.waitForEvent('download'), tp.page.locator('.tb', { hasText: 'Export to spreadsheet' }).click()]);
  const csv = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  const header = csv.split('\r\n')[0].split('","').length;
  if (header !== valueFields.length + 4) tp.errors.push(`CSV has ${header} columns, expected ${valueFields.length + 4}`);
  for (const want of ['Ann Example', 'Beta Ltd — bookkeeping', '01:30', '#7', '2/2']) if (!csv.includes(want)) tp.errors.push(`CSV is missing "${want}"`);
  // Sort by a date-time column and a duration column without errors.
  await tp.page.locator('th', { hasText: 'DateTime 24h Huge' }).click();
  await tp.page.locator('th', { hasText: /^⏱Duration/ }).first().click();
  await shot(tp.page, 'fields-all-table');
  await done(tp, 'fields: every gallery type in the table + CSV');

  const gp = await fieldsPage('/views/fields-board.html?tab=manage');
  await gp.page.locator('.fm-side-head button', { hasText: '+ Add' }).click();
  const cards = await gp.page.locator('.gcard').count();
  if (cards !== catalogue.length) gp.errors.push(`gallery shows ${cards} types, expected ${catalogue.length}`);
  const chips = (await gp.page.locator('.filter-chips button').allTextContents()).join(' ');
  for (const want of ['Basic10', 'Examples16', 'Advanced3', 'Progress Bars13', 'Ratings19', 'Toggles14', 'Numbers8', 'Dates29']) if (!chips.includes(want)) gp.errors.push(`gallery group missing: ${want} (${chips})`);
  await shot(gp.page, 'fields-all-gallery');
  // Every type's editor options open without errors.
  const items = await gp.page.locator('.fm-list li').count();
  for (let i = 0; i < items; i += 1) await gp.page.locator('.fm-list li').nth(i).click();
  console.log(`  gallery: ${cards} types · editor opened for ${items} fields`);
  await done(gp, 'fields: gallery + editor for every type');
}

{ // Sign-in runs in a modal that stays open; the callback page explains a lost opener.
  const p = await fieldsPage('/views/settings.html');
  await p.page.evaluate(() => { window.__token = null; return window.__render(); });
  await p.page.locator('button', { hasText: /^Authorise/ }).first().click();
  const opened = await p.page.evaluate(async () => { const o = window.__lastModal; return o ? { url: o.url, status: (await fetch(o.url)).status } : null; });
  if (!opened || !opened.url.endsWith('/views/authorize.html') || opened.status !== 200) p.errors.push(`settings Authorise should open the authorise modal: ${JSON.stringify(opened)}`);
  await done(p, 'auth: settings opens the authorise modal');

  const a = await fieldsPage('/views/authorize.html');
  await a.page.evaluate(() => { window.__token = null; return window.__render(); });
  if ((await a.page.locator('.auth-steps li').count()) !== 3) a.errors.push('authorise steps missing');
  await a.page.locator('button.primary', { hasText: 'Authorise' }).click();
  await a.page.locator('.auth-ok').waitFor();
  await done(a, 'auth: authorise modal completes');

  const c = await fieldsPage('/views/oauth-callback.html?state=somestate&code=x');
  await c.page.waitForTimeout(300);
  const text = await c.page.locator('#app').textContent();
  if (!/Sign-in did not finish/.test(text) || !/Keep|keep/.test(text)) c.errors.push(`callback without an opener should explain what to do: ${text.slice(0, 120)}`);
  await done(c, 'auth: callback explains a closed Clerkly window');
}

{ // Without authorisation the tab asks for it instead of failing.
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
  await page.locator('.tabs button', { hasText: 'Fields' }).click();
  await page.locator('#tab-body button', { hasText: 'Authorise' }).waitFor();
  await done({ page, errors }, 'fields: asks to authorise');
}

for (const path of ['/views/fields-board.html', '/views/relationships.html', '/views/schedule.html', '/views/schedule.html?mode=temp', '/views/list-filter.html?listId=l1&listName=To%20do', '/views/settings.html', '/views/authorize.html', '/views/oauth-callback.html', '/views/crm-board.html', '/views/routines.html', '/views/bulk.html', '/views/audit.html']) {
  await visit(path, true);
}

{ // Checklist tab: one click ticks; ▾ picks a state (waiting, almost complete, not needed…).
  const I = (n) => `${'b'.repeat(23)}${n}`;
  const items = [{ id: I(1), name: 'Tomkins, Royston', state: 'incomplete', pos: 1 }, { id: I(2), name: 'Cunnington, Alun', state: 'incomplete', pos: 2 },
    { id: I(3), name: 'Gallagher, Ian', state: 'complete', pos: 3 }, { id: I(4), name: 'Kassim, Tawfik', state: 'incomplete', pos: 4 }, { id: I(5), name: '↳ Payslips received', state: 'incomplete', pos: 5 }];
  const puts = [];
  const moves = [];
  let slow = 0;
  await context.route('https://api.trello.com/1/cards/*/checklists**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify([{ id: 'k9', name: 'Checklist', pos: 1, checkItems: items }]) }));
  await context.route('https://api.trello.com/1/cards/*/checkItem/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept' } });
    const id = req.url().split('/checkItem/')[1].split('?')[0];
    const body = JSON.parse(req.postData() || '{}');
    if (slow) await new Promise((r) => setTimeout(r, slow));
    if (body.state) puts.push([id, body.state]);
    const it = items.find((x) => x.id === id);
    if (it && body.state) it.state = body.state;
    if (it && body.pos !== undefined) { it.pos = Number(body.pos); moves.push([id, Number(body.pos)]); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' });
  });
  store.ticks = {};
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.addInitScript(() => { window.__token = 'test-token'; });
  await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
  await page.locator('.tabs button.tab', { hasText: 'Checklist' }).click();
  const row = (name) => page.locator('.check-item', { hasText: name });
  await row('Tomkins').waitFor();
  // ▾ → Waiting: stays unticked in Trello, state saved by Clerkly.
  await row('Tomkins').locator('.check-caret').click();
  const menuItems = await page.locator('.check-menu button[role=menuitemradio]').allTextContents();
  if (menuItems.join('|') !== '✓Done|◕Almost complete|◑In progress|⏳Waiting|?Query|✗Not done|–Not needed') errors.push(`menu: ${menuItems.join('|')}`);
  await page.locator('.check-menu button', { hasText: 'Waiting' }).click();
  await page.waitForTimeout(300);
  if (store.ticks.c1[I(1)] !== 'waiting' || puts.length) errors.push(`waiting: saved ${JSON.stringify(store.ticks.c1)}, trello ${JSON.stringify(puts)}`);
  if ((await row('Tomkins').locator('.check-tick .tick-box').textContent()) !== '⏳') errors.push('waiting icon not shown');
  if (!(await row('Tomkins').textContent()).includes('Waiting')) errors.push('waiting label not shown');
  // One click on the box ticks it (and clears Waiting).
  await row('Tomkins').locator('.check-tick').click();
  await page.waitForTimeout(300);
  if (JSON.stringify(puts) !== JSON.stringify([[I(1), 'complete']]) || store.ticks.c1[I(1)] !== undefined) errors.push(`tick: ${JSON.stringify(puts)} ${JSON.stringify(store.ticks.c1)}`);
  // Almost complete on a second item; Not needed on a third ticks it in Trello.
  await row('Cunnington').locator('.check-caret').click();
  await page.locator('.check-menu button', { hasText: 'Almost complete' }).click();
  await page.waitForTimeout(300);
  await row('Kassim').locator('.check-caret').click();
  await page.locator('.check-menu button', { hasText: 'Not needed' }).click();
  await page.waitForTimeout(300);
  if (store.ticks.c1[I(2)] !== 'almost' || store.ticks.c1[I(4)] !== 'na' || items[3].state !== 'complete') errors.push(`states: ${JSON.stringify(store.ticks.c1)} ${items[3].state}`);
  const counts = (await page.locator('h3 .check-counts > span').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()).join(', ');
  if (counts !== '◕ 1, – 1') errors.push(`counts: "${counts}"`);
  // Every state change goes into the card's History; Trello's own record of the same tick is not repeated.
  const checkLog = (store.logs.c1 || []).filter((e) => e.kind === 'check').map((e) => `${e.data.from || '-'}>${e.data.to || '-'}`).reverse().join(' ');
  if (checkLog !== '->Waiting Waiting>Done ->Almost complete ->Not needed') errors.push(`check log: ${checkLog}`);
  await context.route('https://api.trello.com/1/cards/*/actions**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(new URL(route.request().url()).searchParams.get('filter') !== 'all' ? [] : [
      { id: 'a1', type: 'updateCheckItemStateOnCard', date: new Date().toISOString(), memberCreator: { fullName: 'Ann Example' }, data: { checkItem: { id: I(1), name: 'Tomkins, Royston', state: 'complete' } } },
      { id: 'a2', type: 'updateCheckItemStateOnCard', date: '2026-01-05T10:00:00.000Z', memberCreator: { fullName: 'Bob Example' }, data: { checkItem: { id: I(3), name: 'Gallagher, Ian', state: 'complete' } } },
      { id: 'a3', type: 'commentCard', date: '2026-01-04T10:00:00.000Z', memberCreator: { fullName: 'Bob Example' }, data: { text: 'Started' } }]) }));
  await page.locator('.tabs button.tab', { hasText: 'History' }).click();
  await page.locator('.history-filter button', { hasText: 'Checklist' }).click();
  const histLines = (await page.locator('ul.log > li').allTextContents()).map((x) => x.replace(/\s+/g, ' '));
  for (const want of ['Checklist Ann Example set “Tomkins, Royston” to ⏳ Waiting', 'set “Tomkins, Royston” to ✓ Done (was ⏳ Waiting)', 'set “Kassim, Tawfik” to – Not needed', 'Bob Example completed “Gallagher, Ian”']) {
    if (!histLines.some((l) => l.includes(want))) errors.push(`history is missing "${want}"`);
  }
  if (histLines.some((l) => l.includes('Ann Example completed'))) errors.push('Trello\'s copy of the tick is shown as well');
  if (histLines.some((l) => l.includes('Started'))) errors.push('the Checklist filter shows a comment');
  console.log(`  checklist history: ${histLines.length} entries, newest: ${histLines[0] || ''}`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/history-checklist.png`, fullPage: true });
  await page.locator('.tabs button.tab', { hasText: 'Checklist' }).click();
  await row('Gallagher').waitFor();
  // Escape closes the menu.
  await row('Gallagher').locator('.check-caret').click();
  await page.keyboard.press('Escape');
  if (await page.locator('.check-menu').count()) errors.push('Escape did not close the menu');
  if ((await page.locator('.check-item').allTextContents()).some((x) => x.includes('null'))) errors.push('a row shows "null"');
  // Edit the board's states from the ▾ menu: rename, new icon, add one, remove one, save.
  await row('Tomkins').locator('.check-caret').click();
  await page.locator('.check-menu button', { hasText: 'Edit states' }).click();
  const ed = page.locator('.state-editor');
  await ed.waitFor();
  if (await page.locator('.check-menu').count()) errors.push('menu left open behind the editor');
  const ORDER = ['Done', 'Almost complete', 'In progress', 'Waiting', 'Query', 'Not done', 'Not needed'];
  const stateRow = (label) => ed.locator('.opt-row').nth(ORDER.indexOf(label));
  if (!(await stateRow('Done').locator('button[aria-label="Remove Done"]').isDisabled())) errors.push('Done can be removed');
  await stateRow('Waiting').locator('input[type=text]').fill('Chased');
  await stateRow('Waiting').locator('select.tick-icon-select').selectOption('✉');
  await stateRow('Query').locator('button[aria-label="Remove Query"]').click();
  await ed.locator('button', { hasText: '+ Add state' }).click();
  await ed.locator('.opt-row input[type=text]').last().fill('Sent to client');
  await ed.locator('.opt-row select.tick-icon-select').last().selectOption('📤');
  await ed.locator('.opt-row input[type=checkbox]').last().check();
  await ed.locator('button', { hasText: 'Save board states' }).click();
  await page.waitForTimeout(400);
  const defs = store.tickDefs || [];
  const summary = defs.map((d) => `${d.icon} ${d.label}${d.complete ? '*' : ''}`).join(' | ');
  if (summary !== '✓ Done* | ◕ Almost complete | ◑ In progress | ✉ Chased | ✗ Not done | – Not needed* | 📤 Sent to client*') errors.push(`saved states: ${summary}`);
  if (!defs.some((d) => d.id === 'waiting' && d.label === 'Chased')) errors.push('renamed state lost its id (items would lose their state)');
  // The new state is offered on the cards and works.
  await row('Gallagher').locator('.check-caret').click();
  const offered = await page.locator('.check-menu button[role=menuitemradio]').allTextContents();
  if (!offered.includes('📤Sent to client') || offered.includes('?Query')) errors.push(`menu after edit: ${offered.join('|')}`);
  await page.locator('.check-menu button', { hasText: 'Sent to client' }).click();
  await page.waitForTimeout(300);
  if (store.ticks.c1[I(3)] !== defs[6].id) errors.push(`new state not saved: ${JSON.stringify(store.ticks.c1)}`);
  // Reset to defaults.
  await page.locator('button', { hasText: '✎ Edit tick states' }).click();
  await page.locator('.state-editor button', { hasText: 'Reset to defaults' }).click();
  await page.waitForTimeout(300);
  if (store.tickDefs !== null) errors.push('reset did not go back to the defaults');
  await page.locator('button', { hasText: '✎ Edit tick states' }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/checklist-state-editor.png`, fullPage: true });
  await page.locator('.state-editor button', { hasText: 'Cancel' }).click();
  // States for this card only: added after the board's, offered only here.
  {
    await page.locator('button', { hasText: '+ States for this card only' }).click();
    const ced = page.locator('.state-editor');
    if (!/This card only/.test(await ced.locator('.state-scope button.on').textContent())) errors.push('card editor should open on "This card only"');
    if (!(await ced.locator('.check-none').count())) errors.push('no "No states of its own yet"');
    await ced.locator('button', { hasText: '+ Add a state for this card' }).click();
    await ced.locator('.opt-row input[type=text]').last().fill('Signed by client');
    await ced.locator('.opt-row select.tick-icon-select').last().selectOption('📤');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/checklist-card-states.png`, fullPage: true });
    await ced.locator('button', { hasText: 'Save card states' }).click();
    await page.waitForTimeout(400);
    const own = store.cardTickDefs.c1 || [];
    if (own.length !== 1 || own[0].label !== 'Signed by client' || own[0].card) errors.push(`card states saved: ${JSON.stringify(own)}`);
    if (store.tickDefs !== null) errors.push('saving card states changed the board states');
    await row('Gallagher').locator('.check-caret').click();
    const offered2 = await page.locator('.check-menu button[role=menuitemradio]').allTextContents();
    if (offered2.at(-1) !== '📤Signed by client' || offered2.length !== 8) errors.push(`menu with a card state: ${offered2.join('|')}`);
    if ((await page.locator('.check-menu .menu-sep').textContent()) !== 'This card only') errors.push('no "This card only" divider');
    await page.locator('.check-menu button', { hasText: 'Signed by client' }).click();
    await page.waitForTimeout(300);
    if (store.ticks.c1[I(3)] !== own[0].id) errors.push(`card state not used: ${JSON.stringify(store.ticks.c1)}`);
    if (!(await page.locator('button', { hasText: "✎ This card's states (1)" }).count())) errors.push('no "This card\'s states (1)" button');
    // The board tab of the same editor still edits the board.
    await page.locator('button', { hasText: "✎ This card's states (1)" }).click();
    await page.locator('.state-editor .state-scope button', { hasText: 'Whole board' }).click();
    if ((await page.locator('.state-editor .opt-row').count()) !== 7) errors.push('board tab should list the 7 board states');
    await page.locator('.state-editor .state-scope button', { hasText: 'This card only' }).click();
    await page.locator('.state-editor button', { hasText: 'Remove all card states' }).click();
    await page.waitForTimeout(300);
    if (store.cardTickDefs.c1 !== null) errors.push('card states not removed');
    if (!(await page.locator('button', { hasText: '+ States for this card only' }).count())) errors.push('button should go back to "+ States for this card only"');
  }
  // Drag Kassim (with its sub-point) above Cunnington with the mouse.
  {
    const order = async () => (await page.locator('.check-item .name').allTextContents()).join(' / ');
    const grip = row('Kassim').locator('.drag-grip');
    const target = await row('Cunnington').boundingBox();
    const from = await grip.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 4, target.y + 4, { steps: 8 });
    if (!(await page.locator('.drop-line').count())) errors.push('no drop line while dragging');
    if ((await page.locator('.check-item.dragging').count()) !== 2) errors.push('the sub-point should move with its item');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/checklist-drag.png`, clip: { x: 0, y: 0, width: 900, height: 260 } });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const moved = moves.map(([id]) => id).join(',');
    if (moved !== `${I(4)},${I(5)}` || !(moves[0][1] > 1 && moves[0][1] < moves[1][1] && moves[1][1] < 2)) errors.push(`drag saved: ${JSON.stringify(moves)}`);
    const now = await order();
    if (now !== 'Tomkins, Royston / Kassim, Tawfik / Payslips received / Cunnington, Alun / Gallagher, Ian') errors.push(`order after drag: ${now}`);
    if (!/Moved, with 1 sub-point/.test(await page.locator('#status').textContent())) errors.push('no "Moved" message');
    // Dropping where it started saves nothing.
    moves.length = 0;
    const g2 = await row('Gallagher').locator('.drag-grip').boundingBox();
    await page.mouse.move(g2.x + 3, g2.y + 3);
    await page.mouse.down();
    await page.mouse.move(g2.x + 3, g2.y + 6, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    if (moves.length) errors.push(`a drop in place saved ${JSON.stringify(moves)}`);
  }
  // Ticking shows at once and the tab never goes blank while it reloads.
  {
    await page.evaluate(() => {
      window.__blank = 0;
      const tb = document.getElementById('tab-body');
      new MutationObserver(() => { if (!tb.querySelector('.check-item')) window.__blank += 1; }).observe(tb, { childList: true, subtree: true });
    });
    slow = 700;
    await row('Payslips').locator('.check-tick').click();
    await page.waitForTimeout(150);
    if (!(await row('Payslips').getAttribute('class')).includes('done')) errors.push('a tick should show before Trello has saved it');
    await page.waitForTimeout(1200);
    if (!(await row('Payslips').getAttribute('class')).includes('done')) errors.push('tick lost after saving');
    await row('Payslips').locator('.check-tick').click();
    await page.waitForTimeout(150);
    if ((await row('Payslips').getAttribute('class')).includes('done')) errors.push('an untick should show at once');
    await page.waitForTimeout(1200);
    slow = 0;
    if (await page.evaluate(() => window.__blank)) errors.push('the checklist went blank while saving');
  }
  // Filter and sort.
  {
    const names = async () => (await page.locator('.check-item .name').allTextContents()).join(' / ');
    const sortBy = (v) => page.locator('select[aria-label=Sort]').selectOption(v);
    // Collapsed by default; the toggle opens it.
    const toggle = page.locator('.check-filter-toggle');
    if (await page.locator('.check-search').isVisible() || (await toggle.getAttribute('aria-expanded')) !== 'false') errors.push('filter bar should start collapsed');
    await toggle.click();
    if (!(await page.locator('.check-search').isVisible())) errors.push('the toggle did not open the filter bar');
    await page.locator('.check-search').fill('payslip');
    if ((await toggle.textContent()) !== '▾ Filter & sort (1 on)') errors.push(`toggle: ${await toggle.textContent()}`);
    if (await names() !== 'Kassim, Tawfik / Payslips received') errors.push(`search: ${await names()}`);
    if (!(await row('Kassim').getAttribute('class')).includes('context')) errors.push('the parent of a match should show as context');
    if ((await page.locator('.check-showing').textContent()) !== 'showing 1 of 5') errors.push(`showing: ${await page.locator('.check-showing').textContent()}`);
    if (!(await page.locator('.drag-grip.off').count())) errors.push('dragging should be off while filtered');
    await page.locator('.check-search').fill('nobody');
    if (!(await page.locator('.check-none').count())) errors.push('no "No items match" message');
    await page.locator('.check-search').fill('');
    await page.locator('select[aria-label=Show]').selectOption('done');
    const doneRows = await page.locator('.check-item').count();
    if (!doneRows || doneRows !== await page.locator('.check-item.done').count() || !(await row('Tomkins').count()) || await row('Cunnington').count()) errors.push(`show done: ${await names()}`);
    await page.locator('.check-toolbar button', { hasText: 'Clear' }).click();
    if ((await page.locator('.check-item').count()) !== 5) errors.push('Clear should show every item');
    if (process.env.SHOTS) { await page.setViewportSize({ width: 620, height: 600 }); await page.locator('.check-search').fill('payslip'); await page.screenshot({ path: `${process.env.SHOTS}/checklist-filter.png`, clip: { x: 0, y: 0, width: 620, height: 220 } }); await page.locator('.check-search').fill(''); }
    // A–Z just changes the view, until "Save this order".
    moves.length = 0;
    await sortBy('az');
    if (await names() !== 'Cunnington, Alun / Gallagher, Ian / Kassim, Tawfik / Payslips received / Tomkins, Royston') errors.push(`A–Z: ${await names()}`);
    if (moves.length) errors.push('sorting the view should not save');
    await page.locator('.check-sortbar button', { hasText: 'Save this order' }).click();
    await page.waitForTimeout(500);
    const trelloOrder = () => [...items].sort((a, b) => a.pos - b.pos).map((x) => x.name).join(' / ');
    if (trelloOrder() !== 'Cunnington, Alun / Gallagher, Ian / Kassim, Tawfik / ↳ Payslips received / Tomkins, Royston') errors.push(`saved order: ${trelloOrder()}`);
    if (await page.locator('.check-sortbar button', { hasText: 'Save this order' }).count()) errors.push('"Save this order" should go once saved');
    // Keep sorted Z–A: saved on the card, applied now and on every render.
    await sortBy('za');
    await page.locator('.check-sortbar button', { hasText: 'Keep sorted: Name Z–A' }).click();
    await page.locator('.check-sortbar', { hasText: 'Kept sorted: Name Z–A' }).waitFor();
    const keep = await page.evaluate(() => window.__makeT().get('card', 'shared', 'checkSort'));
    if (JSON.stringify(keep) !== '{"k9":"za"}') errors.push(`checkSort: ${JSON.stringify(keep)}`);
    if (trelloOrder() !== 'Tomkins, Royston / Kassim, Tawfik / ↳ Payslips received / Gallagher, Ian / Cunnington, Alun') errors.push(`kept order: ${trelloOrder()}`);
    await page.locator('.check-toolbar button', { hasText: 'Clear' }).click();
    if (await names() !== 'Tomkins, Royston / Kassim, Tawfik / Payslips received / Gallagher, Ian / Cunnington, Alun') errors.push(`kept order shown: ${await names()}`);
    if ((await page.locator('.drag-grip.off').count()) !== 5) errors.push('dragging should be off while kept sorted');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/checklist-kept.png`, clip: { x: 0, y: 0, width: 620, height: 300 } });
    // A new name out of order is put right on the next render.
    items.push({ id: I(6), name: 'Zebedee, Ann', state: 'incomplete', pos: 99999 });
    moves.length = 0;
    await page.evaluate(() => window.__render());
    await page.waitForTimeout(600);
    if (trelloOrder().split(' / ')[0] !== 'Zebedee, Ann') errors.push(`re-sorted on render: ${trelloOrder()}`);
    await page.locator('.check-sortbar button', { hasText: 'Stop' }).click();
    await page.waitForTimeout(400);
    if (JSON.stringify(await page.evaluate(() => window.__makeT().get('card', 'shared', 'checkSort'))) !== '{}') errors.push('Stop should clear checkSort');
    if (await page.locator('.drag-grip.off').count()) errors.push('dragging should be back after Stop');
    items.pop();
    // Print: the numbered order, or as filtered and sorted on the Checklist tab.
    await page.locator('select[aria-label=Show]').selectOption('open');
    await sortBy('az');
    await page.goto(`${BASE}/views/print.html`, { waitUntil: 'networkidle' });
    await page.locator('.p-checklist').waitFor();
    const printed = () => page.locator('.print-preview .p-checklist .p-check-name').allTextContents();
    const numbered = await printed();
    if (numbered[0] !== 'Tomkins, Royston' || numbered.length !== 5) errors.push(`print numbered: ${numbered.join(' / ')}`);
    await page.locator('select[aria-label="Checklists: Order"]').selectOption('tab');
    await page.waitForTimeout(300);
    const asTab = await printed();
    const open = items.filter((x) => x.state !== 'complete').map((x) => x.name);
    if (asTab.includes('Tomkins, Royston') || !open.every((n) => asTab.includes(n.replace('↳ ', '')))) errors.push(`print as tab (open: ${open.join(', ')}): ${asTab.join(' / ')}`);
    const tops = asTab.filter((n) => n !== 'Payslips received');
    if (tops.join('|') !== [...tops].sort((a, b) => a.localeCompare(b)).join('|')) errors.push(`print not A–Z: ${asTab.join(' / ')}`);
    const note = await page.locator('.p-check-view').textContent();
    if (note !== 'Showing open items, sorted Name A–Z (as on the Checklist tab).') errors.push(`print note: ${note}`);
    const nums = await page.locator('.print-preview .p-checklist .p-num').allTextContents();
    if (nums[0] === '1') errors.push(`items should keep their checklist numbers: ${nums.join(' ')}`);
    if (process.env.SHOTS) { await page.locator('.print-preview .p-check-view').scrollIntoViewIfNeeded(); const b = await page.locator('.print-preview .p-check-view').boundingBox(); await page.screenshot({ path: `${process.env.SHOTS}/print-checklist-tab-order.png`, clip: { x: Math.max(0, b.x - 20), y: Math.max(0, b.y - 40), width: 760, height: 200 } }); }
    await page.evaluate(() => localStorage.removeItem('keel:checklist-view'));    await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
    await page.locator('.tabs button.tab', { hasText: 'Checklist' }).click();
    await row('Tomkins').waitFor();
  }
  if (process.env.SHOTS) {
    await row('Cunnington').locator('.check-caret').click();
    await page.screenshot({ path: `${process.env.SHOTS}/checklist-states.png` });
  }
  errors.forEach((x) => problems.push(`checklist: ${x}`));
  console.log(`${errors.length ? '✗' : '✓'} checklist: tick states`);
  await page.close();
}

{ // Who viewed: every view (once per person per 30 minutes), newest first, by day.
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => { window.__token = 'test-token'; });
  const now = Date.now();
  store.seen.c1 = Array.from({ length: 60 }, (_, k) => ({ at: now - (k + 1) * 3 * 60 * 60 * 1000, member: k % 2 ? 'Bob Smith' : 'Ann Example', memberId: k % 2 ? 'm2' : 'm1' }));
  await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
  // Opening a card runs the view recorder (in Trello it runs from the Power-Up's connector).
  const open = () => page.evaluate(async () => { const m = await import('../js/features/views.js'); await m.recordCardView(window.__makeT(), { viewers: true }); });
  await open();
  await page.waitForTimeout(400);
  // Opening the card recorded a view (the newest one was over 30 minutes ago).
  if (store.seen.c1.length !== 61 || store.seen.c1[0].member !== 'Ann Example' || now - store.seen.c1[0].at > 60000) errors.push(`view not recorded on open: ${store.seen.c1.length}`);
  await page.locator('.tabs button.tab', { hasText: 'Who viewed' }).click();
  await page.locator('.view-row').first().waitFor();
  if ((await page.locator('.view-row').count()) !== 50) errors.push(`first page: ${await page.locator('.view-row').count()} rows`);
  const days = await page.locator('.view-day').allTextContents();
  if (days[0] !== 'Today' || !days.includes('Yesterday') || new Set(days).size !== days.length) errors.push(`days: ${days.join(' | ')}`);
  await page.locator('button', { hasText: 'Show 11 more' }).click();
  if ((await page.locator('.view-row').count()) !== 61) errors.push('Show more did not show the rest');
  if (await page.locator('button', { hasText: /more \(/ }).isVisible()) errors.push('Show more should go when everything is shown');
  // Reopening within 30 minutes does not add another (in a new window too: the worker checks).
  await page.reload({ waitUntil: 'networkidle' });
  await open();
  await page.waitForTimeout(400);
  if (store.seen.c1.length !== 61) errors.push(`a second view within 30 minutes was recorded: ${store.seen.c1.length}`);
  if (process.env.SHOTS) { await page.locator('.tabs button.tab', { hasText: 'Who viewed' }).click(); await page.locator('.view-row').first().waitFor(); await page.screenshot({ path: `${process.env.SHOTS}/who-viewed.png`, fullPage: true }); }
  errors.forEach((x) => problems.push(`who viewed: ${x}`));
  console.log(`${errors.length ? '✗' : '✓'} who viewed: history`);
  await page.close();
}

{ // Instruction text: Full / Short / Hidden, per person (Clerkly settings → Your view).
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => { window.__token = 'test-token'; });
  await page.goto(`${BASE}/views/settings.html`, { waitUntil: 'networkidle' });
  const seg = page.locator('[aria-label="Instruction text"]');
  if ((await seg.locator('button.on').textContent()) !== 'Full') errors.push('Full should be the default');
  await seg.locator('button', { hasText: 'Hidden' }).click();
  await page.waitForTimeout(200);
  if (await page.evaluate(() => window.__makeT().get('member', 'private', 'keelHints')) !== 'off') errors.push('not saved for the member');
  if (await page.locator('.hint').first().isVisible()) errors.push('settings hints still shown when Hidden');
  await page.goto(`${BASE}/views/card-back.html`, { waitUntil: 'networkidle' });
  await page.locator('.tabs button.tab', { hasText: 'Checklist' }).click();
  await page.locator('.check-item').first().waitFor();
  const hint = page.locator('#tab-body .hint').last();
  if (await hint.isVisible()) errors.push('checklist instructions shown when Hidden');
  if (!(await page.locator('#tab-body .notice, #tab-body .check-item').count())) errors.push('the checklist itself should still show');
  // Short: one line, click for the rest.
  await page.evaluate(() => { localStorage.setItem('keel:hints', 'short'); return window.__makeT().set('member', 'private', 'keelHints', 'short'); });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.tabs button.tab', { hasText: 'Checklist' }).click();
  await page.locator('.check-item').first().waitFor();
  await hint.waitFor();
  await page.waitForTimeout(300);
  const h1 = (await hint.boundingBox()).height;
  await hint.click();
  await page.waitForTimeout(100);
  const h2 = (await hint.boundingBox()).height;
  if (!(h1 < 30 && h2 > h1 * 1.5)) errors.push(`short hint: ${h1}px, opened ${h2}px`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hints-short.png`, fullPage: true });
  // One ⚙ Settings tab: this card's features, your view and the board's settings together.
  await page.locator('.tabs button.tab', { hasText: '⚙ Settings' }).click();
  await page.locator('#tab-body button', { hasText: 'Save settings' }).waitFor();
  const groups = await page.locator('#tab-body .settings-group').allTextContents();
  if (groups.join(' | ') !== 'This card | Your view | Whole board') errors.push(`settings groups: ${groups.join(' | ')}`);
  for (const want of ['Default features for cards', 'Card-front deadlines', 'Trello access']) if (!(await page.locator('#tab-body h3', { hasText: want }).count())) errors.push(`settings tab is missing ${want}`);
  if (await page.locator('.tab-tool', { hasText: 'Settings' }).count()) errors.push('the separate Settings button should be gone');
  if (await page.locator('.tabs button.tab', { hasText: 'Features' }).count()) errors.push('the Features tab should be merged into Settings');
  await page.locator('#tab-body [aria-label="Instruction text"] button', { hasText: 'Full' }).click();
  await page.waitForTimeout(200);
  if (await page.evaluate(() => document.documentElement.dataset.hints) !== 'full') errors.push('Your view did not work from the card');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/settings-tab.png`, fullPage: true });
  await page.evaluate(() => { localStorage.removeItem('keel:hints'); return window.__makeT().set('member', 'private', 'keelHints', 'full'); });
  errors.forEach((x) => problems.push(`hints: ${x}`));
  console.log(`${errors.length ? '✗' : '✓'} instruction text setting`);
  await page.close();
}

await browser.close();
server.kill();
if (problems.length) { console.error('\nProblems:\n' + problems.join('\n')); process.exit(1); }
console.log('\nAll pages loaded without JavaScript errors.');
