// How much instruction text Clerkly shows ("Click a box to tick it…" and the like), per person:
// full, short (one line; click it to read the rest) or off. Saved in the member's private
// Trello data so it follows them to every board and device; a copy in localStorage applies
// it at once when a page opens, before Trello answers.
export const HINT_MODES = { full: 'Full', short: 'Short (one line, click to read more)', off: 'Hidden' };
const KEY = 'keelHints';
const LOCAL = 'keel:hints';

const apply = (mode) => { document.documentElement.dataset.hints = HINT_MODES[mode] ? mode : 'full'; };

export function hintMode() {
  return document.documentElement.dataset.hints || 'full';
}

/** Called once per page (from initIframe). */
export function initHints(t) {
  try { apply(localStorage.getItem(LOCAL)); } catch { apply('full'); }
  Promise.resolve(t.get('member', 'private', KEY)).then((mode) => {
    if (!HINT_MODES[mode]) return;
    apply(mode);
    try { localStorage.setItem(LOCAL, mode); } catch { /* blocked */ }
  }).catch(() => {});
  // Short mode: click a hint to show all of it (and again to shorten it).
  document.addEventListener('click', (e) => {
    const hint = e.target.closest && e.target.closest('.hint');
    if (!hint || hintMode() !== 'short' || e.target.closest('a, button, input, select')) return;
    hint.classList.toggle('open');
    requestAnimationFrame(() => { try { Promise.resolve(t.sizeTo(document.documentElement.scrollHeight)).catch(() => {}); } catch { /* modal */ } });
  });
}

export async function setHintMode(t, mode) {
  if (!HINT_MODES[mode]) return;
  apply(mode);
  try { localStorage.setItem(LOCAL, mode); } catch { /* blocked */ }
  await t.set('member', 'private', KEY, mode);
}
