/**
 * 공식 플러그인이 옆 폴더를 가져오면, 설치·배포용 폴더 안으로 옮겨 혼자 열리게 한다.
 */
import fs from 'node:fs';
import path from 'node:path';

const SOURCE_RE = /\.(?:js|jsx|mjs|cjs)$/i;
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g;

/**
 * @param {string} dir
 * @returns {string[]}
 */
function listSourceFiles(dir) {
  /** @type {string[]} */
  const files = [];
  if (!fs.existsSync(dir)) return files;
  const walk = (current) => {
    for (const name of fs.readdirSync(current)) {
      if (name.startsWith('.')) continue;
      const full = path.join(current, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      if (SOURCE_RE.test(name)) files.push(full);
    }
  };
  walk(dir);
  return files;
}

/**
 * @param {string} fileText
 * @returns {string[]}
 */
function importPaths(fileText) {
  const found = [];
  IMPORT_RE.lastIndex = 0;
  let match = IMPORT_RE.exec(fileText);
  while (match) {
    found.push(match[1]);
    match = IMPORT_RE.exec(fileText);
  }
  return found;
}

/**
 * @param {string} name
 * @param {string[]} searchRoots
 * @returns {string | null}
 */
function findSiblingDir(name, searchRoots) {
  if (!name || name === '.' || name === '..') return null;
  for (const root of searchRoots) {
    const candidate = path.join(root, name);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      // 다음 후보를 본다.
    }
  }
  return null;
}

/**
 * @param {string} fromDir
 * @param {string} target
 */
function relativeImport(fromDir, target) {
  let relative = path.relative(fromDir, target).replace(/\\/g, '/');
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return relative;
}

/**
 * 플러그인 폴더 밖으로 나가는 상대 경로를 폴더 안 복사본으로 바꾼다.
 * @param {string} pluginDir
 * @param {string[]} searchRoots
 */
export function materializePluginFolder(pluginDir, searchRoots) {
  const root = path.resolve(pluginDir);
  const roots = searchRoots.map((item) => path.resolve(item));
  for (let pass = 0; pass < 8; pass += 1) {
    let copied = false;
    for (const file of listSourceFiles(root)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const spec of importPaths(text)) {
        const resolved = path.resolve(path.dirname(file), spec);
        if (resolved === root || resolved.startsWith(root + path.sep)) continue;
        const sibling = spec.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.' && part !== '..')[0];
        const source = findSiblingDir(sibling, roots);
        if (!source) continue;
        const dest = path.join(root, sibling);
        if (!fs.existsSync(dest)) {
          fs.cpSync(source, dest, { recursive: true });
          copied = true;
        }
      }
    }

    let rewritten = false;
    for (const file of listSourceFiles(root)) {
      const original = fs.readFileSync(file, 'utf8');
      IMPORT_RE.lastIndex = 0;
      const next = original.replace(IMPORT_RE, (full, spec) => {
        const resolved = path.resolve(path.dirname(file), spec);
        if (resolved === root || resolved.startsWith(root + path.sep)) return full;
        const parts = spec.replace(/\\/g, '/').split('/').filter(Boolean);
        const sibling = parts.find((part) => part !== '.' && part !== '..');
        if (!sibling) return full;
        const local = path.join(root, sibling);
        if (!fs.existsSync(local)) return full;
        const rest = parts.slice(parts.indexOf(sibling) + 1);
        const target = rest.length > 0 ? path.join(local, ...rest) : local;
        return full.replace(spec, relativeImport(path.dirname(file), target));
      });
      if (next !== original) {
        fs.writeFileSync(file, next, 'utf8');
        rewritten = true;
      }
    }
    if (!copied && !rewritten) return;
  }
}
