// Removes from a hoisted node_modules every package the given workspace app cannot reach.
//
//   node prune-unreachable.mjs <repo root> <app folder>
//
// The shared lockfile resolves the optional peers of drizzle-orm once for the whole monorepo, so a
// locked install of the API also brings Expo and React Native. This keeps the locked versions and
// drops that weight. Reachable: dependencies, installed optionalDependencies and required peers,
// followed with Node's own lookup. An optional peer counts only if another package declares it.
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = realpathSync(resolve(process.argv[2]));
const app = join(root, process.argv[3]);
const readManifest = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

function find(name, from) {
  for (let dir = from; dir.startsWith(root); dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
  }
  return null;
}

const reachable = new Set();
const queue = [realpathSync(app)];
while (queue.length > 0) {
  const dir = queue.pop();
  if (reachable.has(dir)) continue;
  reachable.add(dir);
  const { dependencies = {}, optionalDependencies = {}, peerDependencies = {}, peerDependenciesMeta = {} } = readManifest(dir);
  const peers = Object.keys(peerDependencies).filter((name) => !peerDependenciesMeta[name]?.optional);
  for (const name of new Set([...Object.keys(dependencies), ...Object.keys(optionalDependencies), ...peers])) {
    const found = find(name, dir);
    if (found) queue.push(found);
    else if (name in dependencies && !(name in optionalDependencies)) {
      throw new Error(`${name}, required by ${dir}, is not installed`);
    }
  }
}

/** Keeps a package that is reachable or that holds a reachable one in its own node_modules. */
function prune(modules) {
  if (!existsSync(modules)) return 0;
  let removed = 0;
  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    const path = join(modules, entry.name);
    if (entry.isSymbolicLink()) continue; // workspace packages
    if (entry.name.startsWith('.')) rmSync(path, { recursive: true }); // .bin and the pnpm state
    else if (entry.name.startsWith('@') && !existsSync(join(path, 'package.json'))) {
      for (const scoped of readdirSync(path)) removed += pruneOne(join(path, scoped));
      if (readdirSync(path).length === 0) rmSync(path, { recursive: true });
    } else removed += pruneOne(path);
  }
  return removed;
}

function pruneOne(path) {
  if ([...reachable].some((dir) => dir === path || dir.startsWith(`${path}/`))) return prune(join(path, 'node_modules'));
  rmSync(path, { recursive: true });
  return 1;
}

const removed = prune(join(root, 'node_modules'));
console.log(`kept ${reachable.size} packages, removed ${removed}`);
