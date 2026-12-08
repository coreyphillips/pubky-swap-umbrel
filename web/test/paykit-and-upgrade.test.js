'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pubky-swap-upgrade-test-'));
process.env.DATA_DIR = dataDir;
process.env.NETWORK = 'regtest';

const settings = require('../lib/settings');
const secrets = require('../lib/secrets');
const engine = require('../lib/engine');
const toml = require('../lib/toml');
const paykit = require('../lib/paykit');
const snapshot = require('../lib/snapshot');
const { StatusClient } = require('../lib/status-client');
const { parseQuoteLine } = require('../lib/taker');

test('settings validates fundWithinSecs, useHomeserver, and wakeGateways', () => {
  settings.invalidate();
  const initial = settings.load();
  assert.equal(initial.useHomeserver, true);
  assert.equal(initial.fundWithinSecs, 300);
  assert.deepEqual(initial.wakeGateways, []);

  // Valid update with trailing slashes and duplicates normalized.
  const updated = settings.apply({
    fundWithinSecs: 120,
    broadcastOffer: true,
    wakeGateways: [
      'https://wake.example.com/',
      'https://wake.example.com',
      '  https://backup.example.com/v1///  ',
      '',
    ],
  });
  assert.equal(updated.fundWithinSecs, 120);
  assert.equal(updated.broadcastOffer, true);
  assert.deepEqual(updated.wakeGateways, [
    'https://wake.example.com',
    'https://backup.example.com/v1',
  ]);

  // Turning off homeserver automatically clears broadcastOffer.
  const noHs = settings.apply({ useHomeserver: false });
  assert.equal(noHs.useHomeserver, false);
  assert.equal(noHs.broadcastOffer, false);

  // Explicitly enabling broadcastOffer without a homeserver is rejected.
  assert.throws(() => settings.apply({ broadcastOffer: true }), /requires a Pubky homeserver/i);

  // Bounds on fundWithinSecs.
  assert.throws(() => settings.apply({ fundWithinSecs: 0 }), /between 1 and 3600/);
  assert.throws(() => settings.apply({ fundWithinSecs: 3601 }), /between 1 and 3600/);

  // Wake gateway validation rejects insecure or malformed URLs.
  assert.throws(() => settings.apply({ wakeGateways: ['http://wake.example.com'] }), /https:\/\//);
  assert.throws(() => settings.apply({ wakeGateways: ['https://user:pass@wake.example.com'] }), /credentials/);
  assert.throws(() => settings.apply({ wakeGateways: ['https://wake.example.com?x=1'] }), /query or fragment/);
  assert.throws(() => settings.apply({ wakeGateways: ['https://wake.example.com#frag'] }), /query or fragment/);
  assert.throws(() => settings.apply({ wakeGateways: ['not-a-url'] }), /invalid wake gateway/);
  assert.throws(
    () => settings.apply({ wakeGateways: Array.from({ length: 17 }, (_, i) => `https://g${i}.example.com`) }),
    /at most 16/,
  );

  // Restore homeserver and empty gateways for subsequent tests.
  settings.apply({ useHomeserver: true, wakeGateways: [] });
});

test('engine providerConfig emits homeserver, fund_within_secs, and wake_gateways cleanly', () => {
  const cfg = {
    ...settings.DEFAULTS,
    useHomeserver: false,
    broadcastOffer: true,
    fundWithinSecs: 180,
    wakeGateways: ['https://wake.example.com'],
  };
  const provider = engine.providerConfig(cfg, '127.0.0.1:9737');
  assert.equal(provider.homeserver, false);
  assert.equal(provider.broadcast_offer, false);
  assert.equal(provider.fund_within_secs, 180);
  assert.deepEqual(provider.wake_gateways, ['https://wake.example.com']);

  const rendered = toml.emit(provider);
  assert.match(rendered, /^homeserver = false$/m);
  assert.match(rendered, /^broadcast_offer = false$/m);
  assert.match(rendered, /^fund_within_secs = 180$/m);
  assert.match(rendered, /^wake_gateways = \["https:\/\/wake\.example\.com"\]$/m);

  const emptyGateways = engine.providerConfig({ ...settings.DEFAULTS, wakeGateways: [] }, '127.0.0.1:9737');
  assert.equal(emptyGateways.wake_gateways, undefined);
  assert.doesNotMatch(toml.emit(emptyGateways), /wake_gateways/);
});

test('status client treats 404 on /descriptor as absent rather than an error', async (t) => {
  const scheduled = [];
  const client = new StatusClient();
  client.configure({ port: 1234, token: 'test-token' });
  client.running = true;
  client.schedule = (name, delay) => scheduled.push({ name, delay });

  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 404 }));
  await client.poll('descriptor');

  const entry = client.get('descriptor');
  assert.equal(entry.value, null);
  assert.equal(entry.error, null);
  assert.equal(entry.failures, 0);
  assert.ok(entry.fetchedAt > 0);
  assert.equal(scheduled.at(-1).delay, 120_000);
});

test('snapshot projects descriptor metadata and provider homeserver state', () => {
  const now = Math.floor(Date.now() / 1000);
  const statusClient = {
    get: () => null,
    value: (name) => {
      if (name === 'descriptor') {
        return {
          version: 1,
          kind: 'paykit-cap.descriptor',
          owner: 'provider',
          app_id: 'pubky-swap',
          key_generation: 2,
          seq: 1793000000,
          created_at: now - 10,
          valid_until: now + 290,
          profiles: [{
            profile: 'swap/1',
            role: 'provider',
            edges: [{ dir: 'reverse' }, { dir: 'submarine' }],
            terms: { offer_id: 'offer-123' },
          }],
        };
      }
      return null;
    },
  };
  const provider = { view: () => ({ state: 'running', running: true, homeserver: true }) };
  const taker = { view: () => ({ state: 'idle', current: null, unfinished: 0, swaps: { active: [], recent: [] }, runs: [] }) };
  const notices = { list: () => [] };

  const snap = snapshot.build({ provider, statusClient, taker, notices, health: null });
  assert.equal(snap.provider.homeserver, true);
  assert.equal(snap.descriptor.published, true);
  assert.equal(snap.descriptor.key_generation, 2);
  assert.equal(snap.descriptor.seq, 1793000000);
  assert.equal(snap.descriptor.offer_id, 'offer-123');
  assert.equal(snap.descriptor.edges_count, 2);
  assert.equal(snap.descriptor.expired, false);
  assert.ok(snap.descriptor.valid_for_secs > 200);
});

test('paykit parseSetupOutput parses upstream output and setup validates preconditions', async () => {
  const sample = [
    '\x1b[32mPaykit generation 3, routing key ybndrfg8ejkmcpqxot1uwisza345h769ybndrfg8ejkmcpqxot1u\x1b[0m',
    '  App Registry (pubky-swap): Created',
    '  Noise Key Authorization: Updated',
    '  Capability signing key delegation: Unchanged',
  ].join('\n');
  assert.deepEqual(paykit.parseSetupOutput(sample), {
    generation: 3,
    routing_key: 'ybndrfg8ejkmcpqxot1uwisza345h769ybndrfg8ejkmcpqxot1u',
    registry: 'created',
    authorization: 'updated',
    delegation: 'unchanged',
  });

  // No identity yet -> 400 NOT_CONFIGURED.
  await assert.rejects(() => paykit.setup(), (err) => err.status === 400 && err.code === 'NOT_CONFIGURED');

  // With identity but homeserver off -> 400 NO_HOMESERVER.
  secrets.writePhrase('abandon abandon ability able about above absent absorb abstract absurd abuse access');
  settings.apply({ useHomeserver: false });
  await assert.rejects(() => paykit.setup(), (err) => err.status === 400 && err.code === 'NO_HOMESERVER');

  // With homeserver on and a stub binary -> returns parsed setup report.
  settings.apply({ useHomeserver: true });
  const stub = path.join(dataDir, 'stub-provider.sh');
  fs.writeFileSync(stub, [
    '#!/bin/sh',
    'if [ "$1" != "--paykit-setup" ]; then echo "unexpected arg $1" >&2; exit 2; fi',
    'printf "Paykit generation 1, routing key ybndrfg8ejkmcpqxot1uwisza345h769ybndrfg8ejkmcpqxot1u\\n"',
    'printf "  App Registry (pubky-swap): Created\\n"',
    'printf "  Noise Key Authorization: Created\\n"',
    'printf "  Capability signing key delegation: Created\\n"',
  ].join('\n'), { mode: 0o700 });

  const result = await paykit.setup({ bin: stub });
  assert.deepEqual(result, {
    ok: true,
    generation: 1,
    routing_key: 'ybndrfg8ejkmcpqxot1uwisza345h769ybndrfg8ejkmcpqxot1u',
    registry: 'created',
    authorization: 'created',
    delegation: 'created',
  });
});

test('parseQuoteLine extracts fund_within_secs when present', () => {
  const line = 'QUOTE provider=abc direction=reverse amount_sat=50000 fee_sat=1200 service_fee_sat=1000 ' +
    'onchain_fee_sat=200 fee_rate_sat_vb=5 total_sat=51200 timeout_blocks=144 confirmations=2 ' +
    'valid_until_unix=1800000000 fund_within_secs=300 quote_id=q-1';
  const q = parseQuoteLine(line);
  assert.equal(q.fund_within_secs, 300);
  assert.equal(q.total_sat, 51200);
  assert.equal(q.quote_id, 'q-1');
});

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
