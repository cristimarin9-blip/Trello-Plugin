// Card-back tab: card history. Trello's own actions (via REST) together with Clerkly
// changes Trello does not record, such as client stage moves and checklist states (Clerkly's database).
import { api as trello, cards as cardsApi, isAuthorized } from '../lib/trello-api.js';
import { diffText, diffStats, descriptionVersions } from '../lib/diff.js';
import { renderNotes } from '../lib/fields.js';
import { api as fieldsApi } from '../lib/fields.js';
import { TRACKS } from '../features/crm.js';
import { el, clear, formatDate, formatDateTime, truncate, setStatus } from '../lib/util.js';

/** Plain-English line for a Clerkly history entry. */
export function describeClerklyEvent(e) {
  const who = e.member || 'Someone';
  const d = e.data || {};
  if (e.kind === 'check') {
    const state = (label, icon) => (label ? `${icon ? `${icon} ` : ''}${label}` : 'no state');
    const name = `“${truncate(d.name || 'an item', 60)}”`;
    if (!d.to) return `${who} cleared ${name} (was ${state(d.from, d.fromIcon)})`;
    return `${who} set ${name} to ${state(d.to, d.toIcon)}${d.from ? ` (was ${state(d.from, d.fromIcon)})` : ''}`;
  }
  const track = TRACKS[d.track] ? TRACKS[d.track].label : 'a track';
  switch (e.kind) {
    case 'stage': return `${who} moved ${track} from ${d.from || '—'} to ${d.to || '—'}`;
    case 'track': return `${who} ${d.on ? 'started' : 'stopped'} tracking ${track}`;
    case 'deadline': return d.to ? `${who} set the ${track} deadline to ${formatDate(d.to)}` : `${who} set the ${track} deadline back to automatic${d.auto ? ` (${formatDate(d.auto)})` : ''}`;
    case 'changed': return d.to ? `${who} set the ${track} stage date to ${formatDate(d.to)}` : `${who} cleared the ${track} stage date`;
    default: return `${who}: ${e.kind}`;
  }
}

let show = 'all'; // 'all' | 'stages' | 'checks' | 'desc'

// Trello records its own tick too; within this long of a Clerkly entry for the item, only Clerkly's is shown.
const SAME_CHANGE_MS = 2 * 60 * 1000;
const open = new Set(); // description saves expanded

/** Word-level diff of two descriptions, unchanged lines folded down to 2 lines of context. */
export function renderDiff(before, after) {
  const lines = diffText(before, after);
  const keep = new Set();
  lines.forEach((l, i) => { if (l.type === 'change') for (let k = i - 2; k <= i + 2; k += 1) keep.add(k); });
  const box = el('div', { class: 'diff' });
  let skipped = 0;
  const flushSkip = () => { if (skipped) { box.append(el('div', { class: 'diff-skip' }, `… ${skipped} unchanged line${skipped === 1 ? '' : 's'} …`)); skipped = 0; } };
  lines.forEach((l, i) => {
    if (l.type === 'eq' && !keep.has(i)) { skipped += 1; return; }
    flushSkip();
    if (l.type === 'eq') { box.append(el('div', { class: 'diff-line' }, l.text || ' ')); return; }
    box.append(el('div', { class: 'diff-line changed' }, l.parts.map((p) => (p.op === 'add' ? el('ins', {}, p.text) : p.op === 'del' ? el('del', {}, p.text) : p.text))));
  });
  flushSkip();
  if (!lines.some((l) => l.type === 'change')) box.append(el('div', { class: 'diff-skip' }, 'Only spacing changed.'));
  return box;
}

export function describeAction(a, listName = () => '') {
  const d = a.data || {};
  const who = (a.memberCreator && a.memberCreator.fullName) || 'Someone';
  switch (a.type) {
    case 'createCard': return `${who} created the card in ${d.list ? d.list.name : 'a list'}`;
    case 'copyCard': return `${who} copied the card`;
    case 'commentCard': return `${who} commented: “${truncate(d.text, 80)}”`;
    case 'updateCard': {
      const old = d.old || {};
      if ('idList' in old) return `${who} moved it from ${d.listBefore ? d.listBefore.name : listName(old.idList)} to ${d.listAfter ? d.listAfter.name : ''}`;
      if ('closed' in old) return `${who} ${d.card && d.card.closed ? 'archived' : 'restored'} the card`;
      if ('due' in old) return `${who} ${d.card && d.card.due ? `set the due date to ${formatDateTime(d.card.due)}` : 'removed the due date'}`;
      if ('dueComplete' in old) return `${who} marked it ${d.card && d.card.dueComplete ? 'complete' : 'incomplete'}`;
      if ('name' in old) return `${who} renamed it from “${truncate(old.name, 40)}”`;
      if ('desc' in old) return `${who} edited the description`;
      if ('pos' in old) return `${who} reordered it`;
      return `${who} updated the card`;
    }
    case 'addMemberToCard': return `${who} added ${d.member ? d.member.name : 'a member'}`;
    case 'removeMemberFromCard': return `${who} removed ${d.member ? d.member.name : 'a member'}`;
    case 'addLabelToCard': return `${who} added label ${d.label ? (d.label.name || d.label.color) : ''}`;
    case 'removeLabelFromCard': return `${who} removed label ${d.label ? (d.label.name || d.label.color) : ''}`;
    case 'addChecklistToCard': return `${who} added checklist “${d.checklist ? d.checklist.name : ''}”`;
    case 'removeChecklistFromCard': return `${who} removed checklist “${d.checklist ? d.checklist.name : ''}”`;
    case 'updateCheckItemStateOnCard': return `${who} ${d.checkItem && d.checkItem.state === 'complete' ? 'completed' : 'unticked'} “${truncate(d.checkItem ? d.checkItem.name : '', 50)}”`;
    case 'addAttachmentToCard': return `${who} attached ${d.attachment ? d.attachment.name : 'a file'}`;
    case 'deleteAttachmentFromCard': return `${who} removed an attachment`;
    case 'updateCustomFieldItem': return `${who} updated custom field ${d.customField ? d.customField.name : ''}`;
    default: return `${who}: ${a.type}`;
  }
}

export default {
  id: 'history',
  label: 'History',
  async render(t, root, ctx) {
    if (!(await isAuthorized(t))) {
      root.append(el('p', { class: 'notice' }, 'Authorise the Power-Up (Power-Up menu → settings → Authorise) to load the card history.'));
      return;
    }
    const [card, lists] = await Promise.all([t.card('id', 'desc'), t.lists('id', 'name')]);
    const listName = (id) => (lists.find((l) => l.id === id) || {}).name || 'another list';
    const [actions, descActions, keel] = await Promise.all([
      cardsApi.actions(t, card.id, 60),
      // Description saves are fetched on their own so older ones are not pushed out by other activity.
      trello(t, 'GET', `/cards/${card.id}/actions`, { filter: 'updateCard:desc', limit: 100 }).catch(() => []),
      fieldsApi.cardLog(t, card.id).then((r) => r.events || []).catch((err) => { console.warn('Clerkly history unavailable', err.message); return null; })
    ]);
    const versions = descriptionVersions(descActions, card.desc);
    const descIds = new Set(versions.map((v) => v.id));
    const checkEvents = (keel || []).filter((e) => e.kind === 'check');
    const sameAsClerkly = (a) => {
      if (a.type !== 'updateCheckItemStateOnCard' || !a.data || !a.data.checkItem) return false;
      const at = new Date(a.date).getTime();
      return checkEvents.some((e) => e.data && e.data.item === a.data.checkItem.id && Math.abs(e.at - at) < SAME_CHANGE_MS);
    };
    const CHECK_ACTIONS = ['updateCheckItemStateOnCard', 'addChecklistToCard', 'removeChecklistFromCard'];
    const rows = [
      ...actions.filter((a) => !descIds.has(a.id) && !(a.data && a.data.old && 'desc' in a.data.old) && !sameAsClerkly(a))
        .map((a) => ({ at: new Date(a.date).getTime(), text: describeAction(a, listName), kind: 'trello', checks: CHECK_ACTIONS.includes(a.type) })),
      ...versions.map((v, i) => ({ at: v.at, kind: 'desc', version: v, newest: i === 0 })),
      ...(keel || []).map((e) => ({ at: e.at, text: describeClerklyEvent(e), kind: e.kind === 'check' ? 'check' : 'stage', checks: e.kind === 'check' }))
    ].sort((a, b) => b.at - a.at);
    const PILLS = { stage: ['Client stages', 'blue'], check: ['Checklist', 'green'] };
    const inView = (r) => show === 'all' || (show === 'stages' ? r.kind === 'stage' : show === 'checks' ? !!r.checks : r.kind === 'desc');

    const filters = el('div', { class: 'segmented history-filter', role: 'group', 'aria-label': 'Show' });
    const list = el('ul', { class: 'log' });
    const note = el('p', { class: 'muted' });
    root.append(filters, list, note);

    async function restore(v, button) {
      if (button.dataset.confirm !== '1') { button.dataset.confirm = '1'; button.textContent = 'Click again to restore'; button.classList.add('danger'); return; }
      button.disabled = true;
      try {
        await cardsApi.update(t, card.id, { desc: v.before });
        setStatus('Description restored. The restore is in the history too, so it can be undone the same way.', 'success');
        ctx.refresh();
      } catch (err) { setStatus(err.message, 'error'); button.disabled = false; }
    }

    function descRow(r) {
      const v = r.version;
      const stats = diffStats(diffText(v.before, v.after));
      const summary = !v.before.trim() ? 'added the description' : !v.after.trim() ? 'cleared the description' : 'edited the description';
      const expanded = open.has(v.id);
      const li = el('li', { class: 'desc-event' },
        el('small', { class: 'muted' }, formatDateTime(v.at)), ' — ', el('span', { class: 'pill purple' }, 'Description'), ' ',
        `${v.who} ${summary}`, ' ',
        el('small', { class: 'diff-stats' }, stats.added ? el('span', { class: 'plus' }, `+${stats.added}`) : null, stats.removed ? el('span', { class: 'minus' }, ` −${stats.removed}`) : null, stats.added || stats.removed ? ' words ' : ''),
        el('button', { class: 'small linklike', 'aria-expanded': String(expanded), onclick: () => { if (expanded) open.delete(v.id); else open.add(v.id); draw(); } }, expanded ? 'Hide changes' : 'Show changes'));
      if (expanded) {
        const full = el('div', { class: 'desc-full', hidden: true }, v.after.trim() ? renderNotes(v.after) : el('p', { class: 'muted' }, '(empty)'));
        li.append(el('div', { class: 'desc-detail' },
          renderDiff(v.before, v.after),
          el('div', { class: 'row', style: 'margin-top:6px' },
            el('button', { class: 'small', onclick: (e) => { full.hidden = !full.hidden; e.currentTarget.textContent = full.hidden ? 'Show the full text after this save' : 'Hide the full text'; if (ctx.fit) ctx.fit(); } }, 'Show the full text after this save'),
            el('button', { class: 'small', title: 'Put back the description as it was before this save', onclick: (e) => restore(v, e.currentTarget) }, 'Restore the text from before this save')),
          full));
      }
      return li;
    }

    function draw() {
      clear(filters);
      const counts = { all: rows.length, stages: rows.filter((r) => r.kind === 'stage').length, checks: rows.filter((r) => r.checks).length, desc: rows.filter((r) => r.kind === 'desc').length };
      for (const [id, label] of [['all', 'All'], ['stages', 'Client stages'], ['checks', 'Checklist'], ['desc', 'Description']]) {
        filters.append(el('button', { type: 'button', class: show === id ? 'on blue' : '', 'aria-pressed': String(show === id), onclick: () => { show = id; draw(); } }, `${label} (${counts[id]})`));
      }
      clear(list);
      const shown = rows.filter(inView);
      for (const r of shown) {
        if (r.kind === 'desc') { list.append(descRow(r)); continue; }
        const pill = PILLS[r.kind];
        list.append(el('li', { class: pill ? 'keel-event' : '' }, el('small', { class: 'muted' }, formatDateTime(r.at)), ' — ',
          pill ? el('span', { class: `pill ${pill[1]}`, title: 'Recorded by Clerkly' }, pill[0]) : null, pill ? ' ' : null, r.text));
      }
      if (!shown.length) list.append(el('li', { class: 'muted' }, { stages: 'No client stage changes recorded yet.', checks: 'No checklist changes yet.', desc: 'The description has not been changed yet.' }[show] || 'No history yet.'));
      clear(note);
      note.append(el('small', {}, `The last ${actions.length} actions from Trello, ${versions.length} description save${versions.length === 1 ? '' : 's'}${keel ? ` and ${keel.length} change${keel.length === 1 ? '' : 's'} recorded by Clerkly (client stages and checklist states)` : ''}.`));
      if (!keel) note.append(el('small', {}, ' Client stage and checklist state changes could not be loaded right now.'));
      if (ctx && ctx.fit) ctx.fit();
    }
    draw();
  }
};
