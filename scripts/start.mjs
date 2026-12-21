#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const ENV_EXAMPLE_PATH = path.join(ROOT_DIR, '.env.example');
const NODE_MODULES_PATH = path.join(ROOT_DIR, 'node_modules');
const MONGO_DATA_DIR = path.join(ROOT_DIR, '.data', 'mongo');
const DEFAULT_MONGO_URI = 'mongodb://localhost:27017/x_clone';
const DEFAULT_REDIS_URL = 'redis://localhost:6379';
const IS_WIN = process.platform === 'win32';
const NPM_BIN = IS_WIN ? 'npm.cmd' : 'npm';

const log = (msg) => console.log(`[start] ${msg}`);
const warn = (msg) => console.warn(`[start] WARN: ${msg}`);

/** @param {string} content */
export function parseEnvFile(content) {
  /** @type {Record<string, string>} */
  const vars = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIndex = stripped.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = stripped.slice(0, eqIndex).trim();
    let value = stripped.slice(eqIndex + 1).trim();
    const quoted =
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2);
    if (quoted) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(' #');
      if (commentIdx !== -1) value = value.slice(0, commentIdx).trim();
    }
    vars[key] = value;
  }
  return vars;
}

/** @param {string} host */
export function isLocalHost(host) {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1' || normalized === '0.0.0.0';
}

/**
 * @param {string} entry
 * @param {number} defaultPort
 */
function parseHostPort(entry, defaultPort) {
  const trimmed = entry.trim();
  if (!trimmed) return { host: 'localhost', port: defaultPort };
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx !== -1) {
      const host = trimmed.slice(1, closeIdx);
      const rest = trimmed.slice(closeIdx + 1);
      const parsedPort = rest.startsWith(':') ? Number(rest.slice(1)) : defaultPort;
      const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : defaultPort;
      return { host, port };
    }
  }
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > 0 && trimmed.indexOf(':') === lastColon) {
    const host = trimmed.slice(0, lastColon);
    const parsedPort = Number(trimmed.slice(lastColon + 1));
    const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : defaultPort;
    return { host, port };
  }
  return { host: trimmed, port: defaultPort };
}

/**
 * @param {string | undefined} rawUrl
 * @param {'mongo' | 'redis'} kind
 */
export function parseServiceEndpoint(rawUrl, kind) {
  const defaultHost = 'localhost';
  const defaultPort = kind === 'mongo' ? 27017 : 6379;
  const value = (rawUrl || '').trim();
  if (!value) {
    return { host: defaultHost, port: defaultPort, isLocal: true, isSrv: false };
  }

  if (kind === 'mongo') {
    if (value.startsWith('mongodb+srv://')) {
      return { host: '', port: defaultPort, isLocal: false, isSrv: true };
    }
    const withoutScheme = value.replace(/^mongodb:\/\//, '');
    const authority = withoutScheme.split(/[/?]/, 1)[0];
    const atIndex = authority.lastIndexOf('@');
    const hostsPart = atIndex >= 0 ? authority.slice(atIndex + 1) : authority;
    const entries = hostsPart.split(',').filter(Boolean);
    if (entries.length === 0) {
      return { host: defaultHost, port: defaultPort, isLocal: true, isSrv: false };
    }
    const parsed = entries.map((entry) => parseHostPort(entry, defaultPort));
    const isLocal = parsed.every((item) => isLocalHost(item.host));
    const primary = parsed[0];
    return { host: primary.host, port: primary.port, isLocal, isSrv: false };
  }

  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, '') || defaultHost;
    const parsedPort = url.port ? Number(url.port) : defaultPort;
    const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : defaultPort;
    return { host, port, isLocal: isLocalHost(host), isSrv: false };
  } catch {
    return { host: defaultHost, port: defaultPort, isLocal: true, isSrv: false };
  }
}

/**
 * @param {'mongo' | 'redis'} service
 * @param {string} platform
 */
export function getNativeServiceCommands(service, platform) {
  if (platform === 'linux') {
    const units = service === 'mongo' ? ['mongod'] : ['redis-server', 'redis'];
    /** @type {Array<{ cmd: string; args: string[]; label: string }>} */
    const cmds = [];
    for (const unit of units) {
      cmds.push({ cmd: 'systemctl', args: ['start', unit], label: `systemctl start ${unit}` });
      // -n prevents blocking indefinitely on an interactive sudo password prompt.
      cmds.push({ cmd: 'sudo', args: ['-n', 'systemctl', 'start', unit], label: `sudo -n systemctl start ${unit}` });
      cmds.push({ cmd: 'service', args: [unit, 'start'], label: `service ${unit} start` });
      cmds.push({ cmd: 'sudo', args: ['-n', 'service', unit, 'start'], label: `sudo -n service ${unit} start` });
    }
    return cmds;
  }
  if (platform === 'darwin') {
    const formulas =
      service === 'mongo' ? ['mongodb-community', 'mongodb/brew/mongodb-community'] : ['redis'];
    return formulas.map((formula) => ({
      cmd: 'brew',
      args: ['services', 'start', formula],
      label: `brew services start ${formula}`,
    }));
  }
  if (platform === 'win32') {
    const names = service === 'mongo' ? ['MongoDB'] : ['Redis', 'Memurai'];
    return names.map((name) => ({
      cmd: 'net',
      args: ['start', name],
      label: `net start ${name}`,
    }));
  }
  return [];
}

/**
 * @param {'mongo' | 'redis'} service
 * @param {string} platform
 * @param {{ host: string; port: number }} endpoint
 * @param {string} mongoDataDir
 */
export function getDirectBinaryCandidate(service, platform, endpoint, mongoDataDir) {
  const bindHost = endpoint.host.includes(':') ? '::1' : '127.0.0.1';
  if (service === 'mongo') {
    return {
      cmd: platform === 'win32' ? 'mongod.exe' : 'mongod',
      args: ['--dbpath', mongoDataDir, '--port', String(endpoint.port), '--bind_ip', bindHost],
    };
  }
  return {
    cmd: platform === 'win32' ? 'redis-server.exe' : 'redis-server',
    args: ['--port', String(endpoint.port), '--bind', bindHost],
  };
}

function checkNodeVersion() {
  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(major) || major < 20) {
    throw new Error(`Node.js 20+ is required (found ${process.versions.node}).`);
  }
}

function ensureEnvFile() {
  if (!fs.existsSync(ENV_PATH) && fs.existsSync(ENV_EXAMPLE_PATH)) {
    fs.copyFileSync(ENV_EXAMPLE_PATH, ENV_PATH);
    log('Created .env from .env.example (add any LLM API keys/models you want to enable).');
  }
}

function loadConfig() {
  const fileVars = fs.existsSync(ENV_PATH) ? parseEnvFile(fs.readFileSync(ENV_PATH, 'utf8')) : {};
  return {
    mongoUri: process.env.MONGODB_URI || fileVars.MONGODB_URI || DEFAULT_MONGO_URI,
    redisUrl: process.env.REDIS_URL || fileVars.REDIS_URL || DEFAULT_REDIS_URL,
  };
}

/** @param {string} cmd */
function hasCommand(cmd) {
  const checker = IS_WIN ? 'where' : 'which';
  const res = spawnSync(checker, [cmd], { stdio: 'ignore', timeout: 3000 });
  return res.status === 0;
}

/**
 * @param {string} host
 * @param {number} port
 * @param {number} timeoutMs
 */
function isPortOpen(host, port, timeoutMs = 800) {
  const probeHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: probeHost, port });
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/**
 * @param {string} host
 * @param {number} port
 * @param {number} maxWaitMs
 */
async function waitForPort(host, port, maxWaitMs) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (await isPortOpen(host, port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {boolean} inherit
 */
function runSync(cmd, args, inherit = false) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: inherit ? 'inherit' : 'ignore',
    shell: IS_WIN && cmd.endsWith('.cmd'),
    timeout: inherit ? undefined : 15000,
  });
  return res.status === 0;
}

/** @returns {{ cmd: string; prefix: string[] } | null} */
function detectDockerCompose() {
  if (!hasCommand('docker')) return null;
  if (!runSync('docker', ['info'])) return null;
  if (runSync('docker', ['compose', 'version'])) {
    return { cmd: 'docker', prefix: ['compose'] };
  }
  if (hasCommand('docker-compose') && runSync('docker-compose', ['version'])) {
    return { cmd: 'docker-compose', prefix: [] };
  }
  return null;
}

/** @param {import('node:child_process').ChildProcess} child */
function terminateChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (IS_WIN && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  child.kill('SIGTERM');
}

/**
 * @param {'mongo' | 'redis'} service
 * @param {{ host: string; port: number; isLocal: boolean; isSrv: boolean }} endpoint
 * @param {boolean} required
 * @param {Array<{ child: import('node:child_process').ChildProcess; label: string }>} spawned
 */
async function ensureService(service, endpoint, required, spawned) {
  const name = service === 'mongo' ? 'MongoDB' : 'Redis';
  const defaultPort = service === 'mongo' ? 27017 : 6379;

  if (!endpoint.isLocal) {
    log(`${name} points to a remote host; skipping local startup.`);
    return true;
  }

  if (await isPortOpen(endpoint.host, endpoint.port)) {
    log(`${name} is already running on ${endpoint.host}:${endpoint.port}.`);
    return true;
  }

  log(`${name} is not running on ${endpoint.host}:${endpoint.port}. Trying native start...`);

  for (const candidate of getNativeServiceCommands(service, process.platform)) {
    if (!hasCommand(candidate.cmd)) continue;
    runSync(candidate.cmd, candidate.args, false);
    if (await waitForPort(endpoint.host, endpoint.port, 6000)) {
      log(`Started ${name} via "${candidate.label}".`);
      return true;
    }
  }

  const direct = getDirectBinaryCandidate(service, process.platform, endpoint, MONGO_DATA_DIR);
  if (hasCommand(direct.cmd)) {
    if (service === 'mongo') fs.mkdirSync(MONGO_DATA_DIR, { recursive: true });
    log(`Spawning ${direct.cmd} directly...`);
    const child = spawn(direct.cmd, direct.args, {
      cwd: ROOT_DIR,
      stdio: 'ignore',
    });
    child.once('error', (err) => warn(`Failed to spawn ${direct.cmd}: ${err.message}`));
    spawned.push({ child, label: direct.cmd });
    if (await waitForPort(endpoint.host, endpoint.port, 15000)) {
      log(`Started ${name} directly via ${direct.cmd}.`);
      return true;
    }
    terminateChild(child);
  }

  log(`Native ${name} unavailable. Trying Docker Compose fallback...`);
  const compose = detectDockerCompose();
  if (compose) {
    if (endpoint.port !== defaultPort) {
      warn(`${name} is configured on port ${endpoint.port}, but docker-compose.yml exposes ${defaultPort}.`);
    }
    const ok = runSync(compose.cmd, [...compose.prefix, 'up', '-d', service], true);
    if (ok && (await waitForPort(endpoint.host, endpoint.port, 30000))) {
      log(`Started ${name} via Docker Compose.`);
      return true;
    }
  } else {
    warn('Docker daemon is not running or Docker is not installed.');
  }

  const hint =
    service === 'mongo'
      ? 'Install/start MongoDB locally or start Docker Desktop and retry.'
      : 'Continuing without Redis (backend runs fail-open).';
  if (required) {
    throw new Error(`${name} could not be started on ${endpoint.host}:${endpoint.port}. ${hint}`);
  }
  warn(`${name} could not be started on ${endpoint.host}:${endpoint.port}. ${hint}`);
  return false;
}

async function main() {
  process.chdir(ROOT_DIR);
  checkNodeVersion();
  ensureEnvFile();

  if (!fs.existsSync(NODE_MODULES_PATH)) {
    log('node_modules not found. Running npm install...');
    if (!runSync(NPM_BIN, ['install'], true)) {
      throw new Error('npm install failed.');
    }
  }

  const config = loadConfig();
  const mongoEndpoint = parseServiceEndpoint(config.mongoUri, 'mongo');
  const redisEndpoint = parseServiceEndpoint(config.redisUrl, 'redis');

  /** @type {Array<{ child: import('node:child_process').ChildProcess; label: string }>} */
  const spawned = [];
  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`Received ${signal}. Stopping processes started by this script...`);
    for (let i = spawned.length - 1; i >= 0; i -= 1) {
      terminateChild(spawned[i].child);
    }
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  try {
    await ensureService('mongo', mongoEndpoint, true, spawned);
    await ensureService('redis', redisEndpoint, false, spawned);

    log('Seeding database (idempotent)...');
    if (!runSync(NPM_BIN, ['run', 'seed'], true)) {
      throw new Error('Database seeding failed.');
    }

    log('Starting backend (:5000) and frontend (:5173)...');
    const devChild = spawn(NPM_BIN, ['run', 'dev'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      shell: IS_WIN,
    });
    spawned.push({ child: devChild, label: 'npm run dev' });

    const exitCode = await new Promise((resolve) => {
      devChild.once('error', (err) => {
        console.error(`[start] ERROR: Failed to start dev servers: ${err.message}`);
        resolve(1);
      });
      devChild.once('exit', (code) => resolve(code ?? 0));
    });

    const wasShuttingDown = shuttingDown;
    shutdown('EXIT');
    process.exitCode = wasShuttingDown ? 0 : exitCode;
  } catch (err) {
    shutdown('ERROR');
    throw err;
  }
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[start] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
