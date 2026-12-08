// Parses every JS module in public/ and worker/ and runs the pure unit checks.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.js') || p.endsWith('.mjs')) out.push(p);
  }
  return out;
}

const files = [...walk('public/js'), ...walk('worker/src')];
let failed = 0;
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) { failed += 1; console.error(`✗ ${file}\n${r.stderr}`); } else console.log(`✓ ${file}`);
}

// Pure-logic unit checks (no Trello needed).
const { daysUntil, addMonths, monthsFromEnd, deadlineColor } = await import('../public/js/lib/util.js');
const { numberItems, depthOf, withDepth, CHECK_STATES, itemState, stateChange, blockEnd, dropPositions, sortItems, filterItems, orderPositions, mergeStateDefs } = await import('../public/js/tabs/checklist.js');
{ // Drag to reorder: an item moves with its sub-points; positions land between the neighbours.
  const items = [['a', 0, 100], ['b', 0, 200], ['b1', 1, 300], ['b2', 2, 400], ['c', 0, 500], ['d', 0, 600]].map(([id, depth, pos]) => ({ id, depth, pos }));
  assert.equal(blockEnd(items, 1), 4, 'b with b1 and b2');
  assert.equal(blockEnd(items, 2), 4);
  assert.equal(blockEnd(items, 4), 5);
  assert.deepEqual(dropPositions(items, 1, 3, 1), [], 'dropped where it was');
  assert.deepEqual(dropPositions(items, 1, 3, 0), [{ id: 'b', pos: 25 }, { id: 'b1', pos: 50 }, { id: 'b2', pos: 75 }], 'to the top, before a');
  assert.deepEqual(dropPositions(items, 1, 3, 2), [{ id: 'b', pos: 525 }, { id: 'b1', pos: 550 }, { id: 'b2', pos: 575 }], 'between c and d');
  const end = dropPositions(items, 0, 1, 5);
  assert.equal(end.length, 1);
  assert.ok(end[0].pos > 600, 'to the end, after d');
  const order = (moves) => [...items].map((it) => ({ ...it, pos: (moves.find((m) => m.id === it.id) || it).pos })).sort((x, y) => x.pos - y.pos).map((it) => it.id).join(' ');
  assert.equal(order(dropPositions(items, 4, 1, 1)), 'a c b b1 b2 d');
  assert.equal(order(dropPositions(items, 0, 1, 3)), 'b b1 b2 a c d', 'rest = b b1 b2 c d; before c');
  assert.equal(order(dropPositions(items, 0, 1, 4)), 'b b1 b2 c a d', 'before d');
}
{ // Tick icons: grouped and named, no repeats, and short enough for the worker to keep.
  const { TICK_ICON_GROUPS, TICK_ICONS } = await import('../public/js/lib/field-styles.js');
  const W = await import('../worker/src/fields.js');
  assert.ok(TICK_ICONS.length >= 100, `${TICK_ICONS.length} icons`);
  assert.equal(new Set(TICK_ICONS).size, TICK_ICONS.length, 'no icon twice');
  for (const s of CHECK_STATES) assert.ok(TICK_ICONS.includes(s.icon), `default state icon ${s.icon} in the list`);
  for (const [group, list] of TICK_ICON_GROUPS) for (const [icon, name] of list) assert.ok(group && name && icon, 'named');
  const defs = W.sanitizeCheckStateDefs([{ id: 'done', label: 'Done' }, ...TICK_ICONS.slice(0, 19).map((icon, k) => ({ id: `s${k}`, label: 'S', icon }))]);
  assert.deepEqual(defs.slice(1).map((d) => d.icon), TICK_ICONS.slice(0, 19));
  for (let k = 0; k < TICK_ICONS.length; k += 19) {
    const chunk = TICK_ICONS.slice(k, k + 19);
    assert.deepEqual(W.sanitizeCheckStateDefs([{ id: 'done', label: 'Done' }, ...chunk.map((icon, j) => ({ id: `s${j}`, label: 'S', icon }))]).slice(1).map((d) => d.icon), chunk, 'the worker keeps every icon');
  }
}
{ // Board states first, then the card's own; a card state the board has since taken is dropped.
  const merged = mergeStateDefs(null, [{ id: 'sent', label: 'Sent' }, { id: 'waiting', label: 'Clash' }]);
  assert.deepEqual(merged.map((d) => d.id), [...CHECK_STATES.map((d) => d.id), 'sent']);
  assert.equal(merged.at(-1).card, true);
  assert.ok(!merged[0].card);
  assert.deepEqual(mergeStateDefs([{ id: 'done', label: 'Done' }], null).map((d) => d.id), ['done']);
}
{ // Checklist sorting and filtering: sub-points stay under their item.
  const by = (id) => CHECK_STATES.find((s) => s.id === id);
  const st = { a: 'waiting', b2: 'almost', c: 'done' };
  const items = [['a', 'Step 10', 0, 'incomplete'], ['b', 'Step 2', 0, 'incomplete'], ['b1', 'zeta', 1, 'incomplete'], ['b2', 'alpha', 1, 'incomplete'], ['c', 'Bank', 0, 'complete'], ['d', 'apple', 0, 'incomplete']]
    .map(([id, text, depth, state], k) => ({ id, text, depth, state, pos: (k + 1) * 100 }));
  const stateOf = (it) => (it.state === 'complete' ? by('done') : st[it.id] ? by(st[it.id]) : null);
  const ids = (list) => list.map((it) => it.id).join(' ');
  assert.equal(ids(sortItems(items, 'manual')), 'a b b1 b2 c d');
  assert.equal(ids(sortItems(items, 'az')), 'd c b b2 b1 a', 'natural numbers: Step 2 before Step 10; sub-points sorted under b');
  assert.equal(ids(sortItems(items, 'za')), 'a b b1 b2 c d');
  assert.equal(ids(sortItems(items, 'open')), 'a b b1 b2 d c');
  assert.equal(ids(sortItems(items, 'state', stateOf)), 'a b b2 b1 d c', 'waiting, then no state, then done; almost before none among sub-points');
  const f = (opts) => { const r = filterItems(items, opts, stateOf); return [ids(items.filter((it) => r.visible.has(it.id))), r.matched.size]; };
  assert.deepEqual(f({}), ['a b b1 b2 c d', 6]);
  assert.deepEqual(f({ q: 'ALPHA' }), ['b b2', 1], 'a matching sub-point brings its parent');
  assert.deepEqual(f({ show: 'done' }), ['c', 1]);
  assert.deepEqual(f({ show: 'open' }), ['a b b1 b2 d', 5]);
  assert.deepEqual(f({ show: 'none' }), ['b b1 d', 3]);
  assert.deepEqual(f({ show: 'state:almost' }), ['b b2', 1]);
  assert.deepEqual(f({ q: 'step', show: 'state:waiting' }), ['a', 1]);
  assert.deepEqual(orderPositions(items, items), [], 'already in order');
  const sorted = sortItems(items, 'az');
  const moves = orderPositions(items, sorted);
  const after = items.map((it) => ({ ...it, pos: (moves.find((m) => m.id === it.id) || it).pos })).sort((x, y) => x.pos - y.pos);
  assert.equal(ids(after), ids(sorted), 'saved positions give the sorted order');
}
{ // Checklist tick states: Trello's tick wins when it disagrees with the saved state.
  const W = await import('../worker/src/fields.js');
  assert.deepEqual(CHECK_STATES.filter((s) => s.id !== 'done').map((s) => s.id), W.CHECK_STATES, 'tick states in step with the worker');
  const by = (id) => CHECK_STATES.find((s) => s.id === id);
  const open = { state: 'incomplete' };
  const ticked = { state: 'complete' };
  assert.equal(itemState(open, undefined), null);
  assert.equal(itemState(open, 'waiting').id, 'waiting');
  assert.equal(itemState(ticked, undefined).id, 'done');
  assert.equal(itemState(ticked, 'waiting').id, 'done', 'ticked in Trello after being set to waiting');
  assert.equal(itemState(ticked, 'na').id, 'na');
  assert.equal(itemState(open, 'na'), null, 'unticked in Trello after "not needed"');
  assert.deepEqual(stateChange(open, undefined, by('done')), { trello: 'complete', saved: undefined }, 'a plain tick only touches Trello');
  assert.deepEqual(stateChange(open, undefined, by('waiting')), { trello: null, saved: 'waiting' });
  assert.deepEqual(stateChange(open, 'waiting', by('done')), { trello: 'complete', saved: null }, 'ticking clears the waiting state');
  assert.deepEqual(stateChange(ticked, undefined, by('almost')), { trello: 'incomplete', saved: 'almost' });
  assert.deepEqual(stateChange(ticked, 'na', null), { trello: 'incomplete', saved: null });
  assert.deepEqual(stateChange(open, undefined, by('na')), { trello: 'complete', saved: 'na' });
}
const { normaliseNumber, toSnapshot, looksLikeCompanyNumber } = await import('../public/js/tabs/company.js');
const { shapeCompany, shapeSearch } = await import('../worker/src/index.js');
const { TRACKS } = await import('../public/js/features/crm.js');

assert.equal(addMonths('2025-03-31', 9, 1), '2026-01-01');
assert.equal(addMonths('2025-01-31', 1), '2025-02-28');
assert.equal(TRACKS.vat.deadline('2025-03-31'), '2025-05-07');
assert.equal(monthsFromEnd('2025-06-30', 9), '2026-03-31');
assert.equal(monthsFromEnd('2025-06-30', 9, 1), '2026-04-01');
assert.equal(monthsFromEnd('2025-03-31', 9, 1), '2026-01-01');
assert.equal(monthsFromEnd('2025-06-15', 9), '2026-03-15');
assert.equal(TRACKS.accounts.deadline('2025-06-30'), '2026-03-31');
assert.equal(TRACKS.vat.deadline('2025-06-30'), '2025-08-07');
assert.equal(TRACKS.paye.deadline('2025-06-30'), '2025-07-22');
assert.equal(deadlineColor('2000-01-01'), 'red');
assert.ok(daysUntil('2000-01-01') < 0);
assert.deepEqual(numberItems([{ depth: 0 }, { depth: 1 }, { depth: 1 }, { depth: 0 }, { depth: 1 }, { depth: 2 }]), ['1', '1.1', '1.2', '2', '2.1', '2.1.1']);
assert.deepEqual(depthOf('↳ ↳ Reconcile bank'), { depth: 2, text: 'Reconcile bank' });
assert.equal(withDepth('x', 2), '↳ ↳ x');
assert.equal(normaliseNumber(' 1234567 '), '01234567');
assert.equal(normaliseNumber('sc123456'), 'SC123456');
const shaped = shapeCompany({
  company_number: '00000006', company_name: 'TEST LTD', company_status: 'active', type: 'ltd', date_of_creation: '2010-01-01',
  registered_office_address: { address_line_1: '1 Street', locality: 'Town', postal_code: 'AB1 2CD' },
  accounts: { next_due: '2026-03-31', next_made_up_to: '2025-06-30', overdue: false, accounting_reference_date: { day: '30', month: '06' } },
  confirmation_statement: { next_due: '2026-02-14', next_made_up_to: '2026-01-31' }
}, { items: [{ name: 'DOE, Jane', officer_role: 'director', appointed_on: '2010-01-01' }, { name: 'OLD, Bob', officer_role: 'director', resigned_on: '2015-01-01' }] });
assert.equal(shaped.officers.length, 1);
assert.equal(shaped.accounts.ard, '30/06');
const snap = toSnapshot(shaped);
assert.equal(snap.ctPaymentDue, '2026-04-01');
assert.equal(snap.ctReturnDue, '2026-06-30');
assert.ok(JSON.stringify(snap).length < 1200, 'snapshot stays small');
for (const n of ['00000006', '6', ' 1234 5678 ', 'SC123456', 'sc123456', 'NI012345', 'OC301234', 'R0123456']) assert.ok(looksLikeCompanyNumber(n), `${n} is a company number`);
for (const n of ['Acme Ltd', 'acme', '3M', 'BT', '123456789', 'SC12345', 'ABC12345', '']) assert.ok(!looksLikeCompanyNumber(n), `${n} is a name`);
const found = shapeSearch({ items: [
  { company_number: '00000006', title: 'TEST LTD', company_status: 'active', company_type: 'ltd', date_of_creation: '2010-01-01', address_snippet: '1 Street, Town, AB1 2CD' },
  { company_number: 'SC000001', title: 'OLD LTD', company_status: 'dissolved', address: { address_line_1: '2 Road', locality: 'Glasgow' } },
  { title: 'NO NUMBER' }
] });
assert.equal(found.length, 2, 'items without a company number are dropped');
assert.deepEqual(found[0], { number: '00000006', name: 'TEST LTD', status: 'active', type: 'ltd', incorporated: '2010-01-01', ceased: null, address: '1 Street, Town, AB1 2CD' });
assert.equal(found[1].address, '2 Road, Glasgow');
assert.deepEqual(shapeSearch({}), []);
assert.deepEqual(shapeSearch(null), []);
const { formatValue, badgesFor, visibleFields, csvCell } = await import('../public/js/lib/fields.js');
const notesField = { id: 'n', name: 'Check', type: 'notes' };
assert.equal(formatValue(notesField, 'Debtors\n- Sales missing\n- Wages', { short: true }), 'Debtors · Sales missing · Wages');
const vatField = { id: 'v', name: 'VAT', type: 'choice', badge: true, options: [{ id: 'y', label: 'VAT', color: 'green' }] };
const yeField = { id: 'd', name: 'Year end', type: 'date', badge: true, shown: false };
assert.deepEqual(visibleFields([vatField, yeField, notesField], null).map((f) => f.id), ['v', 'n'], 'board default uses "shown"');
assert.deepEqual(visibleFields([vatField, yeField, notesField], ['d']).map((f) => f.id), ['d']);
assert.deepEqual(badgesFor([vatField, yeField], { values: { v: 'y', d: '2000-01-01' }, visible: null }), [{ text: 'VAT', color: 'green' }], 'hidden fields give no badge');
assert.equal(badgesFor([vatField, yeField], { values: { v: 'y', d: '2000-01-01' }, visible: ['d'] })[0].color, 'red');
assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`, 'CSV formula injection is neutralised');
assert.equal(csvCell('a "b"'), '"a ""b"""');
const { shownBadges } = await import('../public/js/lib/deadline-badges.js');
assert.equal(shownBadges({}).accounts, true);
assert.equal(shownBadges({}).ctReturn, false, 'CT600 is off by default');
assert.equal(shownBadges({ stageBadges: false }).crm_vat, false, 'old switch still respected');
assert.equal(shownBadges({ stageBadges: false, cardBadges: { crm_vat: true } }).crm_vat, true, 'explicit choice wins');
assert.equal(shownBadges({ cardBadges: { accounts: false, bogus: true } }).accounts, false);
assert.equal(shownBadges({ cardBadges: { bogus: true } }).bogus, undefined);
const { fromTemplate, TEMPLATES, sampleValue, formatNumber, isLayout: isLayoutField } = await import('../public/js/lib/fields.js');
for (const tpl of TEMPLATES) {
  const f = fromTemplate(tpl);
  assert.ok(f.id && f.name && f.type, `template ${tpl.name} makes a field`);
  if (!isLayoutField(f)) sampleValue(tpl, f);
}
assert.equal(formatNumber({ format: 'gbp', decimals: 2 }, 1500), '£1,500.00');
assert.equal(formatNumber({ format: 'percent', decimals: 0 }, 72), '72%');
assert.equal(formatValue({ type: 'multi', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, ['b', 'a']), 'B, A');
assert.equal(formatValue({ type: 'rating', max: 5 }, 3, { short: true }), '★★★☆☆');
assert.deepEqual(badgesFor([{ id: 'r', name: 'Docs', type: 'text', badge: true, required: true, shown: true }], { values: {}, visible: null }), [{ text: 'Docs: missing', color: 'red' }]);
assert.deepEqual(badgesFor([{ id: 'c', name: 'VAT', type: 'choice', badge: true, badgeName: true, shown: true, options: [{ id: 'y', label: 'Yes', color: 'green' }] }], { values: { c: 'y' } }), [{ text: 'VAT: Yes', color: 'green' }]);
// Status tick: several states, each with an icon and colour; stored as the state's id.
{
  const W = await import('../worker/src/fields.js');
  const FL = await import('../public/js/lib/fields.js');
  const tick = { id: 't', name: 'Bank statements', type: 'tick', badge: true, shown: true, options: [
    { id: 'd', label: 'Done', color: 'green', icon: '✓' }, { id: 'w', label: 'Waiting', color: 'orange', icon: '⏳' }, { id: 'x', label: 'Not done', color: 'red', icon: '✗' }] };
  assert.equal(FL.formatValue(tick, 'w'), '⏳ Waiting');
  assert.equal(FL.sortValue(tick, 'x'), 2);
  assert.deepEqual(FL.badgesFor([tick], { values: { t: 'w' } }), [{ text: '⏳ Waiting', color: 'orange' }]);
  assert.deepEqual(FL.badgesFor([{ ...tick, badgeName: true }], { values: { t: 'd' } }), [{ text: 'Bank statements: ✓ Done', color: 'green' }]);
  assert.deepEqual(FL.badgesFor([tick], { values: {} }), [], 'no badge until a state is picked');
  const [saved] = W.sanitizeFields([{ ...tick, options: [...tick.options, { id: 'q', label: 'Query', color: 'purple', icon: 'way too long an icon' }, { id: 'n', label: 'No icon', color: 'nope' }] }]);
  assert.deepEqual(saved.options.map((o) => o.icon), ['✓', '⏳', '✗', '✓', '✓'], 'icons kept; bad or missing icons become ✓');
  assert.equal(saved.options[4].color, 'light-gray');
  assert.equal(W.sanitizeValue(saved, 'w'), 'w');
  assert.equal(W.sanitizeValue(saved, null), null);
  assert.throws(() => W.sanitizeValue(saved, true), /no state/);
  assert.throws(() => W.sanitizeFields([{ ...tick, options: [] }]), /at least one option/);
  const gallery = FL.TEMPLATES.find((tpl) => tpl.name === 'Status Tick');
  assert.deepEqual(FL.fromTemplate(gallery).options.map((o) => `${o.icon} ${o.label}`),
    ['✓ Done', '◕ Almost complete', '◑ In progress', '⏳ Waiting', '? Query', '✗ Not done', '– Not needed']);
}
// Every field type from the gallery: the worker accepts the definition and a sample value,
// and Clerkly can format, sort and badge it.
{
  const W = await import('../worker/src/fields.js');
  const FS = await import('../public/js/lib/field-styles.js');
  const FL = await import('../public/js/lib/fields.js');
  // Client and worker agree on style and format ids.
  assert.deepEqual(Object.keys(FS.PROGRESS_STYLES), W.PROGRESS_STYLES, 'progress styles in step');
  assert.deepEqual(Object.keys(FS.RATING_STYLES), W.RATING_STYLES, 'rating styles in step');
  assert.deepEqual(Object.keys(FS.TOGGLE_STYLES), W.TOGGLE_STYLES, 'toggle styles in step');
  assert.deepEqual(Object.keys(FS.DURATION_FORMATS), W.DURATION_FORMATS, 'duration formats in step');
  for (const k of Object.keys(FS.NUMBER_FORMATS)) assert.ok(W.NUMBER_FORMAT_IDS.includes(k), `number format ${k} known to worker`);
  assert.deepEqual(Object.fromEntries(Object.entries(FS.DATE_FORMATS).map(([k, d]) => [k, d.kind])), W.DATE_FORMAT_KINDS, 'date formats in step');
  assert.deepEqual(Object.keys(FL.TYPES).sort(), [...W.FIELD_TYPES].sort(), 'field types in step');

  const groups = {};
  for (const tpl of FL.TEMPLATES) groups[tpl.group] = (groups[tpl.group] || 0) + 1;
  assert.deepEqual(groups, { Basic: 10, Examples: 16, Advanced: 3, 'Progress Bars': 13, Ratings: 19, Toggles: 14, Numbers: 8, Dates: 29, Practice: 8, 'Status ticks': 3 }, 'gallery matches the Amazing Fields catalogue, plus Clerkly\'s status ticks');

  const made = FL.TEMPLATES.map((tpl) => ({ tpl, field: FL.fromTemplate(tpl) }));
  const clean = W.sanitizeFields(made.map((m) => m.field));
  assert.equal(clean.length, made.length);
  const ctx = { members: [FL.SAMPLE_MEMBER], cards: new Map([[FL.SAMPLE_CARD.id, FL.SAMPLE_CARD], ['c'.repeat(24), { id: 'c'.repeat(24), name: 'Acme', idShort: 7, dateLastActivity: '2026-11-20T10:00:00.000Z', badges: { checkItems: 4, checkItemsChecked: 3 } }]]), checklists: null };
  made.forEach(({ tpl, field }, i) => {
    const f = clean[i];
    if (W.isLayout(f)) return;
    if (W.isComputed(f)) {
      const v = FL.computedValue(f, 'c'.repeat(24), ctx);
      if (f.type === 'cardid') assert.equal(v, `${f.prefix}7`);
      if (f.type === 'checklist') assert.deepEqual(v, { done: 3, total: 4 });
      if (f.type === 'carddate') assert.equal(v, '2026-11-20T10:00:00.000Z');
      assert.throws(() => W.sanitizeValue(f, 'x'), /does not hold a value/);
      assert.ok(FL.formatValue(f, v, { short: true, ctx }).length, `${tpl.name} formats`);
      return;
    }
    const sample = FL.sampleValue(tpl, field);
    if (FL.isEmpty(sample)) return;
    const stored = W.sanitizeValue(f, sample);
    assert.notEqual(stored, null, `${tpl.group} / ${tpl.name}: sample value accepted`);
    const text = FL.formatValue(f, stored, { short: true, ctx });
    assert.ok(typeof text === 'string' && (text.length || f.type === 'checkbox'), `${tpl.group} / ${tpl.name}: formatted "${text}"`);
    FL.sortValue(f, stored);
    FL.badgesFor([{ ...f, badge: true, shown: true }], { values: { [f.id]: stored } }, { ctx, cardId: 'c'.repeat(24) });
  });

  // Styles render.
  assert.equal(FS.progressText('blockShade', 70), '███████░░░');
  assert.equal(FS.progressText('custom', 50, { cells: 4, filled: '🔵', empty: '⚪' }), '🔵🔵⚪⚪');
  assert.equal(FS.progressText('circles', 55), '●●●●●◐○○○○');
  assert.equal(FS.progressText('smooth', 100), '██████████');
  assert.equal(FS.progressText('smooth', 0), '          ');
  for (const k of Object.keys(FS.PROGRESS_STYLES)) for (const v of [0, 7, 33, 50, 99, 100]) assert.equal([...FS.progressText(k, v, { filled: '🔵', empty: '⚪' })].length, 10, `${k} ${v}% is 10 cells`);
  assert.equal(FS.ratingText('hearts', 3, 5), '♥♥♥♡♡');
  assert.equal(FS.ratingText('moons', 2, 4), '🌕🌕🌑🌑');
  // Numbers.
  const n = (format, v, extra = {}) => FS.formatNumberValue({ format, decimals: 2, ...extra }, v);
  assert.equal(n('standard', 1234.567), '1,234.57');
  assert.equal(n('nogroup', 1234.567), '1234.57');
  assert.equal(n('scientific', 1234.57), '1.23E3');
  assert.equal(n('engineering', 12345.6), '12.35E3');
  assert.equal(n('currency', 1234.5, { currency: 'GBP' }), '£1,234.50');
  assert.equal(n('currency', 1234.5, { currency: 'EUR' }), '€1,234.50');
  assert.equal(n('accounting', -1234.56, { currency: 'GBP' }), '(£1,234.56)');
  assert.equal(n('percent01', 0.72), '72%');
  assert.equal(n('percent100', 72), '72%');
  assert.equal(n('gbp', 10), '£10.00', 'older "gbp" fields still format');
  assert.equal(FS.scaleColor({ type: 'number', scale: true, low: 33, high: 66 }, 20), 'red');
  assert.equal(FS.scaleColor({ type: 'number', scale: true, low: 33, high: 66 }, 50), 'yellow');
  assert.equal(FS.scaleColor({ type: 'number', scale: true, low: 33, high: 66 }, 90), 'green');
  assert.equal(FS.scaleColor({ type: 'number', format: 'percent01', scale: true }, 0.9), 'green');
  assert.equal(FS.scaleColor({ type: 'number', scale: true, invert: true }, 90), 'red');
  // Dates: every format renders a value of its kind.
  for (const [k, d] of Object.entries(FS.DATE_FORMATS)) {
    const v = d.kind === 'time' ? '09:30' : d.kind === 'datetime' ? new Date(1983, 9, 14, 9, 30).toISOString() : '1983-10-14';
    const out = FS.formatDateValue({ format: k }, v);
    assert.ok(out && !/Invalid/.test(out), `${k} -> ${out}`);
    if (d.kind !== 'time') assert.ok(out.includes('83'), `${k} shows the year: ${out}`);
    if (d.kind !== 'date') assert.ok(/9|09/.test(out), `${k} shows the time: ${out}`);
  }
  assert.equal(FS.formatDateValue({ format: 'dateShort' }, '1983-10-14'), '14/10/1983');
  assert.equal(FS.formatDateValue({ format: 'dateHuge' }, '1983-10-14'), 'Friday, 14 October 1983');
  assert.equal(FS.formatDateValue({ format: 'yearOnly' }, '1983-10-14'), '1983');
  assert.equal(FS.formatDateValue({ format: 'time24' }, '09:30'), '09:30');
  // Worker date kinds.
  assert.equal(W.sanitizeValue({ name: 'T', type: 'date', format: 'time24' }, '09:30'), '09:30');
  assert.throws(() => W.sanitizeValue({ name: 'T', type: 'date', format: 'time24' }, '1983-10-14'));
  assert.equal(W.sanitizeValue({ name: 'D', type: 'date', format: 'datetimeFull' }, '1983-10-14T09:30:00.000+01:00'), '1983-10-14T08:30:00.000Z');
  assert.throws(() => W.sanitizeValue({ name: 'D', type: 'date', format: 'datetimeFull' }, '1983-10-14'));
  // Deadline warning days.
  const inDays = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  assert.equal(FS.dateColor({ warnDays: 7 }, inDays(3), () => 'x'), 'orange');
  assert.equal(FS.dateColor({ warnDays: 7 }, inDays(0), () => 'x'), 'red');
  assert.equal(FS.dateColor({ warnDays: 7 }, inDays(20), () => 'x'), 'green');
  assert.equal(FS.dateColor({}, inDays(20), () => 'default'), 'default');
  // Durations.
  for (const [s, m] of [['1:30', 90], ['1h 30m', 90], ['90m', 90], ['1.5h', 90], ['90', 90], ['2h', 120], ['45 mins', 45]]) assert.equal(FS.parseDuration(s), m, s);
  assert.equal(FS.parseDuration('soon'), null);
  assert.equal(FS.formatDuration({ format: 'clock' }, 90), '01:30');
  assert.equal(FS.formatDuration({ format: 'words' }, 90), '1h 30m');
  assert.equal(FS.formatDuration({ format: 'decimal' }, 90), '1.5 h');
  // Members and card references.
  const m = { id: 'm', name: 'Owner', type: 'member', multiple: false };
  assert.throws(() => W.sanitizeValue(m, ['a'.repeat(24), 'b'.repeat(24)]), /takes one/);
  assert.deepEqual(W.sanitizeValue({ ...m, multiple: true }, ['a'.repeat(24), 'b'.repeat(24), 'a'.repeat(24)]), ['a'.repeat(24), 'b'.repeat(24)]);
  assert.throws(() => W.sanitizeValue({ ...m, type: 'cardref' }, ['nope']));
  assert.equal(FL.formatValue({ type: 'member' }, [FL.SAMPLE_MEMBER.id], { ctx }), 'Ada Lovelace');
  // Checklist progress by name.
  const lists = { ...ctx, checklists: new Map([['c'.repeat(24), [{ name: 'Year end', done: 1, total: 2 }, { name: 'VAT', done: 2, total: 2 }]]]) };
  assert.deepEqual(FL.computedValue({ type: 'checklist', checklist: 'vat' }, 'c'.repeat(24), lists), { done: 2, total: 2 });
  assert.deepEqual(FL.computedValue({ type: 'checklist', checklist: '' }, 'c'.repeat(24), lists), { done: 3, total: 4 });
  assert.equal(FL.computedValue({ type: 'checklist', checklist: 'payroll' }, 'c'.repeat(24), lists), null);
  assert.equal(FL.createdAt('5f8d0d55b54764421b7156c3').slice(0, 10), '2020-10-19');
}
{ // Every icon a button refers to exists, in each colour, and buttons do not share icons.
  const { readFileSync, existsSync } = await import('node:fs');
  const used = [];
  for (const f of ['audit', 'bulk', 'crm', 'fields', 'relationships', 'routines', 'scheduler', 'print']) {
    const src = readFileSync(`public/js/features/${f}.js`, 'utf8');
    for (const m of src.matchAll(/(boardIcon|cardIcon)\('([a-z-]+)'\)/g)) used.push([m[1], m[2]]);
  }
  assert.equal(used.length, 10, 'five board buttons and five card buttons have icons');
  assert.equal(new Set(used.map(([, n]) => n)).size, used.length, 'each button has its own icon');
  for (const [kind, name] of used) for (const v of kind === 'boardIcon' ? ['dark', 'light'] : ['gray']) assert.ok(existsSync(`public/img/icons/${name}-${v}.svg`), `${name}-${v}.svg exists`);
}
{ // Period end from the card title; stage changed dates.
  const C = await import('../public/js/features/crm.js');
  const cases = {
    'Flexible Learning Tuition Ltd - ACC YE31.08.26': '2026-08-31',
    'Garrison Land - VAT QE 30/06/2026': '2026-06-30',
    'Year end 31 Aug 2026': '2026-08-31',
    'Acme (02.01.25) YE 31.03.26': '2026-03-31',
    'Acme PE: 5-4-27': '2027-04-05',
    'No date here': null,
    'Acme 2026 accounts': null,
    'Bad 31.02.26': null
  };
  for (const [title, want] of Object.entries(cases)) assert.equal(C.periodFromTitle(title), want, title);
  assert.equal(C.periodOf({ period: '2025-03-31' }, 'Acme YE31.08.26'), '2026-08-31', 'the title wins');
  assert.equal(C.periodOf({ period: '2025-03-31' }, 'Acme'), '2025-03-31', 'older saved period is the fallback');
  const s = C.summarize({ vat: { on: true, stage: 'In progress', changed: '2026-11-20' } }, null, 'Client - VAT QE 30.09.26');
  assert.equal(s[0].period, '2026-09-30');
  assert.equal(s[0].due, '2026-11-07');
  assert.equal(s[0].changed, '2026-11-20');
  assert.match(C.today(), /^\d{4}-\d{2}-\d{2}$/);
  // Adjustable deadlines: board rule for bookkeeping, hand-set deadline per card.
  assert.deepEqual(C.crmRules({}), { bookkeeping: { months: 1, days: 0 } });
  assert.deepEqual(C.crmRules({ crmRules: { bookkeeping: { months: 2, days: 14 } } }), { bookkeeping: { months: 2, days: 14 } });
  assert.deepEqual(C.crmRules({ crmRules: { bookkeeping: { months: -1, days: 'x' } } }), { bookkeeping: { months: 1, days: 0 } }, 'bad rules fall back');
  const bk = { on: true, stage: 'In progress' };
  assert.equal(C.autoDeadline('bookkeeping', bk, null, 'Client YE30.06.26'), '2026-07-31', 'default: period end + 1 month (month end)');
  assert.equal(C.autoDeadline('bookkeeping', bk, null, 'Client YE30.06.26', C.crmRules({ crmRules: { bookkeeping: { months: 0, days: 21 } } })), '2026-07-21');
  assert.equal(C.autoDeadline('bookkeeping', bk, null, 'Client YE30.06.26', C.crmRules({ crmRules: { bookkeeping: { months: 2, days: 14 } } })), '2026-09-14');
  assert.equal(C.ruleText('bookkeeping', C.crmRules({ crmRules: { bookkeeping: { months: 2, days: 14 } } })), 'Target (period end + 2 months 14 days)');
  assert.equal(C.ruleText('bookkeeping', C.crmRules({ crmRules: { bookkeeping: { months: 0, days: 0 } } })), 'Target (the period end)');
  assert.equal(C.deadlineOf('bookkeeping', { ...bk, deadline: '2026-08-15' }, null, 'Client YE30.06.26'), '2026-08-15', 'set by hand wins');
  const sm = C.summarize({ bookkeeping: { ...bk, deadline: '2026-08-15' }, vat: { on: true, stage: 'Review' } }, null, 'Client QE30.06.26');
  assert.equal(sm[0].due, '2026-08-15');
  assert.equal(sm[0].manual, true);
  assert.equal(sm[1].due, '2026-08-07');
  assert.equal(sm[1].manual, false);
}
{ // Print layouts: defaults, cleaning, compact storage.
  const P = await import('../public/js/lib/print-layout.js');
  const d = P.defaultLayout();
  assert.deepEqual(d.sections.map((s) => s.id), P.SECTION_ORDER);
  assert.equal(d.sections.find((s) => s.id === 'attachments').on, false);
  assert.equal(d.sections.find((s) => s.id === 'comments').opts.count, 5);
  assert.deepEqual(P.compactLayout(d), { sections: d.sections.map((s) => (s.on ? { id: s.id } : { id: s.id, on: false })), page: {} }, 'defaults store nothing extra');
  const custom = { sections: [{ id: 'comments', opts: { count: '10' } }, { id: 'bogus' }, { id: 'fields', on: false, opts: { show: 'nope' } }], page: { size: 'Letter', font: 'huge', footer: false } };
  const clean = P.sanitizeLayout(custom);
  assert.deepEqual(clean.sections.slice(0, 2).map((s) => s.id), ['comments', 'fields'], 'saved order kept, unknown dropped');
  assert.equal(clean.sections[0].opts.count, 10);
  assert.equal(clean.sections[1].on, false);
  assert.equal(clean.sections[1].opts.show, 'filled', 'bad choice falls back');
  assert.equal(clean.sections.length, P.SECTION_ORDER.length, 'sections missing from a saved layout are added');
  assert.equal(clean.page.size, undefined, 'always A4: no paper choice is kept');
  assert.equal(clean.page.footer, false);
  assert.equal(clean.page.font, 'normal');
  assert.deepEqual(P.sanitizeLayout(P.compactLayout(clean)), clean, 'compact form round-trips');
  assert.ok(JSON.stringify(P.compactLayout(clean)).length < 600, 'fits easily in board storage');
}
{ // Description history: differences and versions.
  const D = await import('../public/js/lib/diff.js');
  const ops = D.diffArrays(['a', 'b', 'c'], ['a', 'x', 'c']).map((o) => `${o.op}:${o.value}`);
  assert.deepEqual(ops, ['eq:a', 'del:b', 'add:x', 'eq:c']);
  const before = 'Debtors:\n- August sales missing\n- Sales not received?\nCreditors:\n- Wages';
  const after = 'Debtors:\n- August and September sales missing\n- Sales not received?\nCreditors:\n- Wages\n- Accruals reversal?';
  const lines = D.diffText(before, after);
  assert.deepEqual(lines.map((l) => l.type), ['eq', 'change', 'eq', 'eq', 'eq', 'change']);
  const first = lines[1].parts.filter((p) => p.op !== 'eq').map((p) => `${p.op}:${p.text}`);
  assert.deepEqual(first, ['add:and September '], 'a small edit marks only the new words');
  assert.equal(lines[5].parts.map((p) => p.text).join('').trim(), '- Accruals reversal?');
  assert.deepEqual(D.diffStats(lines), { added: 5, removed: 0 });
  assert.deepEqual(D.diffStats(D.diffText('one two three', 'one three')), { added: 0, removed: 1 });
  assert.equal(D.diffText('same', 'same').every((l) => l.type === 'eq'), true);
  // Versions from Trello actions: newest first; each "after" is the next save's "before".
  const acts = [
    { id: 'old', date: '2026-11-10T09:00:00Z', memberCreator: { fullName: 'Ann' }, data: { old: { desc: '' } } },
    { id: 'new', date: '2026-11-20T09:00:00Z', memberCreator: { fullName: 'Bob' }, data: { old: { desc: 'v1' } } },
    { id: 'other', date: '2026-11-15T09:00:00Z', data: { old: { name: 'x' } } }
  ];
  const v = D.descriptionVersions(acts, 'v2');
  assert.deepEqual(v.map((x) => [x.id, x.who, x.before, x.after]), [['new', 'Bob', 'v1', 'v2'], ['old', 'Ann', '', 'v1']]);
  // A long description with one change stays fast.
  const big = Array.from({ length: 800 }, (_, i) => `line ${i} with some words`).join('\n');
  const t0 = Date.now();
  const bigDiff = D.diffText(big, big.replace('line 400 with', 'line 400 now with'));
  assert.ok(Date.now() - t0 < 500, 'large descriptions diff quickly');
  assert.equal(bigDiff.filter((l) => l.type === 'change').length, 1);
}
const { resolve, builtInDefaults, FEATURE_IDS } = await import('../public/js/lib/features.js');
const d = builtInDefaults();
assert.ok(FEATURE_IDS.every((id) => d[id] === true));
assert.equal(resolve(d, { company: false }).company, false);
assert.equal(resolve(d, { company: false }).priority, true);
assert.equal(resolve({ ...d, crm: false }, null).crm, false);
assert.equal(resolve({ ...d, crm: false }, { crm: true }).crm, true);
assert.equal(resolve(d, { company: 'nope' }).company, true, 'non-boolean overrides are ignored');
console.log('✓ unit checks passed');

if (failed) { console.error(`${failed} file(s) failed to parse`); process.exit(1); }
