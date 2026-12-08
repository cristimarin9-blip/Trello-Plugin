// Card-back tab: who viewed this card and when. The summary (per person) lives in the card's
// Trello storage; the full history (every view, at most one per person per 30 minutes) comes
// from the Clerkly worker and needs Authorise.
import { KEYS } from '../config.js';
import { get, remove } from '../lib/storage.js';
import { api as fieldsApi } from '../lib/fields.js';
import { el, formatDateTime, relativeTime } from '../lib/util.js';

const PAGE = 50;

function dayLabel(at) {
  const d = new Date(at);
  const today = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

const timeOf = (at) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export default {
  id: 'viewers',
  label: 'Who viewed',
  async render(t, root, ctx) {
    const card = await t.card('id');
    const [views, history] = await Promise.all([
      get(t, 'card', KEYS.views),
      fieldsApi.seen(t, card.id).then((r) => r.views || [], (err) => ({ error: err.message }))
    ]);
    const viewers = views ? Object.entries(views.viewers || {}).sort((a, b) => b[1].at - a[1].at) : [];
    const list = Array.isArray(history) ? history : [];
    if (!viewers.length && !list.length) {
      root.append(el('p', { class: 'muted' }, 'No views recorded yet. Views are recorded when a member opens this card while the Power-Up is enabled.'));
      if (history.error) root.append(el('p', { class: 'muted' }, el('small', {}, `View history: ${history.error}`)));
      return;
    }

    if (viewers.length) {
      const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Member'), el('th', {}, 'Last viewed'), el('th', {}, 'Times'))));
      const tbody = el('tbody');
      for (const [, v] of viewers) {
        tbody.append(el('tr', {}, el('td', {}, v.n, ' ', el('small', { class: 'muted' }, `@${v.u}`)), el('td', { title: formatDateTime(v.at) }, relativeTime(v.at)), el('td', {}, String(v.c))));
      }
      table.append(tbody);
      root.append(el('p', { class: 'muted' }, `${views.total} view${views.total === 1 ? '' : 's'} by ${viewers.length} ${viewers.length === 1 ? 'person' : 'people'}.`), table);
    }

    // Every view, newest first, by day.
    root.append(el('h3', { style: 'margin-top:12px' }, 'View history ', list.length ? el('small', {}, `${list.length} view${list.length === 1 ? '' : 's'}`) : null));
    if (history.error) {
      root.append(el('p', { class: 'muted' }, el('small', {}, `The full history is unavailable: ${history.error}`)));
    } else if (!list.length) {
      root.append(el('p', { class: 'muted' }, 'No views in the history yet.'));
    } else {
      const box = el('div', { class: 'view-history' });
      let shown = 0;
      const more = el('button', { class: 'small' });
      const draw = () => {
        const next = list.slice(shown, shown + PAGE);
        let lastDay = shown ? dayLabel(list[shown - 1].at) : null;
        for (const v of next) {
          const day = dayLabel(v.at);
          if (day !== lastDay) { box.append(el('div', { class: 'view-day' }, day)); lastDay = day; }
          box.append(el('div', { class: 'view-row', title: formatDateTime(v.at) }, el('span', { class: 'view-time' }, timeOf(v.at)), el('span', {}, v.member)));
        }
        shown += next.length;
        more.hidden = shown >= list.length;
        more.textContent = `Show ${Math.min(PAGE, list.length - shown)} more (${list.length - shown} older)`;
        ctx.fit();
      };
      more.onclick = draw;
      draw();
      root.append(box, el('p', {}, more));
    }

    root.append(
      el('p', {}, el('button', { class: 'small', onclick: async () => {
        if (!window.confirm('Clear the view log and history for this card, for everyone?')) return;
        await Promise.all([remove(t, 'card', KEYS.views), fieldsApi.clearSeen(t, card.id).catch(() => {})]);
        ctx.refresh();
      } }, 'Clear view log')),
      el('p', { class: 'notice hint' }, 'Trello does not expose real "card viewed" events. Clerkly records a view when a member opens this card with the Power-Up enabled, at most once per 30 minutes per person. The history lists views by members who have authorised Clerkly.')
    );
  }
};
