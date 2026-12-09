// Owned, bounded dependency downloads only. Never persist project outputs,
// npm configuration/logs, credentials, Gradle home, signing or Android state.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, release as osRelease } from 'node:os';
import { pathToFileURL } from 'node:url';

const maxKiB = 2 * 1024 * 1024;
const maxAgeMs = 14 * 24 * 60 * 60 * 1000;

function ownedDirectory(path, { create = false, privateMode = true } = {}) {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() ||
      (stat.mode & (privateMode ? 0o077 : 0o022))) throw new Error('Unsafe cache directory');
  return stat;
}

function readOwnedFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.uid !== process.getuid() ||
      (stat.mode & 0o077) || stat.size > 4096) throw new Error('Unsafe cache metadata');
  return readFileSync(path, 'utf8');
}

function rootFor(home, create) {
  let path = realpathSync(home);
  for (const component of ['Library', 'Caches', 'aura-local-ci', 'dependencies-v1']) {
    path = join(path, component);
    ownedDirectory(path, { create, privateMode: component.startsWith('aura-') || component === 'dependencies-v1' });
  }
  return path;
}

function removeData(root) {
  const data = join(root, 'data');
  try { ownedDirectory(data); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error; // Never follow or delete an unexpected symlink or foreign directory.
  }
  rmSync(data, { recursive: true, force: false });
}

function sizeKiB(data) {
  const value = Number(execFileSync('du', ['-sk', data], { encoding: 'utf8', timeout: 15_000 }).split(/\s+/)[0]);
  if (!Number.isFinite(value)) throw new Error('Cache size unavailable');
  return value;
}

export function prepareCache(home, owner, key, now = Date.now()) {
  const root = rootFor(home, true);
  const lock = join(root, 'lock');
  try { mkdirSync(lock, { mode: 0o700 }); } catch (error) {
    if (error.code === 'EEXIST') return null; // No waiting or stealing another run's lock.
    throw error;
  }
  try {
    writeFileSync(join(lock, 'owner'), owner, { mode: 0o600, flag: 'wx' });
    const data = join(root, 'data');
    let hit = false;
    try {
      ownedDirectory(data);
      const meta = JSON.parse(readOwnedFile(join(data, 'identity.json')));
      hit = meta.key === key && Number.isFinite(meta.created) &&
        now >= meta.created && now - meta.created <= maxAgeMs && sizeKiB(data) <= maxKiB;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!hit) {
      removeData(root);
      ownedDirectory(data, { create: true });
      writeFileSync(join(data, 'identity.json'), JSON.stringify({ key, created: now }), { mode: 0o600, flag: 'wx' });
    }
    for (const child of ['npm-cacache', 'browsers']) ownedDirectory(join(data, child), { create: true });
    return { data, hit };
  } catch (error) {
    // This invocation exclusively created the lock. Never remove another lock.
    rmSync(lock, { recursive: true, force: false });
    throw error;
  }
}

export function releaseCache(home, owner, success) {
  const root = rootFor(home, false);
  const lock = join(root, 'lock');
  ownedDirectory(lock);
  if (readOwnedFile(join(lock, 'owner')) !== owner) throw new Error('Cache lock ownership mismatch');
  try {
    const data = join(root, 'data');
    ownedDirectory(data);
    if (!success || sizeKiB(data) > maxKiB) removeData(root);
  } finally {
    rmSync(lock, { recursive: true, force: false });
  }
}

export function isPublicLockedRegistry(lock) {
  if (lock?.lockfileVersion !== 3 || !lock.packages || typeof lock.packages !== 'object') return false;
  return Object.values(lock.packages).every(entry => {
    if (!entry.resolved) return !entry.link;
    try {
      const url = new URL(entry.resolved);
      return url.origin === 'https://registry.npmjs.org' && !url.username && !url.password &&
        !url.search && !url.hash && typeof entry.integrity === 'string' && /^sha(?:1|256|384|512)-/.test(entry.integrity);
    } catch { return false; }
  });
}

function main() {
  const [mode, scratch, result] = process.argv.slice(2);
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return;
  const owner = realpathSync(scratch);
  const home = homedir();
  try {
    if (mode === 'prepare') {
      const lockfile = readFileSync('package-lock.json');
      if (!isPublicLockedRegistry(JSON.parse(lockfile))) throw new Error('Cache requires public integrity-locked dependencies');
      const key = createHash('sha256').update(lockfile)
        .update(process.version).update(process.arch).update(osRelease()).digest('hex');
      const cache = prepareCache(home, owner, key);
      if (cache) {
        console.error('AURA_MAC_CACHE ' + (cache.hit ? 'HIT' : 'MISS'));
        console.log(cache.data);
      } else console.error('AURA_MAC_CACHE BUSY_COLD_FALLBACK');
    } else if (mode === 'release') {
      releaseCache(home, owner, result === '0');
    } else throw new Error('Unknown cache mode');
  } catch {
    // Cache is optional. Do not expose host paths/metadata or weaken any gate.
    console.error('AURA_MAC_CACHE UNAVAILABLE_COLD_FALLBACK');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
