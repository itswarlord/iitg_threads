#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const ENV_EXAMPLE_PATH = path.join(ROOT_DIR, '.env.example');
const IS_WIN = process.platform === 'win32';

const PROMPTS = [
  { key: 'GEMINI_API_KEY', label: 'GEMINI_API_KEY (optional, hidden)', secret: true },
  { key: 'GEMINI_MODEL', label: 'GEMINI_MODEL (optional)', secret: false },
  { key: 'GROQ_API_KEY', label: 'GROQ_API_KEY (optional, hidden)', secret: true },
  { key: 'GROQ_MODEL_FAST', label: 'GROQ_MODEL_FAST (optional)', secret: false },
  { key: 'GROQ_MODEL_REASON', label: 'GROQ_MODEL_REASON (optional)', secret: false },
  { key: 'OPENROUTER_API_KEY', label: 'OPENROUTER_API_KEY (optional, hidden)', secret: true },
  { key: 'OPENROUTER_MODEL', label: 'OPENROUTER_MODEL (optional)', secret: false },
];

const log = (msg) => console.log(`[docker-start] ${msg}`);

/** @param {string} raw */
export function sanitizeEnvValue(raw) {
  return raw.replace(/[\r\n]+/g, '').trim();
}

/**
 * Updates matching KEY=VALUE entries in an env template while preserving comments and order.
 * Keys mapped to `''` clear placeholder values; omitted keys are left untouched.
 *
 * @param {string} template
 * @param {Record<string, string>} updates
 */
export function applyEnvUpdates(template, updates) {
  const eol = template.includes('\r\n') ? '\r\n' : '\n';
  const lines = template.split(/\r?\n/);
  const seen = new Set();
  const nextLines = lines.map((line) => {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match) return line;
    const key = match[1];
    if (!(key in updates)) return line;
    seen.add(key);
    return `${key}=${sanitizeEnvValue(updates[key])}`;
  });
  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) {
      nextLines.push(`${key}=${sanitizeEnvValue(value)}`);
    }
  }
  return nextLines.join(eol);
}

/** @param {string} label */
function promptVisible(label) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.once('SIGINT', () => {
      rl.close();
      process.stdout.write('\n');
      process.exit(130);
    });
    rl.question(`${label}: `, (answer) => {
      rl.close();
      resolve(sanitizeEnvValue(answer));
    });
  });
}

/** @param {string} label */
function promptHidden(label) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(`${label}: `);
    let value = '';
    const hasRawMode = typeof stdin.setRawMode === 'function';
    const wasRaw = Boolean(stdin.isRaw);
    if (hasRawMode) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    const cleanup = () => {
      stdin.off('data', onData);
      if (hasRawMode) stdin.setRawMode(wasRaw);
      stdin.pause();
    };

    const onData = (chunk) => {
      // Ignore terminal navigation escape sequences (e.g. arrow keys).
      if (/^\x1b\[[0-9;]*[A-Za-z~]$/.test(chunk)) return;
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(sanitizeEnvValue(value));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        // Ignore control chars such as arrow-key escape bytes.
        if (ch >= ' ') value += ch;
      }
    };

    stdin.on('data', onData);
  });
}

async function maybeCreateEnvFile() {
  if (fs.existsSync(ENV_PATH)) {
    log('Using existing .env.');
    return;
  }
  if (!fs.existsSync(ENV_EXAMPLE_PATH)) {
    log('No .env or .env.example found; starting with built-in defaults.');
    return;
  }
  if (!process.stdin.isTTY) {
    log('No .env found (non-interactive shell); starting with built-in defaults.');
    return;
  }

  log('No .env found. Configure optional LLM settings (saved only to gitignored .env).');
  log('Press Enter to skip any field. API key input is hidden.');

  /** @type {Record<string, string>} */
  const updates = {};
  for (const field of PROMPTS) {
    const answer = field.secret ? await promptHidden(field.label) : await promptVisible(field.label);
    // Clear placeholder strings in .env.example when the user skips an API key.
    updates[field.key] = answer;
  }

  const template = fs.readFileSync(ENV_EXAMPLE_PATH, 'utf8');
  const content = applyEnvUpdates(template, updates);
  fs.writeFileSync(ENV_PATH, content, { encoding: 'utf8', mode: 0o600 });
  log('Saved .env locally (not logged or committed).');
}

/** @param {string} cmd */
function hasCommand(cmd) {
  const checker = IS_WIN ? 'where' : 'which';
  return spawnSync(checker, [cmd], { stdio: 'ignore', timeout: 3000 }).status === 0;
}

/** @returns {{ cmd: string; prefix: string[] } | null} */
function detectDockerCompose() {
  if (!hasCommand('docker')) return null;
  if (spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 8000 }).status !== 0) return null;
  if (spawnSync('docker', ['compose', 'version'], { stdio: 'ignore', timeout: 5000 }).status === 0) {
    return { cmd: 'docker', prefix: ['compose'] };
  }
  if (
    hasCommand('docker-compose') &&
    spawnSync('docker-compose', ['version'], { stdio: 'ignore', timeout: 5000 }).status === 0
  ) {
    return { cmd: 'docker-compose', prefix: [] };
  }
  return null;
}

async function main() {
  process.chdir(ROOT_DIR);
  await maybeCreateEnvFile();

  const compose = detectDockerCompose();
  if (!compose) {
    throw new Error('Docker is not installed or the Docker daemon is not running.');
  }

  const extraArgs = process.argv.slice(2);
  const args = [...compose.prefix, 'up', '--build', ...extraArgs];
  log(`Running: ${compose.cmd} ${args.join(' ')}`);

  const child = spawn(compose.cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });

  const forward = (signal) => {
    if (child.exitCode === null && !child.killed) {
      child.kill(signal);
    }
  };
  process.once('SIGINT', () => forward('SIGINT'));
  process.once('SIGTERM', () => forward('SIGTERM'));

  const exitCode = await new Promise((resolve) => {
    child.once('error', (err) => {
      console.error(`[docker-start] ERROR: ${err.message}`);
      resolve(1);
    });
    child.once('exit', (code) => resolve(code ?? 0));
  });
  process.exitCode = exitCode;
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[docker-start] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
