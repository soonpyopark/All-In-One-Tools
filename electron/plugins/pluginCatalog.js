/**
 * 플러그인 폴더 목록·개발 안내 복사.
 * Electron 없이 목록만 확인할 수 있게 호스트와 분리한다.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';

const require = createRequire(import.meta.url);
import { getAppContext, statePath } from '../context.js';
import { materializePluginFolder } from './pluginMaterialize.js';

const MAX_ZIP_BYTES = 64 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 128 * 1024 * 1024;
const MAX_ZIP_FILES = 2000;

export const PLUGIN_API_VERSION = 1;
export const PLUGIN_GUIDE_NAME = '플러그인-개발안내.md';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
/** 본체에 남는 메뉴 id. 사용자 플러그인이 이 이름을 쓰면 안 된다. */
const CORE_IDS = new Set([
  'home',
  'launcher',
  'capture',
  'cleanup',
  'pdf-ocr',
  'dashcam',
  'clock',
  'windows-system',
  'plugin-manager',
]);

/** 공식 React 플러그인 id. 기존 메뉴 id 를 유지하고, 개발 중에만 처음 한 번 넣는다. */
export const SHIPPED_USER_PLUGIN_IDS = Object.freeze([
  'date-calc',
  'subnet',
  'rename',
  'qr',
  'convert',
  'merge-gifs',
  'adjust',
  'pdf-compress',
  'pdf-dedup',
  'excel-compare',
  'excel-merge',
  'hwp-merge',
  'neis-permission',
  'report-merge',
  'doc-number',
  'kordoc-convert',
  'compare',
  'generate',
  'form',
  'patch',
  'preview',
  'lint',
  'redact',
  'seal',
  'daniel-daegu-education-contacts',
]);

const SHIPPED_USER_PLUGIN_SET = new Set(SHIPPED_USER_PLUGIN_IDS);
/** 마크다운 변환 안으로 합친 공식 플러그인. 예전에 넣어 둔 메뉴만 걷는다. */
const RETIRED_SHIPPED_PLUGIN_IDS = Object.freeze(['batch']);

export function pluginsDir() {
  return statePath('plugins');
}

/** asar 안 경로면 탐색기에서 열 수 있는 unpacked 폴더를 우선한다. */
export function resolveAppFolder(target) {
  const asarSep = `${path.sep}app.asar${path.sep}`;
  if (target.includes(asarSep)) {
    const unpacked = target.replace(asarSep, `${path.sep}app.asar.unpacked${path.sep}`);
    if (fs.existsSync(unpacked)) return unpacked;
  }
  if (target.endsWith(`${path.sep}app.asar`)) {
    const unpacked = `${target}.unpacked`;
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return target;
}

export function shippedPluginsDir() {
  return resolveAppFolder(path.join(getAppContext().projectRoot, 'shipped-plugins'));
}

/** @param {string} pluginId */
export function isShippedUserPluginId(pluginId) {
  return SHIPPED_USER_PLUGIN_SET.has(String(pluginId ?? ''));
}

export function pluginDataDir(pluginId) {
  return statePath('plugin-data', pluginId);
}

export function isPluginId(pluginId) {
  return ID_RE.test(String(pluginId ?? ''));
}

function sdkDir() {
  return resolveAppFolder(path.join(getAppContext().projectRoot, 'plugin-sdk'));
}

/** Electron 은 asar 를 가상 경로로 보여 주므로, unpack 된 실제 파일은 original-fs 로 읽는다. */
function diskFs() {
  if (process.versions?.electron) {
    try {
      return require('original-fs');
    } catch {
      return fs;
    }
  }
  return fs;
}

/** @param {string} filePath */
function isReadableFile(filePath) {
  if (!filePath) return false;
  const disk = diskFs();
  try {
    if (disk.existsSync(filePath) && disk.statSync(filePath).isFile()) {
      disk.accessSync(filePath, disk.constants.R_OK);
      return true;
    }
  } catch {
    // asar 가상 경로는 original-fs 로 읽지 못할 수 있다.
  }
  try {
    return fs.statSync(filePath).isFile() && fs.readFileSync(filePath).length > 0;
  } catch {
    return false;
  }
}

/** @returns {string[]} */
function listDirNames(dir) {
  if (!dir) return [];
  const disk = diskFs();
  try {
    if (disk.existsSync(dir)) return disk.readdirSync(dir);
  } catch {
    // 실제 폴더 목록을 못 읽으면 Electron fs 로 다시 본다.
  }
  try {
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  } catch {
    return [];
  }
}

function unpackedPluginSdkDir() {
  const resources = process.resourcesPath;
  if (!resources) return '';
  const unpacked = path.join(resources, 'app.asar.unpacked', 'plugin-sdk');
  return diskFs().existsSync(unpacked) ? unpacked : '';
}

/**
 * 개발 안내 원본을 찾는다.
 * 설치본 unpack 과정에서 한글 파일명이 깨져도 실제 md 파일이나 asar 원본을 쓴다.
 */
function findPluginGuideSource() {
  const unpackedSdk = unpackedPluginSdkDir();
  const named = [
    unpackedSdk ? path.join(unpackedSdk, PLUGIN_GUIDE_NAME) : '',
    path.join(getAppContext().projectRoot, 'plugin-sdk', PLUGIN_GUIDE_NAME),
    path.join(sdkDir(), PLUGIN_GUIDE_NAME),
  ];
  for (const candidate of named) {
    if (isReadableFile(candidate)) return candidate;
  }
  for (const dir of [unpackedSdk, sdkDir()]) {
    const fallback = listDirNames(dir).find((name) => name.toLowerCase().endsWith('.md'));
    if (!fallback) continue;
    const candidate = path.join(dir, fallback);
    if (isReadableFile(candidate)) return candidate;
  }
  return '';
}

/** @param {string} src @param {string} dest */
function copyGuideFile(src, dest) {
  try {
    diskFs().copyFileSync(src, dest);
  } catch {
    fs.copyFileSync(src, dest);
  }
}

function copyDirIfMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return;
  fs.cpSync(from, to, { recursive: true });
}

/** 플러그인 폴더와 개발 안내·템플릿을 준비한다. 사용자 플러그인은 덮어쓰지 않는다. */
export function ensurePluginWorkspace() {
  const root = pluginsDir();
  fs.mkdirSync(root, { recursive: true });
  const sdk = sdkDir();
  const guideSrc = findPluginGuideSource();
  const guideDest = path.join(root, PLUGIN_GUIDE_NAME);
  if (guideSrc) {
    try {
      copyGuideFile(guideSrc, guideDest);
    } catch {
      // 개발 안내를 복사하지 못해도 플러그인 목록은 연다.
    }
  }
  syncPluginTemplate(sdk, root);
  if (getAppContext().isDev) seedShippedUserPlugins(root);
  repairInstalledOfficialPlugins(root);
  retireMergedShippedPlugins(root);
}

/** 공식으로 넣어 둔 일괄 변환 폴더만 지운다. 이름이나 개발자를 바꾼 폴더는 그대로 둔다. */
function retireMergedShippedPlugins(root) {
  for (const id of RETIRED_SHIPPED_PLUGIN_IDS) {
    const dir = path.join(root, id);
    const manifestPath = path.join(dir, 'plugin.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const raw = readJsonFile(manifestPath);
      if (raw?.id === id && raw?.author === 'daniel' && raw?.name === '일괄 변환') {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // 걷어내지 못해도 나머지 플러그인 목록은 계속 읽는다.
    }
  }
}

/** 시작용 템플릿이 없거나 예전 HTML 템플릿이면 React 템플릿으로 맞춘다. */
function syncPluginTemplate(sdk, root) {
  const templateSrc = path.join(sdk, 'template');
  const templateDest = path.join(root, '_template');
  if (!fs.existsSync(templateSrc)) return;
  let needsRefresh = !fs.existsSync(path.join(templateDest, 'plugin.json'));
  if (!needsRefresh) {
    try {
      const current = readJsonFile(path.join(templateDest, 'plugin.json'));
      needsRefresh =
        current.runtime !== 'react' ||
        current.author !== 'daniel' ||
        !fs.existsSync(path.join(templateDest, 'MyToolPage.jsx'));
    } catch {
      needsRefresh = true;
    }
  }
  if (!needsRefresh) return;
  try {
    fs.rmSync(templateDest, { recursive: true, force: true });
    fs.cpSync(templateSrc, templateDest, { recursive: true });
  } catch {
    // 템플릿 갱신이 실패해도 플러그인 목록은 계속 읽는다.
    copyDirIfMissing(templateSrc, templateDest);
  }
}

/** 공식 사용자 플러그인을 id 별로 한 번만 넣는다. 지운 뒤에는 다시 넣지 않는다. */
function seedShippedUserPlugins(root) {
  const marker = path.join(root, '.seeded-shipped-plugins');
  const seeded = new Set(
    fs.existsSync(marker)
      ? fs
          .readFileSync(marker, 'utf8')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [],
  );
  const srcRoot = shippedPluginsDir();
  let changed = !fs.existsSync(marker);
  for (const id of SHIPPED_USER_PLUGIN_IDS) {
    if (seeded.has(id)) continue;
    const from = path.join(srcRoot, id);
    const to = path.join(root, id);
    if (fs.existsSync(from) && !fs.existsSync(to)) {
      fs.cpSync(from, to, { recursive: true });
      materializePluginFolder(to, [srcRoot]);
    }
    seeded.add(id);
    changed = true;
  }
  if (changed) fs.writeFileSync(marker, `${[...seeded].join('\n')}\n`, 'utf8');
}

/** 이미 들어 있는 공식 플러그인이 옆 폴더를 가져오면 그 폴더 안으로 옮긴다. */
function repairInstalledOfficialPlugins(root) {
  const searchRoots = [root, shippedPluginsDir()];
  for (const id of SHIPPED_USER_PLUGIN_IDS) {
    const dir = path.join(root, id);
    if (!fs.existsSync(path.join(dir, 'plugin.json'))) continue;
    try {
      materializePluginFolder(dir, searchRoots);
    } catch {
      // 한 플러그인을 고치지 못해도 나머지 목록은 계속 읽는다.
    }
  }
}

/**
 * @param {string} pluginId
 * @returns {string | null}
 */
export function pluginRoot(pluginId) {
  if (!isPluginId(pluginId)) return null;
  const userRoot = path.resolve(pluginsDir(), pluginId);
  const userBase = path.resolve(pluginsDir());
  if (userRoot.startsWith(userBase + path.sep) && fs.existsSync(path.join(userRoot, 'plugin.json'))) {
    return userRoot;
  }
  return null;
}

function readJsonFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('plugin.json 을 읽을 수 없습니다.');
  }
}

function normalizePermissions(raw) {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(['files', 'rename', 'qr', 'pdf', 'pdf-dedup', 'ocr', 'excel', 'hwp', 'convert']);
  return [...new Set(raw.map((item) => String(item ?? '').trim()).filter((item) => allowed.has(item)))];
}

/**
 * @param {unknown} raw
 * @param {string} folderId
 * @param {'user'} [source]
 */
export function normalizeManifest(raw, folderId, source = 'user') {
  const src = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : folderId;
  if (id !== folderId) throw new Error('plugin.json 의 id 는 폴더 이름과 같아야 합니다.');
  if (!ID_RE.test(id) || id.startsWith('plugin-')) {
    throw new Error('플러그인 id 는 영문 소문자·숫자·하이픈만 쓰고, plugin- 으로 시작하면 안 됩니다.');
  }
  if (CORE_IDS.has(id)) {
    throw new Error('플러그인 id 는 본체 메뉴 이름과 겹치면 안 됩니다.');
  }
  const apiVersion = Number(src.apiVersion ?? PLUGIN_API_VERSION);
  if (apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(`이 앱은 플러그인 API ${PLUGIN_API_VERSION} 만 지원합니다.`);
  }
  const name = typeof src.name === 'string' ? src.name.trim() : '';
  if (!name) throw new Error('plugin.json 에 name 이 필요합니다.');
  const platforms = Array.isArray(src.platforms)
    ? src.platforms.map((item) => String(item ?? '').trim()).filter(Boolean)
    : [];
  const color = Array.isArray(src.color) && src.color.length >= 2
    ? [String(src.color[0] || '#a78bfa'), String(src.color[1] || '#7c3aed')]
    : ['#a78bfa', '#7c3aed'];
  const runtimeRaw = typeof src.runtime === 'string' ? src.runtime.trim() : '';
  const runtime = runtimeRaw === 'react' ? 'react' : 'html';
  const entry = typeof src.entry === 'string' && src.entry.trim() ? src.entry.trim() : '';
  if (runtime === 'react' && (!entry || entry.includes('..') || entry.includes('/') || entry.includes('\\') || !/\.(jsx|js)$/.test(entry))) {
    throw new Error('React 플러그인에는 폴더 안의 entry 파일 이름이 필요합니다.');
  }
  return {
    id,
    featureId: SHIPPED_USER_PLUGIN_SET.has(id) ? id : `plugin-${id}`,
    name,
    author: typeof src.author === 'string' ? src.author.trim().slice(0, 80) : '',
    icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim().slice(0, 8) : '🧩',
    description: typeof src.description === 'string' ? src.description.trim() : '',
    version: typeof src.version === 'string' ? src.version.trim() : '1.0.0',
    apiVersion,
    permissions: normalizePermissions(src.permissions),
    platforms,
    color,
    runtime,
    entry: runtime === 'react' ? entry : '',
    source,
    bundled: false,
  };
}

function readPluginDir(dir, folderId, source) {
  const manifestPath = path.join(dir, 'plugin.json');
  const entryPath = path.join(dir, 'index.html');
  if (!fs.existsSync(manifestPath)) throw new Error('plugin.json 이 없습니다.');
  const manifest = normalizeManifest(readJsonFile(manifestPath), folderId, source);
  if (manifest.runtime === 'react') {
    if (!fs.existsSync(path.join(dir, manifest.entry))) {
      throw new Error(`React 화면 파일(${manifest.entry})이 없습니다.`);
    }
    return manifest;
  }
  if (!fs.existsSync(entryPath)) throw new Error('index.html 이 없습니다.');
  return manifest;
}

/** @returns {{ plugins: object[], errors: { id: string, error: string }[], pluginsDir: string, guidePath: string }} */
export function listPlugins() {
  ensurePluginWorkspace();
  const root = pluginsDir();
  /** @type {object[]} */
  const plugins = [];
  /** @type {{ id: string, error: string }[]} */
  const errors = installDroppedPluginZips();

  for (const name of fs.readdirSync(root)) {
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const dir = path.join(root, name);
    let st;
    try {
      st = fs.statSync(dir);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    try {
      if (!ID_RE.test(name)) throw new Error('폴더 이름은 영문 소문자·숫자·하이픈만 사용할 수 있습니다.');
      plugins.push(readPluginDir(dir, name, 'user'));
    } catch (err) {
      errors.push({ id: name, error: err instanceof Error ? err.message : String(err) });
    }
  }

  plugins.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
  return {
    plugins,
    errors,
    pluginsDir: root,
    guidePath: path.join(root, PLUGIN_GUIDE_NAME),
  };
}

export function readPluginManifest(pluginId) {
  const root = pluginRoot(pluginId);
  if (!root) return null;
  return normalizeManifest(readJsonFile(path.join(root, 'plugin.json')), pluginId, 'user');
}

/** 앱 안에서 보여 줄 개발 안내 본문. */
export function readPluginGuide() {
  ensurePluginWorkspace();
  const guidePath = path.join(pluginsDir(), PLUGIN_GUIDE_NAME);
  if (!fs.existsSync(guidePath)) throw new Error('개발 안내 파일이 없습니다.');
  return {
    text: fs.readFileSync(guidePath, 'utf8').replace(/^\uFEFF/, ''),
    path: guidePath,
  };
}

function userPluginDest(pluginId) {
  const dest = path.resolve(pluginsDir(), pluginId);
  const base = path.resolve(pluginsDir());
  if (dest !== base && !dest.startsWith(base + path.sep)) {
    throw new Error('플러그인 폴더 경로가 올바르지 않습니다.');
  }
  return dest;
}

/** @param {{ name?: string, author?: string }} plugin */
function pluginLabel(plugin) {
  const name = typeof plugin?.name === 'string' && plugin.name.trim() ? plugin.name.trim() : '이름 없음';
  const author = typeof plugin?.author === 'string' ? plugin.author.trim() : '';
  return author ? `${author} / ${name}` : name;
}

/**
 * 같은 id 의 기존 플러그인을 읽는다. 읽지 못하면 이름만 id 로 둔다.
 * @param {string} pluginId
 */
function readInstalledUserPlugin(pluginId) {
  const dest = userPluginDest(pluginId);
  if (!fs.existsSync(dest)) return null;
  try {
    return readPluginDir(dest, pluginId, 'user');
  } catch {
    return { id: pluginId, name: pluginId, author: '' };
  }
}

/**
 * 이름과 author 가 같으면 같은 플러그인의 새 버전으로 본다.
 * @param {{ name?: string, author?: string }} existing
 * @param {{ name?: string, author?: string }} incoming
 */
function isSamePluginUpdate(existing, incoming) {
  if (String(existing?.name ?? '').trim() !== String(incoming?.name ?? '').trim()) return false;
  const existingAuthor = String(existing?.author ?? '').trim();
  const incomingAuthor = String(incoming?.author ?? '').trim();
  if (existingAuthor && incomingAuthor && existingAuthor !== incomingAuthor) return false;
  return true;
}

/**
 * @param {string} code
 * @param {string} message
 * @param {{ name?: string, author?: string }} existing
 * @param {{ name?: string, author?: string }} incoming
 */
function installConflictError(code, message, existing, incoming) {
  const err = new Error(message);
  err.code = code;
  err.existingName = String(existing?.name ?? '');
  err.incomingName = String(incoming?.name ?? '');
  err.existingAuthor = String(existing?.author ?? '');
  err.incomingAuthor = String(incoming?.author ?? '');
  return err;
}

function assertUserPluginId(pluginId) {
  const id = String(pluginId ?? '').trim();
  if (!ID_RE.test(id) || id.startsWith('plugin-') || id.startsWith('_')) {
    throw new Error('플러그인 id 는 영문 소문자·숫자·하이픈만 사용할 수 있습니다.');
  }
  if (CORE_IDS.has(id)) throw new Error('플러그인 id 는 본체 메뉴 이름과 겹치면 안 됩니다.');
  return id;
}

/**
 * 고른 폴더의 사용자 플러그인을 검사한다.
 * @param {string} sourceDir
 */
export function inspectUserPluginFolder(sourceDir) {
  const resolved = path.resolve(String(sourceDir ?? ''));
  if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('플러그인 폴더를 찾을 수 없습니다.');
  }
  const folderId = path.basename(resolved);
  assertUserPluginId(folderId);
  return readPluginDir(resolved, folderId, 'user');
}

/**
 * 고른 폴더를 사용자 플러그인으로 복사한다.
 * @param {string} sourceDir
 * @param {{ overwrite?: boolean }} [options]
 */
export function installUserPlugin(sourceDir, options = {}) {
  ensurePluginWorkspace();
  const manifest = inspectUserPluginFolder(sourceDir);
  const src = path.resolve(sourceDir);
  const dest = userPluginDest(manifest.id);
  if (src === dest) return manifest;
  const existing = readInstalledUserPlugin(manifest.id);
  if (existing && !isSamePluginUpdate(existing, manifest)) {
    throw installConflictError(
      'ID_CONFLICT',
      `같은 id 의 다른 플러그인이 이미 있습니다. 기존: ${pluginLabel(existing)}, 새 플러그인: ${pluginLabel(manifest)}. id 를 개발자이름-기능이름 으로 바꿔 다시 설치하세요.`,
      existing,
      manifest,
    );
  }
  if (existing && options.overwrite !== true) {
    throw installConflictError(
      'EXISTS',
      `같은 id 의 플러그인이 이미 있습니다. 기존: ${pluginLabel(existing)}. 새 버전으로 바꿀 수 있습니다.`,
      existing,
      manifest,
    );
  }
  if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true });
  return readPluginDir(dest, manifest.id, 'user');
}

/**
 * 템플릿으로 새 사용자 플러그인 폴더를 만든다.
 * @param {{ id?: string, name?: string }} body
 */
export function createUserPlugin(body = {}) {
  ensurePluginWorkspace();
  const id = assertUserPluginId(body.id);
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : id;
  const dest = userPluginDest(id);
  if (fs.existsSync(dest)) throw new Error('같은 id 의 플러그인이 이미 있습니다.');
  const templateDir = path.join(pluginsDir(), '_template');
  if (!fs.existsSync(templateDir)) throw new Error('플러그인 템플릿이 없습니다.');
  fs.cpSync(templateDir, dest, { recursive: true });
  const manifestPath = path.join(dest, 'plugin.json');
  const current = fs.existsSync(manifestPath) ? readJsonFile(manifestPath) : {};
  const next = {
    ...current,
    id,
    name,
    apiVersion: PLUGIN_API_VERSION,
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return readPluginDir(dest, id, 'user');
}

/**
 * 사용자 플러그인 폴더를 삭제한다.
 * @param {string} pluginId
 */
export function removeUserPlugin(pluginId) {
  const id = assertUserPluginId(pluginId);
  const dest = userPluginDest(id);
  if (!fs.existsSync(dest)) throw new Error('삭제할 플러그인이 없습니다.');
  fs.rmSync(dest, { recursive: true, force: true });
  const dataDir = pluginDataDir(id);
  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
  return { id, removed: true };
}

/** zip 항목 이름이 풀린 폴더 밖으로 나가지 않게 막는다. */
function safeZipRelativePath(name) {
  const normalized = String(name ?? '').replace(/\\/g, '/');
  if (!normalized || normalized.endsWith('/')) return null;
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('zip 안에 허용되지 않는 경로가 있습니다.');
  }
  const parts = normalized.split('/').filter(Boolean);
  if (parts.some((part) => part === '.' || part === '..')) {
    throw new Error('zip 안에 허용되지 않는 경로가 있습니다.');
  }
  if (parts[0] === '__MACOSX') return null;
  return parts.join(path.sep);
}

function extractPluginZip(zipPath) {
  const resolved = path.resolve(String(zipPath ?? ''));
  if (!resolved.toLowerCase().endsWith('.zip') || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('zip 파일을 찾을 수 없습니다.');
  }
  if (fs.statSync(resolved).size > MAX_ZIP_BYTES) {
    throw new Error('zip 파일은 64MB까지 설치할 수 있습니다.');
  }
  let unzipped;
  try {
    unzipped = unzipSync(new Uint8Array(fs.readFileSync(resolved)));
  } catch {
    throw new Error('zip 파일을 열 수 없습니다.');
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alltools-plugin-zip-'));
  let fileCount = 0;
  let totalBytes = 0;
  try {
    for (const [entryName, data] of Object.entries(unzipped)) {
      const relative = safeZipRelativePath(entryName);
      if (!relative) continue;
      fileCount += 1;
      totalBytes += data.byteLength;
      if (fileCount > MAX_ZIP_FILES) throw new Error('zip 안 파일이 너무 많습니다.');
      if (totalBytes > MAX_UNZIPPED_BYTES) throw new Error('zip 을 푼 용량이 너무 큽니다.');
      const dest = path.resolve(tempDir, relative);
      if (dest !== tempDir && !dest.startsWith(tempDir + path.sep)) {
        throw new Error('zip 안에 허용되지 않는 경로가 있습니다.');
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    }
    return tempDir;
  } catch (err) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw err;
  }
}

function findExtractedPluginRoots(extractDir) {
  if (fs.existsSync(path.join(extractDir, 'plugin.json'))) return [extractDir];
  const names = fs.readdirSync(extractDir).filter((name) => name !== '__MACOSX' && !name.startsWith('.'));
  const pluginDirs = names
    .map((name) => path.join(extractDir, name))
    .filter((dir) => fs.existsSync(dir) && fs.statSync(dir).isDirectory() && fs.existsSync(path.join(dir, 'plugin.json')));
  if (pluginDirs.length === 0) {
    throw new Error('zip 안에서 플러그인 폴더를 찾지 못했습니다.');
  }
  return pluginDirs;
}

function materializePluginDir(extractDir, root) {
  const manifest = readJsonFile(path.join(root, 'plugin.json'));
  const id = assertUserPluginId(typeof manifest.id === 'string' && manifest.id.trim() ? manifest.id.trim() : path.basename(root));
  if (path.basename(root) === id) return root;
  if (root !== extractDir) {
    throw new Error('plugin.json 의 id 는 폴더 이름과 같아야 합니다.');
  }
  const named = path.join(extractDir, id);
  fs.mkdirSync(named, { recursive: true });
  for (const name of fs.readdirSync(extractDir)) {
    if (name === id) continue;
    fs.renameSync(path.join(extractDir, name), path.join(named, name));
  }
  return named;
}

/**
 * zip 파일에서 사용자 플러그인을 설치한다.
 * @param {string} zipPath
 * @param {{ overwrite?: boolean }} [options]
 */
export function installUserPluginZip(zipPath, options = {}) {
  ensurePluginWorkspace();
  const tempDir = extractPluginZip(zipPath);
  try {
    const roots = findExtractedPluginRoots(tempDir);
    if (roots.length === 1) {
      return installUserPlugin(materializePluginDir(tempDir, roots[0]), options);
    }
    /** @type {object[]} */
    const installed = [];
    for (const root of roots) {
      installed.push(installUserPlugin(materializePluginDir(tempDir, root), options));
    }
    return { ...installed[0], installed };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/** 사용자 플러그인 폴더에 넣은 zip 을 설치하고, 성공하면 zip 을 지운다. */
export function installDroppedPluginZips() {
  const root = pluginsDir();
  /** @type {{ id: string, error: string }[]} */
  const errors = [];
  if (!fs.existsSync(root)) return errors;
  for (const name of fs.readdirSync(root)) {
    if (!name.toLowerCase().endsWith('.zip') || name.startsWith('.') || name.startsWith('_')) continue;
    const zipPath = path.join(root, name);
    try {
      if (!fs.statSync(zipPath).isFile()) continue;
      installUserPluginZip(zipPath);
      fs.rmSync(zipPath, { force: true });
    } catch (err) {
      errors.push({ id: name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return errors;
}
