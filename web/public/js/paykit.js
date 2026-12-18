import { note } from './components.js';
import { el } from './dom.js';

// A descriptor can be absent during startup or a homeserver outage. Only prompt
// when the provider has checked the records and confirmed that setup is missing.
export function needsPaykitSetup({ provider, settings }) {
  return settings.role !== 'taker' && settings.useHomeserver !== false
    && provider.state === 'running' && provider.homeserver === true
    && provider.paykitSetupRequired === true;
}

export function paykitPrompt(snap) {
  if (!needsPaykitSetup(snap)) return null;
  return note('Wallets can find your offer through Paykit once you publish your identity. You can still share your pubky directly.', {
    title: 'Paykit discovery is optional',
    tone: 'info',
    actions: [el('a.btn', { attrs: { href: '#/settings' }, text: 'Set up in Settings' })],
  });
}
