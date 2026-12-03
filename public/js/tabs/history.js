// Card-back tab: card history. Trello's own actions (via REST) together with Keel
// changes Trello does not record, such as client stage moves (Keel's database).
import { cards as cardsApi, isAuthorized } from '../lib/trello-api.js';
import { api as fieldsApi } from '../lib/fields.js';
import { TRACKS } from '../features/crm.js';
import { el, clear, formatDate, formatDateTime, truncate } from '../lib/util.js';

/** Plain-English line for a Keel history entry. */
export function describeKeelEvent(e) {
  const who = e.member || 'Someone';
  const d = e.data || {};
  const track = TRACKS[d.track] ? TRACKS[d.track].label : 'a track';
  switch (e.kind) {
    case 'stage': return `${who} moved ${track} from ${d.from || '—'} to ${d.to || '—'}`;
    case 'track': return `${who} ${d.on ? 'started' : 'stopped'} tracking ${track}`;
    case 'deadline': return d.to ? `${who} set the ${track} deadline to ${formatDate(d.to)}` : `${who} set the ${track} deadline back to automatic${d.auto ? ` (${formatDate(d.auto)})` : ''}`;
    case 'changed': return d.to ? `${who} set the ${track} stage date to ${formatDate(d.to)}` : `${who} cleared the ${track} stage date`;
    default: return `${who}: ${e.kind}`;
  }
}

let onlyStages = false;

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
    const [card, lists] = await Promise.all([t.card('id'), t.lists('id', 'name')]);
    const listName = (id) => (lists.find((l) => l.id === id) || {}).name || 'another list';
    const [actions, keel] = await Promise.all([
      cardsApi.actions(t, card.id, 60),
      fieldsApi.cardLog(t, card.id).then((r) => r.events || []).catch((err) => { console.warn('Keel history unavailable', err.message); return null; })
    ]);
    const rows = [
      ...actions.map((a) => ({ at: new Date(a.date).getTime(), text: describeAction(a, listName), keel: false })),
      ...(keel || []).map((e) => ({ at: e.at, text: describeKeelEvent(e), keel: true }))
    ].sort((a, b) => b.at - a.at);
    const filter = el('label', { class: 'check-row', style: 'margin:0 0 6px' },
      el('input', { type: 'checkbox', checked: onlyStages, onchange: (ev) => { onlyStages = ev.target.checked; draw(); } }), el('span', {}, 'Only client stage changes'));
    const list = el('ul', { class: 'log' });
    const note = el('p', { class: 'muted' });
    root.append(filter, list, note);
    function draw() {
      clear(list);
      const shown = onlyStages ? rows.filter((r) => r.keel) : rows;
      for (const r of shown) {
        list.append(el('li', { class: r.keel ? 'keel-event' : '' }, el('small', { class: 'muted' }, formatDateTime(r.at)), ' — ',
          r.keel ? el('span', { class: 'pill blue', title: 'Recorded by Keel' }, 'Client stages') : null, r.keel ? ' ' : null, r.text));
      }
      if (!shown.length) list.append(el('li', { class: 'muted' }, onlyStages ? 'No client stage changes recorded yet.' : 'No history yet.'));
      clear(note);
      note.append(el('small', {}, `The last ${actions.length} actions from Trello${keel ? ` and ${keel.length} client stage change${keel.length === 1 ? '' : 's'} recorded by Keel` : ''}.`));
      if (!keel) note.append(el('small', {}, ' Client stage changes could not be loaded right now.'));
      if (ctx && ctx.fit) ctx.fit();
    }
    draw();
  }
};
