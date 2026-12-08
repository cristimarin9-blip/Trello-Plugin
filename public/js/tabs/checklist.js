// Card-back tab: checklist sub-points and ordering.
// Trello checklists are flat, so a sub-point is an item whose name starts with
// one "↳ " per level. This tab renders them indented and numbered (1, 1.1, 1.2…)
// and lets you move, indent/outdent, tick and add items via the REST API.
// Each tick can also take a state (Waiting, Almost complete, Query…) from the ▾ beside it;
// the states are kept by the Keel worker, Trello keeps its own ticked / not ticked.
import { cards as cardsApi, checklists as checklistsApi, isAuthorized } from '../lib/trello-api.js';
import { api as fieldsApi, COLORS, newId } from '../lib/fields.js';
import { TICK_ICONS } from '../lib/field-styles.js';
import { tickBox } from '../lib/field-ui.js';
import { el, clear, setStatus } from '../lib/util.js';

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
 * Editor for the board's tick states: rename, icon, colour, "ticks it in Trello", reorder,
 * add and remove (Done stays: it is Trello's own tick). Saves for the whole board.
 */
function stateEditor(t, defs, custom, ctx, close) {
  const draft = defs.map((d) => ({ ...d }));
  const box = el('div', { class: 'state-editor' });
  const save = async (next) => {
    if (next && next.some((s) => !s.label.trim())) return setStatus('Every state needs a name', 'error');
    try {
      const board = await t.board('id');
      await fieldsApi.saveCheckStateDefs(t, board.id, next && next.map((s) => ({ ...s, label: s.label.trim() })));
      setStatus(next ? 'Tick states saved for this board' : 'Tick states reset to the defaults', 'success');
      await ctx.refresh();
    } catch (err) { setStatus(err.message, 'error'); }
  };
  const draw = (focusLast = false) => {
    clear(box);
    box.append(el('h3', {}, 'Tick states for this board'),
      el('p', { class: 'muted' }, el('small', {}, 'Every card on this board uses these. States marked "ticks it" also tick the item in Trello, so Trello\'s own count treats them as done. Done is Trello\'s tick: rename or restyle it, but it cannot be removed.')));
    const list = el('div', { class: 'opt-list' });
    draft.forEach((s, k) => {
      const done = s.id === 'done';
      let sw = tickBox(s);
      const redraw = () => { const next = tickBox(s); sw.replaceWith(next); sw = next; };
      const label = el('input', { type: 'text', maxlength: '40', value: s.label, placeholder: `State ${k + 1}`, 'aria-label': 'State name', oninput: () => { s.label = label.value; } });
      const icons = TICK_ICONS.includes(s.icon) ? TICK_ICONS : [s.icon || '✓', ...TICK_ICONS];
      const icon = el('select', { class: 'tick-icon-select', 'aria-label': 'Icon', onchange: () => { s.icon = icon.value; redraw(); } }, icons.map((c) => el('option', { value: c, selected: c === (s.icon || '✓') }, c)));
      const color = el('select', { 'aria-label': 'Colour', onchange: () => { s.color = color.value; redraw(); } }, COLORS.map((c) => el('option', { value: c, selected: c === s.color }, c)));
      const complete = el('input', { type: 'checkbox', checked: !!s.complete, disabled: done, onchange: () => { s.complete = complete.checked; } });
      list.append(el('div', { class: 'row nowrap opt-row' }, sw, el('div', { class: 'grow' }, label), icon, color,
        el('label', { class: 'state-complete', title: 'Also tick the item in Trello' }, complete, ' ticks it'),
        el('button', { class: 'icon', 'aria-label': `Move ${s.label || 'state'} up`, disabled: k === 0, onclick: () => { [draft[k - 1], draft[k]] = [draft[k], draft[k - 1]]; draw(); } }, '↑'),
        el('button', { class: 'icon', 'aria-label': `Move ${s.label || 'state'} down`, disabled: k === draft.length - 1, onclick: () => { [draft[k + 1], draft[k]] = [draft[k], draft[k + 1]]; draw(); } }, '↓'),
        el('button', { class: 'icon', 'aria-label': `Remove ${s.label || 'state'}`, disabled: done, title: done ? 'Done is Trello\'s own tick and stays' : 'Remove (items with this state go back to no state)', onclick: () => { draft.splice(k, 1); draw(); } }, '×')));
    });
    list.append(el('button', { class: 'small', disabled: draft.length >= 20, onclick: () => {
      draft.push({ id: newId(), label: '', icon: TICK_ICONS[(draft.length * 3) % TICK_ICONS.length], color: COLORS[draft.length % COLORS.length], complete: false });
      draw(true);
    } }, '+ Add state'));
    box.append(list, el('div', { class: 'row' },
      el('button', { class: 'primary', onclick: () => save(draft) }, 'Save states'),
      el('button', { onclick: close }, 'Cancel'),
      custom ? el('button', { class: 'small', title: 'Go back to Done, Almost complete, In progress, Waiting, Query, Not done, Not needed', onclick: () => save(null) }, 'Reset to defaults') : null));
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
      fieldsApi.checkStates(t, card.id).then((r) => ({ states: r.states || {}, defs: r.defs || null }), (err) => ({ states: {}, error: err.message }))
    ]);
    const states = saved.states;
    const defs = saved.defs && saved.defs.length ? saved.defs : CHECK_STATES;
    const DONE = defs.find((d) => d.id === 'done') || CHECK_STATES[0];
    checklists.sort((a, b) => a.pos - b.pos);
    if (!checklists.length) root.append(el('p', { class: 'muted' }, 'No checklists on this card yet. Add one in Trello, or apply a routine.'));

    const act = async (fn, okMessage) => {
      try { await fn(); if (okMessage) setStatus(okMessage, 'success'); await ctx.refresh(); } catch (err) { setStatus(err.message, 'error'); }
    };

    for (const checklist of checklists) {
      const items = [...(checklist.checkItems || [])].sort((a, b) => a.pos - b.pos).map((i) => ({ ...i, ...depthOf(i.name) }));
      const numbers = numberItems(items);
      const done = items.filter((i) => i.state === 'complete').length;
      // How many items are in each state other than Done, e.g. "⏳ 3  ◕ 1".
      const counts = defs.filter((s) => s.id !== 'done').map((s) => [s, items.filter((it) => itemState(it, states[it.id], defs) === s).length]).filter(([, n]) => n);
      root.append(el('h3', {}, `${checklist.name} `, el('small', {}, `${done}/${items.length}`),
        counts.length ? el('span', { class: 'check-counts' }, counts.map(([s, n]) => el('span', { title: s.label }, tickBox(s), ` ${n}`))) : null));
      const container = el('div', { class: 'check-rows' });
      const rowEls = [];
      // Drag the ⠿ grip (mouse or finger) to move an item, with its sub-points, up or down.
      const startDrag = (e, i) => {
        if (e.button) return;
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
      items.forEach((item, i) => {
        const st = itemState(item, states[item.id], defs);
        const row = el('div', { class: `check-item${item.state === 'complete' ? ' done' : ''}${st && st.complete && st.id !== 'done' ? ' na' : ''}`, style: `padding-left:${item.depth * 18}px` });
        const setState = (state) => act(async () => {
          const change = stateChange(item, states[item.id], state);
          await Promise.all([
            change.trello ? cardsApi.updateCheckItem(t, card.id, item.id, { state: change.trello }) : null,
            change.saved !== undefined ? fieldsApi.patchCheckStates(t, card.id, { [item.id]: change.saved }) : null
          ]);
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
            defs.map((s) => el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(st === s), class: st === s ? 'on' : '', onclick: () => setState(s) }, tickBox(s), el('span', {}, s.label))),
            st ? el('button', { type: 'button', role: 'menuitem', onclick: () => setState(null) }, tickBox(null), el('span', { class: 'muted' }, 'Clear')) : null,
            el('button', { type: 'button', role: 'menuitem', class: 'edit-states', onclick: () => openEditor() }, el('span', { class: 'tick-box empty' }, '✎'), el('span', {}, 'Edit states…')));
            row.after(menu);
            caret.setAttribute('aria-expanded', 'true');
            (menu.querySelector('button.on') || menu.querySelector('button')).focus();
            ctx.fit();
          } }, '▾');
        const tools = el('span', { class: 'tools' },
          el('button', { class: 'icon', title: 'Move up', disabled: i === 0, onclick: () => act(() => cardsApi.updateCheckItem(t, card.id, item.id, { pos: positionBetween(items[i - 2], items[i - 1]) })) }, '▲'),
          el('button', { class: 'icon', title: 'Move down', disabled: i === items.length - 1, onclick: () => act(() => cardsApi.updateCheckItem(t, card.id, item.id, { pos: positionBetween(items[i + 1], items[i + 2]) })) }, '▼'),
          el('button', { class: 'icon', title: 'Outdent', disabled: item.depth === 0, onclick: () => act(() => cardsApi.updateCheckItem(t, card.id, item.id, { name: withDepth(item.text, item.depth - 1) })) }, '⇤'),
          el('button', { class: 'icon', title: 'Indent (make sub-point)', disabled: i === 0 || item.depth >= 3, onclick: () => act(() => cardsApi.updateCheckItem(t, card.id, item.id, { name: withDepth(item.text, item.depth + 1) })) }, '⇥'),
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
        const grip = el('span', { class: 'drag-grip', title: 'Drag to move (sub-points move with it)', 'aria-hidden': 'true', onpointerdown: (e) => startDrag(e, i) }, '⠿');
        rowEls.push(row);
        row.append(...[grip, tick, caret, el('span', { class: 'num' }, numbers[i]), el('span', { class: 'name' }, item.text),
          st && !st.complete ? el('span', { class: `pill ${st.color} check-state` }, st.label) : null, tools].filter(Boolean));
        container.append(row);
      });
      const add = el('input', { type: 'text', placeholder: 'Add item… (start with ↳ for a sub-point)' });
      add.onkeydown = (e) => {
        if (e.key === 'Enter' && add.value.trim()) act(() => checklistsApi.addItem(t, checklist.id, add.value.trim()), 'Item added');
      };
      container.append(el('div', { style: 'margin:4px 0 10px' }, add));
      root.append(container);
    }
    // ▾ → Edit states… (or the button below) opens the board's state editor in place of the lists.
    const editorSlot = el('div');
    const openEditor = () => {
      root.querySelectorAll('.check-menu').forEach((m) => m.remove());
      clear(editorSlot);
      editorSlot.append(stateEditor(t, defs, !!(saved.defs && saved.defs.length), ctx, () => { clear(editorSlot); ctx.fit(); }));
      editorSlot.scrollIntoView({ block: 'nearest' });
    };
    if (!saved.error) root.append(el('div', { class: 'row' }, el('button', { class: 'small', onclick: openEditor }, '✎ Edit tick states')), editorSlot);
    if (saved.error) root.append(el('p', { class: 'muted' }, el('small', {}, `Tick states (waiting, almost complete…) are unavailable right now: ${saved.error}`)));
    root.append(el('p', { class: 'muted' }, el('small', {}, 'Click a box to tick it; click ▾ beside it for other states (change them with ✎ Edit tick states). Drag ⠿ to reorder. Hover an item for move / indent / sub-point tools. Sub-points are stored as "↳ " prefixes so they also read correctly in Trello\'s own checklist view.')));
  }
};
