// The settings form: Your view (per person, saved at once) and the board's settings (saved
// with Save settings). Shown in the Power-Up menu's settings popup and in the card back's
// ⚙ Settings tab, under the card's own feature switches.
import { KEYS, STORAGE_LIMIT, CH_PROXY_URL } from '../config.js';
import { set, getSettings, getAllShared } from './storage.js';
import { FEATURES, boardDefaults } from './features.js';
import { DEADLINE_BADGES, shownBadges } from './deadline-badges.js';
import { crmRules } from '../features/crm.js';
import { isAuthorized, isConfigured } from './trello-api.js';
import { openAuthorize } from '../features/settings.js';
import { el, jsonSize, setStatus } from './util.js';
import { HINT_MODES, hintMode, setHintMode } from './hints.js';

export async function renderSettingsForm(t, app, { fit = () => {} } = {}) {
  const [settings, authed, boardData] = await Promise.all([getSettings(t), isAuthorized(t), getAllShared(t, 'board')]);

  // Just for you, saved at once (the rest is for the whole board and needs Save settings).
  app.append(el('h3', { class: 'settings-group' }, 'Your view'));
  const hints = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Instruction text' },
    Object.entries(HINT_MODES).map(([mode, label]) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(hintMode() === mode), class: hintMode() === mode ? 'blue on' : 'blue',
      onclick: async () => {
        try { await setHintMode(t, mode); setStatus(`Instruction text: ${label}`, 'success'); } catch (err) { setStatus(err.message, 'error'); }
        hints.querySelectorAll('button').forEach((b) => { const on = b === hints.querySelector(`[data-mode="${mode}"]`); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
        fit();
      }, 'data-mode': mode }, mode === 'short' ? 'Short' : label)));
  app.append(el('div', { class: 'row' }, el('span', {}, 'Instruction text'), hints),
    el('p', { class: 'muted' }, el('small', {}, 'Only for you, on every board: Short shows the first line (click it for the rest); Hidden removes the how-to text. Messages and warnings always show.')));

  app.append(el('h3', { class: 'settings-group' }, 'Whole board'),
    el('p', { class: 'muted hint' }, el('small', {}, 'For everyone on this board. Changes apply when you press Save settings at the bottom.')));
  app.append(el('h3', {}, 'Trello access'));
  if (!isConfigured()) {
    app.append(el('p', { class: 'notice' }, 'OAUTH_CLIENT_ID is not set in public/js/config.js (README step 3). Until then, features that use the Trello REST API are disabled.'));
  } else {
    app.append(el('p', { class: 'row between' },
      el('span', {}, authed ? '✅ Authorised for this workspace' : '⚠️ Not authorised'),
      el('button', { class: authed ? 'small' : 'primary small', onclick: () => openAuthorize(t) }, authed ? 'Authorise again' : 'Authorise')));
  }

  app.append(el('h3', {}, 'Companies House'));
  const proxy = el('input', { type: 'url', placeholder: CH_PROXY_URL || 'https://your-worker.workers.dev', value: settings.chProxyUrl || '' });
  app.append(el('label', {}, 'Proxy URL (Cloudflare Worker from /worker — README step 6)'), proxy);
  if (CH_PROXY_URL) app.append(el('p', { class: 'muted hint' }, el('small', {}, 'Leave empty to use Clerkly\'s own proxy. Only fill this in to use a different worker on this board.')));

  app.append(el('h3', { style: 'margin-top:10px' }, 'Default features for cards'));
  app.append(el('p', { class: 'muted hint' }, el('small', {}, 'Cards that have not been customised follow these defaults. Change one card from its ⚙ Settings tab (This card), or many cards from Bulk actions.')));
  const defaults = await boardDefaults(t);
  const featureBoxes = {};
  for (const f of FEATURES) {
    featureBoxes[f.id] = el('input', { type: 'checkbox', checked: !!defaults[f.id] });
    app.append(el('label', { class: 'row', style: 'text-transform:none;font-weight:400;margin:3px 0' }, featureBoxes[f.id], el('span', {}, f.label, ' ', el('small', { class: 'muted' }, f.desc))));
  }

  app.append(el('h3', { style: 'margin-top:10px' }, 'Client stage deadlines'));
  const rules = crmRules(settings);
  const bkMonths = el('input', { type: 'number', min: '0', max: '24', step: '1', value: String(rules.bookkeeping.months), style: 'width:70px', 'aria-label': 'Bookkeeping target months after the period end' });
  const bkDays = el('input', { type: 'number', min: '0', max: '365', step: '1', value: String(rules.bookkeeping.days), style: 'width:70px', 'aria-label': 'Bookkeeping target days after the period end' });
  app.append(el('div', { class: 'row', style: 'font-size:13px' }, el('span', {}, 'Bookkeeping target:'), bkMonths, el('span', {}, 'months and'), bkDays, el('span', {}, 'days after the period end')));
  app.append(el('p', { class: 'muted hint' }, el('small', {}, 'VAT, accounts and PAYE follow the HMRC / Companies House deadlines. Any track\'s deadline can also be changed on a card (Client stages → Deadline).')));

  app.append(el('h3', { style: 'margin-top:10px' }, 'Card-front deadlines'));
  app.append(el('p', { class: 'muted hint' }, el('small', {}, 'Choose which deadlines appear as badges on the front of cards on this board. Badges for your own fields are chosen per field in Fields → Add / edit fields.')));
  const shown = shownBadges(settings);
  const badgeBoxes = {};
  for (const group of [...new Set(DEADLINE_BADGES.map((b) => b.group))]) {
    app.append(el('div', { class: 'muted', style: 'font-size:12px;font-weight:600;margin-top:6px' }, group));
    for (const b of DEADLINE_BADGES.filter((x) => x.group === group)) {
      badgeBoxes[b.id] = el('input', { type: 'checkbox', checked: shown[b.id] });
      app.append(el('label', { class: 'row', style: 'text-transform:none;font-weight:400;margin:3px 0' }, badgeBoxes[b.id], el('span', {}, b.label)));
    }
  }

  const used = jsonSize(boardData);
  app.append(el('p', { class: 'muted' }, el('small', {}, `Board storage used: ${used} / ${STORAGE_LIMIT} characters (routines, audit log, settings).`)));

  app.append(el('p', {}, el('button', { class: 'primary', onclick: async () => {
    const nextDefaults = Object.fromEntries(FEATURES.map((f) => [f.id, featureBoxes[f.id].checked]));
    const cardBadges = Object.fromEntries(DEADLINE_BADGES.map((b) => [b.id, badgeBoxes[b.id].checked]));
    // Keep any other settings keys; replace the ones edited here.
    const { stageBadges, ...rest } = settings;
    const crmRulesNext = crmRules({ crmRules: { bookkeeping: { months: Number(bkMonths.value), days: Number(bkDays.value) } } });
    await set(t, 'board', KEYS.settings, { ...rest, chProxyUrl: proxy.value.trim().replace(/\/+$/, ''), cardBadges, crmRules: crmRulesNext, defaults: nextDefaults });
    setStatus('Saved', 'success');
  } }, 'Save settings')));
}
