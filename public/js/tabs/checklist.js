// Card-back tab: checklist sub-points and ordering.
// Trello checklists are flat, so a sub-point is an item whose name starts with
// one "↳ " per level. This tab renders them indented and numbered (1, 1.1, 1.2…)
// and lets you move, indent/outdent, tick and add items via the REST API.
// Each tick can also take a state (Waiting, Almost complete, Query…) from the ▾ beside it;
// the states are kept by the Clerkly worker, Trello keeps its own ticked / not ticked.
import { cards as cardsApi, checklists as checklistsApi, isAuthorized } from '../lib/trello-api.js';
import { api as fieldsApi, COLORS, newId } from '../lib/fields.js';
import { TICK_ICONS } from '../lib/field-styles.js';
import { tickBox, iconSelect } from '../lib/field-ui.js';
import { el, clear, setStatus } from '../lib/util.js';
import { KEYS } from '../config.js';
import { get, set } from '../lib/storage.js';

/**
 * Default tick states, used until the board defines its own (▾ → Edit states). "complete"
 * states tick the item in Trello too; the ids match the worker's CHECK_STATES.
 */
export const CHECK_STATES = [
  { id: 'done', label: 'Done', icon: '✓', color: 'green', complete: true },
  { id: 'almost', label: 'Almost complete', icon: '◕', color: 'lime' },
  { id: 'progress', label: 'In progress', icon: '◑', color: 'yellow' },
  { id: 'waiting', label: 'Waiting', icon: '⏳', color: 'orange' },
  { id: 'query', label: 'Query', icon: '?', color: 'purple' },
  { id: 'no', label: 'Not done', icon: '✗', color: 'red' },
  { id: 'na', label: 'Not needed', icon: '–', color: 'light-gray', complete: true }
];

/**
 * The state shown for a checklist item. Trello's own tick wins when the two disagree
 * (e.g. someone ticked or unticked it in Trello itself): ticked shows Done unless the
 * saved state is another "complete" one; not ticked ignores a saved complete state.
 */
export function itemState(item, saved, defs = CHECK_STATES) {
  const s = defs.find((x) => x.id === saved);
  if (item.state === 'complete') return s && s.complete ? s : defs.find((x) => x.id === 'done') || CHECK_STATES[0];
  return s && !s.complete ? s : null;
}

/** What to send when an item is set to `state` (null = clear): Trello's tick and the saved state. */
export function stateChange(item, saved, state) {
  const complete = !!(state && state.complete);
  const keep = state && state.id !== 'done' ? state.id : null;
  return {
    trello: (item.state === 'complete') !== complete ? (complete ? 'complete' : 'incomplete') : null,
    saved: (saved || null) !== keep ? keep : undefined
  };
}

export const MARK = '↳ ';

export function depthOf(name) {
  let d = 0;
  let rest = name;
  while (rest.startsWith(MARK)) { d += 1; rest = rest.slice(MARK.length); }
  return { depth: d, text: rest };
}

export function withDepth(text, depth) {
  return MARK.repeat(Math.max(0, depth)) + text;
}

/** Hierarchical numbering for a flat list of {depth}. */
export function numberItems(items) {
  const counters = [];
  return items.map((item) => {
    counters.length = item.depth + 1;
    counters[item.depth] = (counters[item.depth] || 0) + 1;
    for (let i = 0; i < item.depth; i += 1) if (!counters[i]) counters[i] = 1;
    return counters.join('.');
  });
}

// --- Sorting and filtering -------------------------------------------------------------

export const SORTS = { manual: 'Checklist order', az: 'Name A–Z', za: 'Name Z–A', state: 'By state', open: 'Open first' };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Items (with depth) in `mode` order. Sub-points stay under their item and are sorted among
 * their siblings; ties keep the checklist order. stateOf(item) gives the item's tick state.
 * By state: open states in the board's order, then items with no state, then done ones.
 */
export function sortItems(items, mode, stateOf = () => null, defs = CHECK_STATES) {
  if (!SORTS[mode] || mode === 'manual') return items;
  const open = defs.filter((s) => !s.complete);
  const closed = defs.filter((s) => s.complete);
  const rank = (it) => {
    const s = stateOf(it);
    if (!s) return it.state === 'complete' ? open.length + 1 : open.length;
    return s.complete ? open.length + 1 + closed.indexOf(s) : open.indexOf(s);
  };
  const cmp = {
    az: (a, b) => collator.compare(a.text, b.text),
    za: (a, b) => collator.compare(b.text, a.text),
    state: (a, b) => rank(a) - rank(b),
    open: (a, b) => (a.state === 'complete') - (b.state === 'complete')
  }[mode];
  const roots = [];
  const stack = [];
  items.forEach((it, idx) => {
    const node = { it, idx, kids: [] };
    while (stack.length && stack[stack.length - 1].it.depth >= it.depth) stack.pop();
    (stack.length ? stack[stack.length - 1].kids : roots).push(node);
    stack.push(node);
  });
  const walk = (nodes) => [...nodes].sort((a, b) => cmp(a.it, b.it) || a.idx - b.idx).flatMap((n) => [n.it, ...walk(n.kids)]);
  return walk(roots);
}

/**
 * Which items to show for a search text and a "show" choice (all, open, done, none = no
 * state, or state:<id>). A sub-point that matches brings its parents along for context.
 * Returns { visible: Set<id>, matched: Set<id> }.
 */
export function filterItems(items, { q = '', show = 'all' } = {}, stateOf = () => null) {
  const needle = q.trim().toLowerCase();
  const fits = (it) => {
    if (needle && !it.text.toLowerCase().includes(needle)) return false;
    if (show === 'open') return it.state !== 'complete';
    if (show === 'done') return it.state === 'complete';
    if (show === 'none') return !stateOf(it) && it.state !== 'complete';
    if (show.startsWith('state:')) { const s = stateOf(it); return !!s && s.id === show.slice(6); }
    return true;
  };
  const matched = new Set(items.filter(fits).map((it) => it.id));
  const visible = new Set(matched);
  items.forEach((it, i) => {
    if (!matched.has(it.id)) return;
    let depth = it.depth;
    for (let j = i - 1; j >= 0 && depth > 0; j -= 1) if (items[j].depth < depth) { visible.add(items[j].id); depth = items[j].depth; }
  });
  return { visible, matched };
}

/** Trello positions that put `items` in the order of `sorted`; [] when already in that order. */
export function orderPositions(items, sorted) {
  if (items.every((it, k) => sorted[k] === it)) return [];
  return sorted.map((it, k) => ({ id: it.id, pos: (k + 1) * 1024 })).filter((c, k) => sorted[k].pos !== c.pos);
}

// Per person (this browser): the sort and "show" choice, the same on every card.
const VIEW_KEY = 'keel:checklist-view';
const view = (() => {
  try { const v = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}'); return { open: false, q: '', show: typeof v.show === 'string' ? v.show : 'all', sort: SORTS[v.sort] ? v.sort : 'manual' }; } catch { return { open: false, q: '', show: 'all', sort: 'manual' }; }
})();
// The search text is per card and per browser tab (sessionStorage), so Print can use it too.
const qKey = (cardId) => `keel:checklist-q:${cardId}`;
const saveQuery = (cardId) => { try { if (view.q.trim()) sessionStorage.setItem(qKey(cardId), view.q); else sessionStorage.removeItem(qKey(cardId)); } catch { /* blocked */ } };
/** The Checklist tab's current filter and sort for a card: { q, show, sort }. */
export function savedView(cardId) {
  let q = view.q;
  try { q = sessionStorage.getItem(qKey(cardId)) || ''; } catch { /* blocked */ }
  return { q, show: view.show, sort: view.sort };
}
const saveView = () => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ show: view.show, sort: view.sort })); } catch { /* private mode */ } };
// Checklists sorted automatically in this window, so a failed save is not retried in a loop.
const autoSorted = new Map();

/** Index just after an item's sub-points: an item and its sub-points move together. */
export function blockEnd(items, i) {
  let j = i + 1;
  while (j < items.length && items[j].depth > items[i].depth) j += 1;
  return j;
}

/**
 * New Trello positions when items[from .. from+count) are dropped before rest[to], where
 * rest is the list without them (to = rest.length: at the end). [] when nothing moves.
 */
export function dropPositions(items, from, count, to) {
  if (to === from) return [];
  const rest = [...items.slice(0, from), ...items.slice(from + count)];
  const before = rest[to - 1];
  const after = rest[to];
  const lo = before ? before.pos : 0;
  const hi = after ? after.pos : lo + 65536 * (count + 1);
  const step = (hi - lo) / (count + 1);
  return items.slice(from, from + count).map((it, k) => ({ id: it.id, pos: lo + step * (k + 1) }));
}

function positionBetween(before, after) {
  if (!before && !after) return 'bottom';
  if (!before) return 'top';
  if (!after) return 'bottom';
  return (before.pos + after.pos) / 2;
}

/**
 * The states a card offers: the board's (or the defaults), then the card's own extra ones
 * (marked card: true). A card state whose id the board has since taken is left out.
 */
export function mergeStateDefs(boardDefs, cardDefs) {
  const board = boardDefs && boardDefs.length ? boardDefs : CHECK_STATES;
  const ids = new Set(board.map((d) => d.id));
  return [...board, ...(cardDefs || []).filter((d) => !ids.has(d.id)).map((d) => ({ ...d, card: true }))];
}

/**
 * Editor for the tick states, for the whole board or for this card only: rename, icon, colour,
 * "ticks it in Trello", reorder, add and remove. On the board, Done stays (it is Trello's own
 * tick); a card adds its own states after the board's.
 */
function stateEditor(t, { boardDefs, cardDefs, custom, cardId, scope: startScope }, ctx, close) {
  const drafts = { board: boardDefs.map((d) => ({ ...d })), card: cardDefs.map((d) => ({ ...d })) };
  let scope = startScope || 'board';
  const box = el('div', { class: 'state-editor' });
  const save = async (next) => {
    if (next && next.some((s) => !s.label.trim())) return setStatus('Every state needs a name', 'error');
    const clean = next && next.map(({ card, ...s }) => ({ ...s, label: s.label.trim() }));
    try {
      if (scope === 'card') {
        await fieldsApi.saveCardCheckStateDefs(t, cardId, clean && clean.length ? clean : null);
        setStatus(clean && clean.length ? 'Tick states saved for this card' : 'This card\'s own tick states removed', 'success');
      } else {
        const board = await t.board('id');
        await fieldsApi.saveCheckStateDefs(t, board.id, clean);
        setStatus(clean ? 'Tick states saved for this board' : 'Tick states reset to the defaults', 'success');
      }
      await ctx.refresh();
    } catch (err) { setStatus(err.message, 'error'); }
  };
  const draw = (focusLast = false) => {
    clear(box);
    const draft = drafts[scope];
    const onCard = scope === 'card';
    const tabs = el('div', { class: 'segmented state-scope', role: 'tablist' },
      [['board', 'Whole board'], ['card', `This card only${drafts.card.length ? ` (${drafts.card.length})` : ''}`]].map(([v, l]) =>
        el('button', { type: 'button', role: 'tab', 'aria-selected': String(scope === v), class: scope === v ? 'on' : '', onclick: () => { scope = v; draw(); } }, l)));
    box.append(el('div', { class: 'row between' }, el('h3', {}, onCard ? 'Tick states for this card only' : 'Tick states for this board'), tabs),
      el('p', { class: 'muted hint' }, el('small', {}, onCard
        ? `Extra states only this card has, listed after the board's ${boardDefs.length} in the ▾ menu. Use them for something particular to this client or job. States marked "ticks it" also tick the item in Trello.`
        : 'Every card on this board uses these. States marked "ticks it" also tick the item in Trello, so Trello\'s own count treats them as done. Done is Trello\'s tick: rename or restyle it, but it cannot be removed. For a state only one card needs, use "This card only".')));
    const list = el('div', { class: 'opt-list' });
    if (onCard && !draft.length) list.append(el('p', { class: 'muted check-none' }, 'No states of its own yet: this card uses the board\'s.'));
    draft.forEach((s, k) => {
      const done = s.id === 'done';
      let sw = tickBox(s);
      const redraw = () => { const next = tickBox(s); sw.replaceWith(next); sw = next; };
      const label = el('input', { type: 'text', maxlength: '40', value: s.label, placeholder: `State ${k + 1}`, 'aria-label': 'State name', oninput: () => { s.label = label.value; } });
      const icon = iconSelect(s.icon, (v) => { s.icon = v; redraw(); });
      const color = el('select', { 'aria-label': 'Colour', onchange: () => { s.color = color.value; redraw(); } }, COLORS.map((c) => el('option', { value: c, selected: c === s.color }, c)));
      const complete = el('input', { type: 'checkbox', checked: !!s.complete, disabled: done, onchange: () => { s.complete = complete.checked; } });
      list.append(el('div', { class: 'row nowrap opt-row' }, sw, el('div', { class: 'grow' }, label), icon, color,
        el('label', { class: 'state-complete', title: 'Also tick the item in Trello' }, complete, ' ticks it'),
        el('button', { class: 'icon', 'aria-label': `Move ${s.label || 'state'} up`, disabled: k === 0, onclick: () => { [draft[k - 1], draft[k]] = [draft[k], draft[k - 1]]; draw(); } }, '↑'),
        el('button', { class: 'icon', 'aria-label': `Move ${s.label || 'state'} down`, disabled: k === draft.length - 1, onclick: () => { [draft[k + 1], draft[k]] = [draft[k], draft[k + 1]]; draw(); } }, '↓'),
        el('button', { class: 'icon', 'aria-label': `Remove ${s.label || 'state'}`, disabled: done, title: done ? 'Done is Trello\'s own tick and stays' : 'Remove (items with this state go back to no state)', onclick: () => { draft.splice(k, 1); draw(); } }, '×')));
    });
    list.append(el('button', { class: 'small', disabled: draft.length >= 20, onclick: () => {
      const n = draft.length + (onCard ? 4 : 0);
      draft.push({ id: newId(), label: '', icon: TICK_ICONS[(n * 3) % TICK_ICONS.length], color: COLORS[n % COLORS.length], complete: false });
      draw(true);
    } }, onCard ? '+ Add a state for this card' : '+ Add state'));
    box.append(list, el('div', { class: 'row' },
      el('button', { class: 'primary', onclick: () => save(draft) }, onCard ? 'Save card states' : 'Save board states'),
      el('button', { onclick: close }, 'Cancel'),
      !onCard && custom ? el('button', { class: 'small', title: 'Go back to Done, Almost complete, In progress, Waiting, Query, Not done, Not needed', onclick: () => save(null) }, 'Reset to defaults') : null,
      onCard && cardDefs.length ? el('button', { class: 'small', title: 'Remove this card\'s own states (items using them go back to no state)', onclick: () => save([]) }, 'Remove all card states') : null));
    if (focusLast) { const inputs = box.querySelectorAll('.opt-row input[type=text]'); inputs[inputs.length - 1].focus(); }
    ctx.fit();
  };
  draw();
  return box;
}

async function authNotice(t, root) {
  if (await isAuthorized(t)) return true;
  root.append(el('p', { class: 'notice' }, 'Authorise the Power-Up (Power-Up menu → settings → Authorise) to manage checklists.'));
  return false;
}

export default {
  id: 'checklist',
  label: 'Checklist',
  async render(t, root, ctx) {
    if (!(await authNotice(t, root))) return;
    const card = await t.card('id');
    const [checklists, saved] = await Promise.all([
      cardsApi.checklists(t, card.id),
      fieldsApi.checkStates(t, card.id).then((r) => ({ states: r.states || {}, defs: r.defs || null, cardDefs: r.cardDefs || [] }), (err) => ({ states: {}, cardDefs: [], error: err.message }))
    ]);
    const states = saved.states;
    const boardDefs = saved.defs && saved.defs.length ? saved.defs : CHECK_STATES;
    const defs = mergeStateDefs(boardDefs, saved.cardDefs);
    const DONE = defs.find((d) => d.id === 'done') || CHECK_STATES[0];
    checklists.sort((a, b) => a.pos - b.pos);
    if (!checklists.length) root.append(el('p', { class: 'muted' }, 'No checklists on this card yet. Add one in Trello, or apply a routine.'));
    const keep = (await get(t, 'card', KEYS.checkSort)) || {};
    if (!view.q) view.q = savedView(card.id).q;
    const stateOf = (it) => itemState(it, states[it.id], defs);

    // Saves, then reloads the tab once nothing else is saving (so a quick second tick is not
    // undone by the first one's reload). A failed save reloads too, putting the screen right.
    let pending = 0;
    const act = async (fn, okMessage) => {
      pending += 1;
      let ok = true;
      try { await fn(); if (okMessage) setStatus(okMessage, 'success'); } catch (err) { ok = false; setStatus(err.message, 'error'); }
      pending -= 1;
      if (!pending || !ok) await ctx.refresh();
    };
    // Shows a change at once, before Trello has saved it: { id, pos?, state?, name? } per item.
    const showNow = (changes, tickStates = {}) => {
      for (const c of changes) {
        for (const cl of checklists) {
          const it = (cl.checkItems || []).find((x) => x.id === c.id);
          if (it) { const { id, ...rest } = c; Object.assign(it, rest); }
        }
      }
      for (const [id, s] of Object.entries(tickStates)) { if (s === null) delete states[id]; else states[id] = s; }
      drawLists();
    };

    // Saves an order into Trello (one PUT per item that moves).
    const saveOrder = async (changes) => {
      showNow(changes);
      for (let k = 0; k < changes.length; k += 6) {
        await Promise.all(changes.slice(k, k + 6).map((c) => cardsApi.updateCheckItem(t, card.id, c.id, { pos: c.pos })));
      }
    };
    const setKeep = async (checklistId, mode) => {
      const next = { ...((await get(t, 'card', KEYS.checkSort)) || {}) };
      if (mode) next[checklistId] = mode; else delete next[checklistId];
      // Only checklists still on the card, so the stored map stays small.
      for (const id of Object.keys(next)) if (!checklists.some((c) => c.id === id)) delete next[id];
      await set(t, 'card', KEYS.checkSort, next);
    };

    // Toolbar: search, show, sort. Changing them redraws the lists without reloading.
    const listsBox = el('div');
    let repaintToggle = () => {};
    if (checklists.length) {
      const search = el('input', { type: 'search', class: 'check-search', placeholder: 'Filter items…', 'aria-label': 'Filter checklist items', value: view.q,
        oninput: () => { view.q = search.value; saveQuery(card.id); drawLists(); } });
      const show = el('select', { 'aria-label': 'Show', onchange: () => { view.show = show.value; saveView(); drawLists(); } },
        [['all', 'All items'], ['open', 'Open items'], ['done', 'Done items'], ['none', 'Open, no state']].map(([v, l]) => el('option', { value: v, selected: view.show === v }, l)),
        el('optgroup', { label: 'With state' }, defs.map((s) => el('option', { value: `state:${s.id}`, selected: view.show === `state:${s.id}` }, `${s.icon} ${s.label}`))));
      const sort = el('select', { 'aria-label': 'Sort', onchange: () => { view.sort = sort.value; saveView(); drawLists(); } },
        Object.entries(SORTS).map(([v, l]) => el('option', { value: v, selected: view.sort === v }, `Sort: ${l}`)));
      const reset = el('button', { class: 'small', title: 'Show every item in checklist order', onclick: () => { view.q = ''; view.show = 'all'; view.sort = 'manual'; search.value = ''; show.value = 'all'; sort.value = 'manual'; saveView(); saveQuery(card.id); drawLists(); } }, 'Clear');
      const bar = el('div', { class: 'row check-toolbar' }, el('div', { class: 'grow' }, search), show, sort, reset);
      // Collapsed by default; the button says how many are on (e.g. a sort remembered from before).
      const active = () => [view.q.trim(), view.show !== 'all', view.sort !== 'manual'].filter(Boolean).length;
      const toggle = el('button', { type: 'button', class: 'small check-filter-toggle', 'aria-controls': 'check-toolbar' });
      bar.id = 'check-toolbar';
      const paint = () => {
        const n = active();
        bar.hidden = !view.open;
        toggle.classList.toggle('on', n > 0);
        toggle.setAttribute('aria-expanded', String(view.open));
        toggle.textContent = `${view.open ? '▾' : '▸'} Filter & sort${n ? ` (${n} on)` : ''}`;
        toggle.title = view.open ? 'Hide the filter and sort bar (they stay on)' : 'Show the filter and sort bar';
      };
      toggle.onclick = () => { view.open = !view.open; paint(); if (view.open) search.focus(); ctx.fit(); };
      repaintToggle = paint;
      paint();
      root.append(el('div', { class: 'row check-filter-head' }, toggle), bar);
    }
    root.append(listsBox);

    const drawLists = () => {
    repaintToggle();
    clear(listsBox);
    const filtering = !!(view.q.trim() || view.show !== 'all');
    for (const checklist of checklists) {
      const items = [...(checklist.checkItems || [])].sort((a, b) => a.pos - b.pos).map((i) => ({ ...i, ...depthOf(i.name) }));
      const numbers = numberItems(items);
      const done = items.filter((i) => i.state === 'complete').length;
      const auto = SORTS[keep[checklist.id]] && keep[checklist.id] !== 'manual' ? keep[checklist.id] : null;
      // Kept sorted: put Trello's order right (once per order, so a failed save does not loop).
      if (auto) {
        const want = orderPositions(items, sortItems(items, auto, stateOf, defs));
        const sig = want.map((c) => c.id).join(',');
        if (want.length && autoSorted.get(checklist.id) !== sig) {
          autoSorted.set(checklist.id, sig);
          // After this draw finishes: saving redraws the lists in the new order.
          setTimeout(() => act(() => saveOrder(want), `${checklist.name}: sorted (${SORTS[auto]})`), 0);
        }
      }
      const mode = view.sort !== 'manual' ? view.sort : 'manual';
      const shownOrder = sortItems(items, mode, stateOf, defs);
      const { visible, matched } = filterItems(items, view, stateOf);
      const canDrag = mode === 'manual' && !filtering && !auto;
      // How many items are in each state other than Done, e.g. "⏳ 3  ◕ 1".
      const counts = defs.filter((s) => s.id !== 'done').map((s) => [s, items.filter((it) => stateOf(it) === s).length]).filter(([, n]) => n);
      listsBox.append(el('h3', {}, `${checklist.name} `, el('small', {}, `${done}/${items.length}`),
        counts.length ? el('span', { class: 'check-counts' }, counts.map(([s, n]) => el('span', { title: s.label }, tickBox(s), ` ${n}`))) : null,
        filtering ? el('small', { class: 'check-showing' }, `showing ${matched.size} of ${items.length}`) : null));
      // Sorting: save the shown order, or keep the checklist sorted automatically.
      const sortBar = [];
      if (auto) {
        sortBar.push(el('span', { class: 'pill blue' }, `↻ Kept sorted: ${SORTS[auto]}`),
          el('button', { class: 'small', onclick: () => act(() => setKeep(checklist.id, null), 'Automatic sorting turned off') }, 'Stop'));
      } else if (mode !== 'manual') {
        const changes = orderPositions(items, shownOrder);
        if (changes.length) sortBar.push(el('button', { class: 'small', title: 'Change the order in Trello to the one shown', onclick: () => act(() => saveOrder(changes), 'Order saved') }, `Save this order`));
        sortBar.push(el('button', { class: 'small', title: 'Sort now and again whenever items are added or change', onclick: () => act(async () => { await setKeep(checklist.id, mode); if (changes.length) await saveOrder(changes); }, `Kept sorted: ${SORTS[mode]}`) }, `Keep sorted: ${SORTS[mode]}`));
      }
      if (sortBar.length) listsBox.append(el('div', { class: 'row check-sortbar' }, ...sortBar));
      const container = el('div', { class: 'check-rows' });
      const rowEls = [];
      // Drag the ⠿ grip (mouse or finger) to move an item, with its sub-points, up or down.
      const startDrag = (e, i) => {
        if (e.button || !canDrag) return;
        e.preventDefault();
        root.querySelectorAll('.check-menu').forEach((m) => m.remove());
        const grip = e.currentTarget;
        const end = blockEnd(items, i);
        const moving = rowEls.slice(i, end);
        const others = rowEls.filter((_, k) => k < i || k >= end);
        const line = el('div', { class: 'drop-line', 'aria-hidden': 'true' });
        container.append(line);
        moving.forEach((r) => r.classList.add('dragging'));
        const startY = e.clientY;
        let to = i;
        const place = () => {
          const ref = others[to] || others[others.length - 1];
          if (!ref) return;
          line.style.top = `${to < others.length ? ref.offsetTop - 2 : ref.offsetTop + ref.offsetHeight - 1}px`;
          line.style.marginLeft = `${items[i].depth * 18}px`;
        };
        place();
        const move = (ev) => {
          moving.forEach((r) => { r.style.transform = `translateY(${ev.clientY - startY}px)`; });
          to = others.findIndex((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
          if (to === -1) to = others.length;
          place();
        };
        const finish = (save) => {
          grip.removeEventListener('pointermove', move);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onCancel);
          line.remove();
          moving.forEach((r) => { r.classList.remove('dragging'); r.style.transform = ''; });
          const changes = save ? dropPositions(items, i, end - i, to) : [];
          if (changes.length) {
            showNow(changes);
            act(() => Promise.all(changes.map((c) => cardsApi.updateCheckItem(t, card.id, c.id, { pos: c.pos }))),
              changes.length > 1 ? `Moved, with ${changes.length - 1} sub-point${changes.length > 2 ? 's' : ''}` : 'Moved');
          }
        };
        const onUp = () => finish(true);
        const onCancel = () => finish(false);
        try { grip.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onCancel);
      };
      shownOrder.forEach((item) => {
        if (!visible.has(item.id)) return;
        const i = items.indexOf(item);
        const st = stateOf(item);
        const row = el('div', { class: `check-item${item.state === 'complete' ? ' done' : ''}${st && st.complete && st.id !== 'done' ? ' na' : ''}${matched.has(item.id) ? '' : ' context'}`, style: `padding-left:${item.depth * 18}px` });
        const setState = (state) => act(async () => {
          const change = stateChange(item, states[item.id], state);
          showNow(change.trello ? [{ id: item.id, state: change.trello }] : [], change.saved !== undefined ? { [item.id]: change.saved } : {});
          await Promise.all([
            change.trello ? cardsApi.updateCheckItem(t, card.id, item.id, { state: change.trello }) : null,
            change.saved !== undefined ? fieldsApi.patchCheckStates(t, card.id, { [item.id]: change.saved }) : null
          ]);
          // Into the card's History, with the state names as they are now.
          if ((st || null) !== (state || null)) {
            fieldsApi.logEvent(t, card.id, { kind: 'check', data: { item: item.id, name: item.text, from: st ? st.label : null, to: state ? state.label : null, fromIcon: st ? st.icon : null, toIcon: state ? state.icon : null } })
              .catch((err) => console.warn('Checklist change not added to the history', err.message));
          }
        });
        // One click ticks or unticks, as before; the ▾ beside it picks any state.
        const tick = el('button', { type: 'button', class: 'check-tick', 'aria-label': `${item.text}: ${st ? st.label : 'not done'}`,
          title: item.state === 'complete' ? 'Click to untick' : 'Click to tick', onclick: () => setState(item.state === 'complete' ? null : DONE) }, tickBox(st));
        let menu = null;
        const caret = saved.error ? null : el('button', { type: 'button', class: 'check-caret', 'aria-haspopup': 'true', 'aria-expanded': 'false',
          'aria-label': `State of ${item.text}`, title: 'Choose a state: waiting, almost complete, query…',
          onclick: () => {
            const opening = !menu;
            container.querySelectorAll('.check-menu').forEach((m) => m.remove());
            container.querySelectorAll('.check-caret[aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
            menu = null;
            if (!opening) return ctx.fit();
            menu = el('div', { class: 'tick-menu check-menu', role: 'menu', style: `margin-left:${item.depth * 18 + 2}px`,
              onkeydown: (e) => { if (e.key === 'Escape') { menu.remove(); menu = null; caret.setAttribute('aria-expanded', 'false'); caret.focus(); ctx.fit(); } } },
            defs.flatMap((s, k) => [s.card && !(defs[k - 1] || {}).card ? el('div', { class: 'menu-sep', role: 'presentation' }, 'This card only') : null, el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(st === s), class: st === s ? 'on' : '', onclick: () => setState(s) }, tickBox(s), el('span', {}, s.label))]).filter(Boolean),
            st ? el('button', { type: 'button', role: 'menuitem', onclick: () => setState(null) }, tickBox(null), el('span', { class: 'muted' }, 'Clear')) : null,
            el('button', { type: 'button', role: 'menuitem', class: 'edit-states', onclick: () => openEditor() }, el('span', { class: 'tick-box empty' }, '✎'), el('span', {}, 'Edit states…')));
            row.after(menu);
            caret.setAttribute('aria-expanded', 'true');
            (menu.querySelector('button.on') || menu.querySelector('button')).focus();
            ctx.fit();
          } }, '▾');
        const update = (fields) => act(() => { showNow([{ id: item.id, ...fields }]); return cardsApi.updateCheckItem(t, card.id, item.id, fields); });
        const tools = el('span', { class: 'tools' },
          el('button', { class: 'icon', title: canDrag ? 'Move up' : 'Clear the filter and sort (and stop automatic sorting) to move items', disabled: !canDrag || i === 0, onclick: () => update({ pos: positionBetween(items[i - 2], items[i - 1]) }) }, '▲'),
          el('button', { class: 'icon', title: canDrag ? 'Move down' : 'Clear the filter and sort (and stop automatic sorting) to move items', disabled: !canDrag || i === items.length - 1, onclick: () => update({ pos: positionBetween(items[i + 1], items[i + 2]) }) }, '▼'),
          el('button', { class: 'icon', title: 'Outdent', disabled: item.depth === 0, onclick: () => update({ name: withDepth(item.text, item.depth - 1) }) }, '⇤'),
          el('button', { class: 'icon', title: 'Indent (make sub-point)', disabled: i === 0 || item.depth >= 3, onclick: () => update({ name: withDepth(item.text, item.depth + 1) }) }, '⇥'),
          el('button', { class: 'icon', title: 'Add sub-point below', onclick: () => {
            const text = window.prompt(`Sub-point under "${item.text}":`);
            if (!text) return;
            // Insert after this item's subtree.
            let j = i + 1;
            while (j < items.length && items[j].depth > item.depth) j += 1;
            act(() => checklistsApi.addItem(t, checklist.id, withDepth(text.trim(), item.depth + 1), positionBetween(items[j - 1], items[j])), 'Sub-point added');
          } }, '+'),
          el('button', { class: 'icon', title: 'Delete', onclick: () => { if (window.confirm(`Delete "${item.text}"?`)) act(() => checklistsApi.deleteItem(t, checklist.id, item.id)); } }, '✕')
        );
        const grip = canDrag ? el('span', { class: 'drag-grip', title: 'Drag to move (sub-points move with it)', 'aria-hidden': 'true', onpointerdown: (e) => startDrag(e, i) }, '⠿')
          : el('span', { class: 'drag-grip off', title: auto ? 'Kept sorted automatically: press Stop to move items by hand' : 'Clear the filter and sort to drag items', 'aria-hidden': 'true' }, '⠿');
        rowEls.push(row);
        row.append(...[grip, tick, caret, el('span', { class: 'num' }, numbers[i]), el('span', { class: 'name' }, item.text),
          st && !st.complete ? el('span', { class: `pill ${st.color} check-state` }, st.label) : null, tools].filter(Boolean));
        container.append(row);
      });
      if (!visible.size && items.length) container.append(el('p', { class: 'muted check-none' }, 'No items match the filter.'));
      const add = el('input', { type: 'text', placeholder: auto ? `Add item… (sorted into place: ${SORTS[auto]})` : 'Add item… (start with ↳ for a sub-point)' });
      add.onkeydown = (e) => {
        if (e.key === 'Enter' && add.value.trim()) act(() => checklistsApi.addItem(t, checklist.id, add.value.trim()), 'Item added');
      };
      container.append(el('div', { style: 'margin:4px 0 10px' }, add));
      listsBox.append(container);
    }
    ctx.fit();
    };
    drawLists();
    // ▾ → Edit states… (or the button below) opens the board's state editor in place of the lists.
    const editorSlot = el('div');
    const openEditor = (scope) => {
      root.querySelectorAll('.check-menu').forEach((m) => m.remove());
      clear(editorSlot);
      editorSlot.append(stateEditor(t, { boardDefs, cardDefs: saved.cardDefs, custom: !!(saved.defs && saved.defs.length), cardId: card.id, scope }, ctx, () => { clear(editorSlot); ctx.fit(); }));
      editorSlot.scrollIntoView({ block: 'nearest' });
    };
    if (!saved.error) root.append(el('div', { class: 'row' }, el('button', { class: 'small', onclick: () => openEditor('board') }, '✎ Edit tick states'), el('button', { class: 'small', title: 'States only this card has, on top of the board\'s', onclick: () => openEditor('card') }, saved.cardDefs.length ? `✎ This card's states (${saved.cardDefs.length})` : '+ States for this card only')), editorSlot);
    if (saved.error) root.append(el('p', { class: 'muted' }, el('small', {}, `Tick states (waiting, almost complete…) are unavailable right now: ${saved.error}`)));
    root.append(el('p', { class: 'muted hint' }, el('small', {}, 'Click a box to tick it; click ▾ beside it for other states (change them for the whole board with ✎ Edit tick states, or add states only this card needs). Drag ⠿ to reorder. Filter and sort with the bar at the top; "Keep sorted" re-sorts the checklist whenever items are added or change. Hover an item for move / indent / sub-point tools. Sub-points are stored as "↳ " prefixes so they also read correctly in Trello\'s own checklist view.')));
  }
};
