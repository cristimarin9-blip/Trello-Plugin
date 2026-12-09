// Runs the Cloudflare Worker in Node against a real SQLite database (node:sqlite)
// standing in for D1, with Trello and Companies House simulated.
// Run: node --no-warnings scripts/worker-test.mjs   (Node 22.5+)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// --- D1 stand-in -------------------------------------------------------------
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
const DB = {
  prepare(sql) {
    const stmt = sqlite.prepare(sql);
    let args = [];
    const api = {
      bind(...a) { args = a; return api; },
      async first() { return stmt.get(...args) ?? null; },
      async all() { return { results: stmt.all(...args) }; },
      async run() { const r = stmt.run(...args); return { meta: { changes: Number(r.changes) } }; }
    };
    return api;
  },
  async batch(stmts) { sqlite.exec('BEGIN'); try { for (const s of stmts) await s.run(); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } }
};

// --- Trello / Cache stand-ins ---------------------------------------------
const BOARD = 'b'.repeat(24);
const OTHER_BOARD = 'c'.repeat(24);
const CARD = 'a'.repeat(24);
const CARD2 = 'd'.repeat(24);
const STRANGER_CARD = 'e'.repeat(24);
const access = { 'good-token-1': { boards: [BOARD], cards: { [CARD]: BOARD, [CARD2]: BOARD } } };
let trelloCalls = 0;
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  assert.equal(u.host, 'api.trello.com', `unexpected fetch ${url}`);
  trelloCalls += 1;
  const token = (init.headers.Authorization || '').replace('Bearer ', '');
  const who = access[token];
  if (!who) return new Response('invalid token', { status: 401 });
  if (u.pathname === '/1/members/me') return Response.json({ id: '1'.repeat(24), fullName: 'Ann Example', username: 'ann' });
  let m = u.pathname.match(/^\/1\/cards\/([0-9a-f]{24})$/);
  if (m) return who.cards[m[1]] ? Response.json({ id: m[1], idBoard: who.cards[m[1]] }) : new Response('not found', { status: 404 });
  m = u.pathname.match(/^\/1\/boards\/([0-9a-f]{24})$/);
  if (m) return who.boards.includes(m[1]) ? Response.json({ id: m[1] }) : new Response('unauthorized', { status: 401 });
  return new Response('?', { status: 400 });
};

const worker = (await import('../worker/src/index.js')).default;
const env = { DB, CH_API_KEY: 'k', ALLOWED_ORIGINS: 'https://cristimarin9-blip.github.io' };
const ctx = { waitUntil() {} };
async function call(method, path, { token = 'good-token-1', body } = {}) {
  const headers = { Origin: 'https://cristimarin9-blip.github.io', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await worker.fetch(new Request(`https://w.dev${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, ctx);
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

// CORS preflight allows the methods and Authorization header Fields needs.
const pre = await worker.fetch(new Request('https://w.dev/fields/card/x', { method: 'OPTIONS', headers: { Origin: 'https://cristimarin9-blip.github.io' } }), env, ctx);
assert.equal(pre.status, 204);
assert.match(pre.headers.get('Access-Control-Allow-Methods'), /PATCH/);
assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/);

// Access control.
assert.equal((await call('GET', `/fields/board/${BOARD}`, { token: null })).status, 401, 'no token');
assert.equal((await call('GET', `/fields/board/${BOARD}`, { token: 'stolen-token-1' })).status, 403, 'bad token');
assert.equal((await call('GET', `/fields/board/${OTHER_BOARD}`)).status, 403, 'board the user cannot open');
assert.equal((await call('GET', `/fields/card/${STRANGER_CARD}`)).status, 403, 'card the user cannot open');
assert.equal((await call('GET', '/fields/card/not-an-id')).status, 400);

// Empty board.
let r = await call('GET', `/fields/board/${BOARD}`);
assert.equal(r.status, 200);
assert.deepEqual(r.body, { fields: [], updatedAt: 0, views: [], cards: {} });
assert.equal(r.headers.get('Cache-Control'), 'no-store');

// Define fields.
const fields = [
  { id: 'vat', name: 'VAT Status', type: 'choice', badge: true, options: [{ id: 'v', label: 'VAT', color: 'green' }, { id: 'n', label: 'Non-VAT', color: 'nope' }] },
  { id: 'num', name: 'Company Number', type: 'text' },
  { id: 'chk', name: 'Accounts Schedules Things to Check', type: 'notes', badge: true },
  { id: 'ye', name: 'Year end', type: 'date', shown: false },
  { id: 'fee', name: 'Fee', type: 'number' },
  { id: 'aml', name: 'AML done', type: 'checkbox' }
];
r = await call('PUT', `/fields/board/${BOARD}`, { body: { fields, updatedAt: 0 } });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.fields[0].options[1].color, 'light-gray', 'unknown colours fall back');
assert.equal(r.body.fields[2].badge, false, 'notes cannot be badges');
assert.equal(r.body.fields[3].shown, false);
const v1 = r.body.updatedAt;
assert.ok(v1 > 0);
// Stale edit is refused; current version accepted.
assert.equal((await call('PUT', `/fields/board/${BOARD}`, { body: { fields, updatedAt: 0 } })).status, 409);
assert.equal((await call('PUT', `/fields/board/${BOARD}`, { body: { fields: [{ id: 'x', name: '', type: 'text' }], updatedAt: v1 } })).status, 400);
assert.equal((await call('PUT', `/fields/board/${BOARD}`, { body: { fields: [{ id: 'x', name: 'X', type: 'choice', options: [] }], updatedAt: v1 } })).status, 400);

// Card values.
r = await call('GET', `/fields/card/${CARD}`);
assert.equal(r.status, 200);
assert.equal(r.body.boardId, BOARD);
assert.equal(r.body.fields.length, 6);
assert.deepEqual(r.body.values, {});
assert.equal(r.body.visible, null);

const notes = 'Debtors\n- August 2026 sales missing\n- Sales not received?\n\nCreditors\n- Wages - 750.80 difference';
r = await call('PATCH', `/fields/card/${CARD}`, { body: { values: { vat: 'v', num: ' 01234567 ', chk: notes, fee: '1,250.50', aml: true, ye: '2026-08-31' } } });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.deepEqual(r.body.values, { vat: 'v', num: '01234567', chk: notes, fee: 1250.5, aml: true, ye: '2026-08-31' });

// Two people editing different fields do not overwrite each other; null clears a value.
await call('PATCH', `/fields/card/${CARD}`, { body: { values: { num: '07654321' } } });
r = await call('PATCH', `/fields/card/${CARD}`, { body: { values: { fee: null, aml: false } } });
assert.deepEqual(r.body.values, { vat: 'v', num: '07654321', chk: notes, ye: '2026-08-31' });

// Visible fields: set, filtered to known ids, reset to board default.
r = await call('PATCH', `/fields/card/${CARD}`, { body: { visible: ['vat', 'chk', 'ghost'] } });
assert.deepEqual(r.body.visible, ['vat', 'chk']);
r = await call('PATCH', `/fields/card/${CARD}`, { body: { values: { num: '1' } } });
assert.deepEqual(r.body.visible, ['vat', 'chk'], 'value edits keep the visible list');
r = await call('PATCH', `/fields/card/${CARD}`, { body: { visible: null } });
assert.equal(r.body.visible, null);

// Validation errors.
for (const values of [{ vat: 'zzz' }, { fee: 'abc' }, { ye: '31/08/2026' }, { aml: 'yes' }, { ghost: 1 }, { chk: 'x'.repeat(20001) }]) {
  const bad = await call('PATCH', `/fields/card/${CARD}`, { body: { values } });
  assert.equal(bad.status, 400, `${JSON.stringify(values).slice(0, 40)} -> ${bad.status}`);
}
assert.equal((await call('PATCH', `/fields/card/${STRANGER_CARD}`, { body: { values: { num: 'x' } } })).status, 403);

// Board view returns every card's values.
await call('PATCH', `/fields/card/${CARD2}`, { body: { values: { vat: 'n' } } });
r = await call('GET', `/fields/board/${BOARD}`);
assert.deepEqual(Object.keys(r.body.cards).sort(), [CARD, CARD2].sort());
assert.equal(r.body.cards[CARD2].values.vat, 'n');

// New field types, layout fields and display options.
r = await call('GET', `/fields/board/${BOARD}`);
const v2 = r.body.updatedAt;
const rich = [
  ...r.body.fields,
  { id: 'sec', name: 'Accounts Schedules Things to Check', type: 'section', collapsed: true, shown: true, badge: true },
  { id: 'hdr', name: 'Balance sheet', type: 'header', color: 'blue' },
  { id: 'deb', name: 'Debtors', type: 'notes', width: 'half', label: 'left', help: 'What is missing', placeholder: '- item', required: true },
  { id: 'tags', name: 'Services', type: 'multi', options: [{ id: 'bk', label: 'Bookkeeping', color: 'green' }, { id: 'pr', label: 'Payroll', color: 'blue' }] },
  { id: 'stars', name: 'Client rating', type: 'rating', max: 7, badge: true, badgeName: true },
  { id: 'pct', name: 'Progress', type: 'progress' },
  { id: 'web', name: 'Website', type: 'url' },
  { id: 'mail', name: 'Email', type: 'email' },
  { id: 'tel', name: 'Phone', type: 'phone' },
  { id: 'fee2', name: 'Annual fee', type: 'number', format: 'gbp', decimals: 9, width: 'nope' },
  { id: 'st', name: 'Status', type: 'choice', display: 'dropdown', options: [{ id: 'a', label: 'Open' }] }
];
r = await call('PUT', `/fields/board/${BOARD}`, { body: { fields: rich, updatedAt: v2 } });
assert.equal(r.status, 200, JSON.stringify(r.body));
const byId = Object.fromEntries(r.body.fields.map((f) => [f.id, f]));
assert.deepEqual(byId.sec, { id: 'sec', name: 'Accounts Schedules Things to Check', type: 'section', color: '', collapsed: true }, 'layout fields keep only layout props');
assert.equal(byId.hdr.color, 'blue');
assert.equal(byId.deb.width, 'half');
assert.equal(byId.deb.label, 'left');
assert.equal(byId.deb.required, true);
assert.equal(byId.stars.max, 7);
assert.equal(byId.stars.badgeName, true);
assert.equal(byId.fee2.decimals, 2, 'bad decimals fall back');
assert.equal(byId.fee2.width, 'full', 'bad width falls back');
assert.equal(byId.st.display, 'dropdown');
r = await call('PATCH', `/fields/card/${CARD}`, { body: { values: { tags: ['pr', 'bk', 'pr'], stars: 6, pct: '42.25%', web: 'example.com/x', mail: 'a@b.co', tel: '+44 (0)20 7946 0000', fee2: '£1,200' } } });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.deepEqual(r.body.values.tags, ['pr', 'bk']);
assert.equal(r.body.values.pct, 42.3);
assert.equal(r.body.values.web, 'https://example.com/x');
assert.equal(r.body.values.fee2, 1200);
for (const values of [{ sec: 'x' }, { tags: ['zz'] }, { stars: 8 }, { pct: 101 }, { web: 'javascript:alert(1)' }, { mail: 'nope' }, { tel: 'call me' }]) {
  const bad = await call('PATCH', `/fields/card/${CARD}`, { body: { values } });
  assert.equal(bad.status, 400, `${JSON.stringify(values)} -> ${bad.status}`);
}
r = await call('PATCH', `/fields/card/${CARD}`, { body: { visible: ['sec', 'deb', 'tags'] } });
assert.deepEqual(r.body.visible, ['deb', 'tags'], 'layout fields are not part of the visible list');
r = await call('PATCH', `/fields/card/${CARD}`, { body: { values: { tags: [], stars: 0 } } });
assert.equal(r.body.values.tags, undefined, 'empty multi clears');
assert.equal(r.body.values.stars, undefined, 'zero rating clears');

// Saved table views.
r = await call('PUT', `/fields/board/${OTHER_BOARD}/views`, { body: { views: [] } });
assert.equal(r.status, 403);
const views = [{ id: 'main', name: 'Main Table', search: ' acme ', filters: [{ field: 'vat', op: 'is', value: 'v' }, { field: '', op: 'is' }, { field: 'num', op: 'bogus', value: 'x' }], sort: { field: 'ye', dir: -1 }, columns: ['vat', 'ye'], groupBy: '__list', limit: 999 }];
r = await call('PUT', `/fields/board/${BOARD}/views`, { body: { views } });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.deepEqual(r.body.views[0], { id: 'main', name: 'Main Table', search: 'acme', filters: [{ field: 'vat', op: 'is', value: 'v' }, { field: 'num', op: 'is', value: 'x' }], sort: { field: 'ye', dir: -1 }, columns: ['vat', 'ye'], groupBy: '__list', limit: 250 });
r = await call('GET', `/fields/board/${BOARD}`);
assert.equal(r.body.views.length, 1);
assert.equal(r.body.fields.length, rich.length, 'saving views keeps the fields');
assert.equal((await call('PUT', `/fields/board/${BOARD}/views`, { body: { views: [{ id: 'x' }] } })).status, 400);
assert.equal((await call('PUT', `/fields/card/${CARD}/views`, { body: { views: [] } })).status, 404);
// Views on a board that has no fields yet.
access['good-token-1'].boards.push('f'.repeat(24));
r = await call('PUT', `/fields/board/${'f'.repeat(24)}/views`, { body: { views: [{ id: 'v', name: 'V' }] } });
assert.equal(r.status, 200);
r = await call('PUT', `/fields/board/${'f'.repeat(24)}`, { body: { fields: [{ id: 'a', name: 'A', type: 'text' }], updatedAt: 0 } });
assert.equal(r.status, 200, 'first field save works after views were saved');

// Card history: record client stage changes; the name comes from Trello, not the request.
r = await call('POST', `/fields/card/${CARD}/log`, { body: { kind: 'stage', data: { track: 'vat', from: 'In progress', to: 'Review' }, member: 'Someone else' } });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.event.member, 'Ann Example');
await call('POST', `/fields/card/${CARD}/log`, { body: { kind: 'deadline', data: { track: 'bookkeeping', to: '2026-08-15', auto: '2026-07-31' } } });
await call('POST', `/fields/card/${CARD}/log`, { body: { kind: 'track', data: { track: 'paye', on: true } } });
r = await call('GET', `/fields/card/${CARD}/log`);
assert.equal(r.status, 200);
assert.deepEqual(r.body.events.map((e) => e.kind), ['track', 'deadline', 'stage'], 'newest first');
assert.deepEqual(r.body.events[2].data, { track: 'vat', from: 'In progress', to: 'Review' });
assert.equal(r.body.events[2].member, 'Ann Example');
for (const body of [{ kind: 'hack', data: { track: 'vat' } }, { kind: 'stage', data: { track: 'nope' } }, { kind: 'deadline', data: { track: 'vat', to: '31/08/2026' } }]) {
  assert.equal((await call('POST', `/fields/card/${CARD}/log`, { body })).status, 400, JSON.stringify(body));
}
// Checklist state changes go in the same history.
r = await call('POST', `/fields/card/${CARD}/log`, { body: { kind: 'check', data: { item: 'ci1', name: 'Bank statements', from: null, to: 'Waiting', toIcon: '⏳', extra: 'x' } } });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.deepEqual(r.body.event.data, { item: 'ci1', name: 'Bank statements', from: null, to: 'Waiting', fromIcon: null, toIcon: '⏳' });
assert.equal((await call('POST', `/fields/card/${CARD}/log`, { body: { kind: 'check', data: { name: 'No id' } } })).status, 400);
assert.equal((await call('GET', `/fields/card/${CARD}/log`)).body.events[0].kind, 'check');
assert.equal((await call('GET', `/fields/card/${STRANGER_CARD}/log`)).status, 403);
assert.equal((await call('GET', `/fields/board/${BOARD}/log`)).status, 404);
assert.equal((await call('PUT', `/fields/card/${CARD}/views`, { body: { views: [] } })).status, 404);
assert.equal((await call('GET', `/fields/card/${CARD2}/log`)).body.events.length, 0, 'history is per card');

// Checklist tick states: per card, merged item by item; null removes; only known states.
{
  const item = (n) => String(n).padStart(24, 'a');
  r = await call('GET', `/fields/card/${CARD}/ticks`);
  assert.deepEqual(r.body, { states: {}, defs: null, cardDefs: null });
  r = await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(1)]: 'waiting', [item(2)]: 'almost' } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(2)]: null, [item(3)]: 'na' } } });
  assert.deepEqual(r.body.states, { [item(1)]: 'waiting', [item(3)]: 'na' }, 'merged; null removes');
  assert.equal(r.body.defs, null, 'default states until the board defines its own');
  assert.deepEqual((await call('GET', `/fields/card/${CARD}/ticks`)).body.states, { [item(1)]: 'waiting', [item(3)]: 'na' });
  assert.deepEqual((await call('GET', `/fields/card/${CARD2}/ticks`)).body.states, {}, 'per card');
  for (const states of [{ [item(1)]: 'done' }, { [item(1)]: 'bogus' }, { 'not-an-id': 'waiting' }, {}, ['waiting'], null]) {
    assert.equal((await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states } })).status, 400, JSON.stringify(states));
  }
  assert.equal((await call('GET', `/fields/card/${STRANGER_CARD}/ticks`)).status, 403);
  // The board's own states: add, rename, recolour, remove; Done stays and always ticks.
  assert.deepEqual((await call('GET', `/fields/board/${BOARD}/ticks`)).body, { defs: null });
  const defs = [{ id: 'done', label: 'Received', icon: '✓', color: 'green', complete: false }, { id: 'chased', label: 'Chased', icon: '✉', color: 'orange' },
    { id: 'na', label: 'Not needed', icon: '–', color: 'nope', complete: true }, { id: 'odd', label: ' Odd ', icon: 'far too long an icon' }];
  r = await call('PUT', `/fields/board/${BOARD}/ticks`, { body: { defs } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.defs, [{ id: 'done', label: 'Received', icon: '✓', color: 'green', complete: true }, { id: 'chased', label: 'Chased', icon: '✉', color: 'orange', complete: false },
    { id: 'na', label: 'Not needed', icon: '–', color: 'light-gray', complete: true }, { id: 'odd', label: 'Odd', icon: '✓', color: 'light-gray', complete: false }]);
  assert.equal((await call('GET', `/fields/card/${CARD}/ticks`)).body.defs[1].label, 'Chased', 'cards get the board states');
  assert.equal((await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(5)]: 'chased' } } })).status, 200, 'a new state can be used');
  assert.equal((await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(5)]: 'waiting' } } })).status, 400, 'a removed state cannot');
  for (const bad of [[{ id: 'chased', label: 'Chased' }], [{ id: 'done', label: '' }], [{ id: 'done', label: 'A' }, { id: 'done', label: 'B' }], [{ id: 'bad id!', label: 'X' }, { id: 'done', label: 'Done' }], [], 'x']) {
    assert.equal((await call('PUT', `/fields/board/${BOARD}/ticks`, { body: { defs: bad } })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('PUT', `/fields/board/${OTHER_BOARD}/ticks`, { body: { defs } })).status, 403);
  r = await call('PUT', `/fields/board/${BOARD}/ticks`, { body: { defs: null } });
  assert.deepEqual(r.body, { defs: null }, 'back to the defaults');
  assert.equal((await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(5)]: 'waiting' } } })).status, 200);
  assert.equal((await call('PUT', `/fields/card/${CARD}/ticks`, { body: { states: {} } })).status, 400, 'PUT is for the card\'s own states');
  // A card's own extra states, on top of the board's.
  assert.equal((await call('GET', `/fields/card/${CARD}/ticks`)).body.cardDefs, null);
  const mine = [{ id: 'sent', label: 'Sent to client', icon: '✉', color: 'blue' }, { id: 'signed', label: 'Signed', icon: '✍', color: 'green', complete: true }];
  r = await call('PUT', `/fields/card/${CARD}/ticks`, { body: { cardDefs: mine } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.cardDefs.map((d) => [d.id, d.complete]), [['sent', false], ['signed', true]]);
  assert.deepEqual(r.body.states, { [item(1)]: 'waiting', [item(3)]: 'na', [item(5)]: 'waiting' }, 'item states kept');
  assert.equal((await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(6)]: 'sent' } } })).status, 200, 'a card state can be used on its card');
  assert.equal((await call('PATCH', `/fields/card/${CARD2}/ticks`, { body: { states: { [item(6)]: 'sent' } } })).status, 400, 'but not on another card');
  assert.equal((await call('GET', `/fields/card/${CARD2}/ticks`)).body.cardDefs, null, 'per card');
  // A fresh card: saving its states makes the row.
  r = await call('PUT', `/fields/card/${CARD2}/ticks`, { body: { cardDefs: [{ id: 'x1', label: 'Posted', icon: '✉', color: 'sky' }] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.states, {});
  for (const bad of [[{ id: 'done', label: 'Mine' }], [{ id: 'waiting', label: 'Clash' }], [{ id: 'q1', label: '' }], [{ id: 'q1', label: 'A' }, { id: 'q1', label: 'B' }], 'x', Array.from({ length: 21 }, (_, k) => ({ id: `s${k}`, label: 'S' }))]) {
    assert.equal((await call('PUT', `/fields/card/${CARD}/ticks`, { body: { cardDefs: bad } })).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal((await call('PUT', `/fields/card/${STRANGER_CARD}/ticks`, { body: { cardDefs: mine } })).status, 403);
  r = await call('PUT', `/fields/card/${CARD}/ticks`, { body: { cardDefs: [] } });
  assert.equal(r.body.cardDefs, null, 'none left');
  assert.equal((await call('PATCH', `/fields/card/${CARD}/ticks`, { body: { states: { [item(6)]: 'signed' } } })).status, 400, 'a removed card state cannot be used');
  r = await call('PUT', `/fields/card/${CARD}/ticks`, { body: { cardDefs: null } });
  assert.equal(r.status, 200);
}

// View history: one row per view, at most once per member per card every 30 minutes.
{
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    let v = await call('POST', `/fields/card/${CARD}/seen`);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(v.body.recorded, true);
    assert.equal((await call('POST', `/fields/card/${CARD}/seen`)).body.recorded, false, 'not again within 30 minutes');
    clock += 29 * 60 * 1000;
    assert.equal((await call('POST', `/fields/card/${CARD}/seen`)).body.recorded, false);
    clock += 2 * 60 * 1000;
    assert.equal((await call('POST', `/fields/card/${CARD}/seen`)).body.recorded, true, 'after 30 minutes');
    assert.equal((await call('POST', `/fields/card/${CARD2}/seen`)).body.recorded, true, 'per card');
    v = await call('GET', `/fields/card/${CARD}/seen`);
    assert.equal(v.body.views.length, 2);
    assert.ok(v.body.views[0].at > v.body.views[1].at, 'newest first');
    assert.equal(v.body.views[0].member, 'Ann Example');
    assert.equal((await call('GET', `/fields/card/${STRANGER_CARD}/seen`)).status, 403);
    assert.equal((await call('POST', `/fields/card/${STRANGER_CARD}/seen`)).status, 403);
    assert.equal((await call('PUT', `/fields/card/${CARD}/seen`, { body: {} })).status, 405);
    assert.equal((await call('DELETE', `/fields/card/${CARD}/seen`)).body.cleared, true);
    assert.deepEqual((await call('GET', `/fields/card/${CARD}/seen`)).body.views, []);
    assert.equal((await call('GET', `/fields/card/${CARD2}/seen`)).body.views.length, 1, 'other cards kept');
  } finally { Date.now = realNow; }
}

// Import sample is stored.
r = await call('POST', `/fields/board/${BOARD}/sample`, { body: { board: [{ idPlugin: 'p', value: '{}' }] } });
assert.equal(r.status, 200);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM import_samples').get().n, 1);

// Access checks are cached: repeating a call does not ask Trello again.
const before = trelloCalls;
await call('GET', `/fields/card/${CARD}`);
assert.equal(trelloCalls, before);

// Companies House routes are unaffected and still GET-only.
assert.equal((await call('POST', '/company/00000006', { body: {} })).status, 405);
assert.equal((await call('GET', '/health', { token: null })).status, 200);

console.log('✓ worker fields tests passed');
