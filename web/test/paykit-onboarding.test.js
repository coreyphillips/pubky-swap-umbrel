'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { installDom, El } = require('./dom-stub');

const teardown = installDom();
test.after(teardown);

let setup, api, paykitPrompt;
test.before(async () => {
  ({ default: setup } = await import('../public/js/tabs/setup.js'));
  ({ api } = await import('../public/js/api.js'));
  ({ paykitPrompt } = await import('../public/js/paykit.js'));
});

function button(root, label) {
  const match = [...root.walk()].find((node) => node.tagName === 'BUTTON' && node.textContent === label);
  assert.ok(match, 'missing button ' + label);
  assert.equal(match.disabled, false);
  return match;
}

async function onboard(t, { role = 'both', useHomeserver = true, status = 'warn' } = {}) {
  const root = new El('div');
  const snap = {
    settings: { role, useHomeserver, minAmount: 10000, maxAmount: 50000, feePpm: 2000, baseFee: 1 },
    provider: { pubky: 'previous-identity' },
    health: { checks: [{ name: 'paykit', status: 'pass' }] },
  };
  const checks = [{ name: 'network', status: 'pass' }, { name: 'paykit', status, detail: 'Paykit check' }];
  for (const name of ['setPhrase', 'setPassphrase', 'saveSettings']) {
    t.mock.method(api, name, async () => setup.render(root, snap));
  }
  t.mock.method(api, 'probeIdentity', async () => ({ pubky: 'confirmed-identity' }));
  t.mock.method(api, 'runDiagnostics', async () => ({ report: { checks, capable: status !== 'fail' } }));
  const publish = t.mock.method(api, 'setupPaykit', async () => ({ generation: 1 }));
  const click = (label) => button(root, label).fire('click');
  setup.mount(root);
  setup.enter();
  setup.render(root, snap);
  const agree = root.querySelector('input');
  agree.checked = true;
  await agree.fire('change');
  await click('Continue');
  await [...root.walk()].find((node) => node.dataset.value === role).fire('click');
  await click('Continue');
  root.querySelector('textarea').value = 'test phrase';
  await click('Load identity');
  setup.render(root, snap);
  assert.match(root.textContent, /confirmed-identity/);
  await click('Continue');
  await click(status === 'fail' ? 'Continue anyway' : 'Continue');
  assert.equal(publish.mock.callCount(), 0);
  return { root, snap, publish, click };
}

test('publication is explicit, survives live updates, and can be retried after an error', async (t) => {
  const { root, snap, publish, click } = await onboard(t);
  publish.mock.mockImplementationOnce(async () => { throw new Error('Homeserver unavailable'); });
  await click('Publish Paykit identity');
  setup.render(root, snap);
  assert.match(root.textContent, /Homeserver unavailable/);
  await click('Publish Paykit identity');
  assert.equal(publish.mock.callCount(), 2);
  assert.match(root.textContent, /identity is ready/);
  await click('Continue');
  assert.match(root.textContent, /Go to Earn/);
  assert.match(root.textContent, /confirmed-identity/);
});

test('a provider can defer setup without publishing anything', async (t) => {
  const { click, publish, root } = await onboard(t, { role: 'earn' });
  await click('Set up later');
  assert.equal(publish.mock.callCount(), 0);
  assert.match(root.textContent, /Go to Earn/);
});

test('a pending publication stays disabled across dashboard updates', async (t) => {
  const { click, publish, snap, root } = await onboard(t);
  let finish;
  publish.mock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const pending = click('Publish Paykit identity');
  setup.render(root, snap);
  assert.match(root.textContent, /Publishing/);
  assert.ok([...root.walk()].filter((node) => node.tagName === 'BUTTON').every((node) => node.disabled));
  finish({ generation: 1 });
  await pending;
  assert.equal(publish.mock.callCount(), 1);
  assert.match(root.textContent, /identity is ready/);
});

for (const options of [{ role: 'taker' }, { useHomeserver: false }, { status: 'pass' }, { status: 'fail' }]) {
  test('setup avoids prompting for publication with ' + JSON.stringify(options), async (t) => {
    const { root } = await onboard(t, options);
    assert.doesNotMatch(root.textContent, /Publish Paykit identity/);
    if (options.role === 'taker') assert.match(root.textContent, /Go to Swap/);
    if (options.useHomeserver === false) assert.match(root.textContent, /Go to Earn/);
    if (options.status === 'pass') assert.match(root.textContent, /identity is ready/);
    if (options.status === 'fail') assert.match(root.textContent, /Paykit check/);
  });
}

test('existing installations get a settings link only for a confirmed setup gap', () => {
  const provider = { state: 'running', homeserver: true };
  const settings = { role: 'both', useHomeserver: true };
  const snap = { provider, settings };
  assert.equal(paykitPrompt(snap), null);
  provider.paykitSetupRequired = true;
  assert.equal(paykitPrompt(snap).querySelector('a').getAttribute('href'), '#/settings');
  provider.state = 'unreachable';
  assert.equal(paykitPrompt(snap), null);
  provider.state = 'running';
  settings.useHomeserver = false;
  assert.equal(paykitPrompt(snap), null);
});
