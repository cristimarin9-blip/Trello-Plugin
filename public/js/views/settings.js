// Settings popup (Power-Up menu → Settings). The same form is in the card back's ⚙ Settings tab.
import { initIframe, fit } from '../lib/iframe.js';
import { renderSettingsForm } from '../lib/settings-form.js';
import { byId, clear } from '../lib/util.js';

const t = initIframe();
const app = byId('app');

async function render() {
  clear(app);
  await renderSettingsForm(t, app, { fit: () => fit(t) });
  fit(t);
}
t.render(render);
