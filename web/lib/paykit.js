'use strict';

// Publishing this provider's Paykit App Registry entry, Noise Key Authorization, and capability
// signing key delegation via `swap-provider --paykit-setup`.
//
// Rerunning --paykit-setup is idempotent: once published for the current generation it writes
// nothing and reports Unchanged. Running it touches only the homeserver and does not lock or
// modify local swap records, so it is safe while the provider daemon is running.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const paths = require('./paths');
const settings = require('./settings');
const secrets = require('./secrets');
const engine = require('./engine');
const { stripAnsi } = require('./text');
const { httpError } = require('./http');

const DEFAULT_BIN = process.env.SWAP_PROVIDER_BIN || '/usr/local/bin/swap-provider';
const TIMEOUT_MS = 60000;
const KILL_GRACE_MS = 5000;

const HEADER_RE = /Paykit generation (\d+),\s*routing key (\S+)/i;
const REGISTRY_RE = /App Registry \([^)]+\):\s*(\w+)/i;
const AUTH_RE = /Noise Key Authorization:\s*(\w+)/i;
const DELEGATION_RE = /Capability signing key delegation:\s*(\w+)/i;

function parseSetupOutput(text) {
  const clean = stripAnsi(String(text || ''));
  const header = HEADER_RE.exec(clean);
  if (!header) return null;
  const norm = (m) => (m ? m[1].toLowerCase() : null);
  return {
    generation: Number(header[1]),
    routing_key: header[2],
    registry: norm(REGISTRY_RE.exec(clean)),
    authorization: norm(AUTH_RE.exec(clean)),
    delegation: norm(DELEGATION_RE.exec(clean)),
  };
}

let running = false;

function isRunning() {
  return running;
}

async function setup({ logs = null, bin = DEFAULT_BIN, spawnFn = spawn, timeoutMs = TIMEOUT_MS } = {}) {
  if (running) throw httpError(409, 'BUSY', 'Paykit setup is already running.');
  if (!secrets.isConfigured()) {
    throw httpError(400, 'NOT_CONFIGURED', 'Load your Pubky identity before publishing Paykit records.');
  }
  const cfg = settings.load();
  if (cfg.useHomeserver === false) {
    throw httpError(
      400,
      'NO_HOMESERVER',
      'Paykit setup publishes records to your Pubky homeserver. Enable homeserver access in Settings first.',
    );
  }

  running = true;
  let tempDir = null;
  try {
    fs.mkdirSync(paths.quoteDir, { recursive: true, mode: 0o700 });
    tempDir = fs.mkdtempSync(path.join(paths.quoteDir, 'paykit-'));
    const configFile = engine.writeConfig(
      path.join(tempDir, 'config.toml'),
      engine.providerConfig(cfg, ''),
    );
    if (logs) logs.note('Publishing Paykit identity records.');

    const { stdout, code } = await runCommand(bin, ['--paykit-setup'], configFile, timeoutMs, logs, spawnFn);
    if (code !== 0) {
      const detail = lastMeaningfulLine(stdout) || 'swap-provider --paykit-setup failed.';
      throw httpError(502, 'PAYKIT_SETUP_FAILED', detail);
    }

    const parsed = parseSetupOutput(stdout);
    if (!parsed) {
      throw httpError(502, 'PAYKIT_SETUP_FAILED', 'Paykit setup exited without reporting a result.');
    }
    if (logs) logs.note(`Paykit identity ready (generation ${parsed.generation}).`);
    return { ok: true, ...parsed };
  } finally {
    running = false;
    if (tempDir) {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  }
}

function runCommand(bin, args, configFile, timeoutMs, logs, spawnFn) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(bin, args, { env: engine.childEnv(configFile), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(httpError(500, 'ENGINE_MISSING', `Could not run the swap engine: ${e.message}`));
    }
    let out = '';
    const capture = (stream) => (d) => {
      out += d.toString();
      if (out.length > 200000) out = out.slice(-200000);
      if (logs) logs.push(d, stream);
    };
    child.stdout.on('data', capture('out'));
    child.stderr.on('data', capture('err'));

    let timedOut = false;
    const term = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch {}
    }, timeoutMs);
    const hard = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs + KILL_GRACE_MS);

    child.on('error', (e) => {
      clearTimeout(term);
      clearTimeout(hard);
      reject(httpError(500, 'ENGINE_MISSING', `Could not run the swap engine: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(term);
      clearTimeout(hard);
      if (timedOut) {
        return reject(httpError(504, 'TIMEOUT', 'Paykit setup took too long to reach the homeserver.'));
      }
      resolve({ stdout: out, code });
    });
  });
}

function lastMeaningfulLine(text) {
  const lines = stripAnsi(String(text || ''))
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 400) : null;
}

module.exports = { setup, parseSetupOutput, isRunning };
