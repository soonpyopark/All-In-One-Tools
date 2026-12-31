/**
 * 플러그인 폴더 목록·개발 안내 복사.
 * Electron 없이 목록만 확인할 수 있게 호스트와 분리한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getAppContext, statePath } from '../context.js';

export const PLUGIN_API_VERSION = 1;
export const PLUGIN_GUIDE_NAME = '플러그인-개발안내.md';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const BUILTIN_IDS = new Set([
  'home',
  'launcher',
  'capture',
  'cleanup',
  'pdf-dedup',
  'pdf-ocr',
  'pdf-compress',
  'excel-compare',
  'excel-merge',
  'hwp-merge',
  'rename',
  'convert',
  'merge-gifs',
  'qr',
  'adjust',
  'dashcam',
  'date-calc',
  'clock',
  'subnet',
  'windows-system',
]);

export function pluginsDir() {
  return statePath('plugins');
}

export function pluginDataDir(pluginId) {
  return statePath('plugin-data', pluginId);
}

export function isPluginId(pluginId) {
  return ID_RE.test(String(pluginId ?? ''));
}

function sdkDir() {
  return path.join(getAppContext().projectRoot, 'plugin-sdk');
}

function copyDirIfMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return;
  fs.cpSync(from, to, { recursive: true });
}

/** 플러그인 폴더와 개발 안내·예제를 준비한다. 사용자 플러그인은 덮어쓰지 않는다. */
export function ensurePluginWorkspace() {
  const root = pluginsDir();
  fs.mkdirSync(root, { recursive: true });
  const sdk = sdkDir();
  const guideSrc = path.join(sdk, PLUGIN_GUIDE_NAME);
  const guideDest = path.join(root, PLUGIN_GUIDE_NAME);
  if (fs.existsSync(guideSrc)) fs.copyFileSync(guideSrc, guideDest);
  copyDirIfMissing(path.join(sdk, 'sample-adder'), path.join(root, 'sample-adder'));
  copyDirIfMissing(path.join(sdk, 'template'), path.join(root, '_template'));
}

/**
 * @param {string} pluginId
 * @returns {string | null}
 */
export function pluginRoot(pluginId) {
  if (!isPluginId(pluginId)) return null;
  const root = path.resolve(pluginsDir(), pluginId);
  const base = path.resolve(pluginsDir());
  if (root !== base && !root.startsWith(base + path.sep)) return null;
  return root;
}

function readJsonFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('plugin.json 을 읽을 수 없습니다.');
  }
}

/**
 * @param {unknown} raw
 * @param {string} folderId
 */
export function normalizeManifest(raw, folderId) {
  const src = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : folderId;
  if (id !== folderId) throw new Error('plugin.json 의 id 는 폴더 이름과 같아야 합니다.');
  if (!ID_RE.test(id) || BUILTIN_IDS.has(id) || id.startsWith('plugin-')) {
    throw new Error('플러그인 id 는 영문 소문자·숫자·하이픈만 쓰고, 기본 메뉴 이름과 겹치면 안 됩니다.');
  }
  const apiVersion = Number(src.apiVersion ?? PLUGIN_API_VERSION);
  if (apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(`이 앱은 플러그인 API ${PLUGIN_API_VERSION} 만 지원합니다.`);
  }
  const name = typeof src.name === 'string' ? src.name.trim() : '';
  if (!name) throw new Error('plugin.json 에 name 이 필요합니다.');
  return {
    id,
    featureId: `plugin-${id}`,
    name,
    icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim().slice(0, 8) : '🧩',
    description: typeof src.description === 'string' ? src.description.trim() : '',
    version: typeof src.version === 'string' ? src.version.trim() : '1.0.0',
    apiVersion,
  };
}

/** @returns {{ plugins: object[], errors: { id: string, error: string }[], pluginsDir: string, guidePath: string }} */
export function listPlugins() {
  ensurePluginWorkspace();
  const root = pluginsDir();
  /** @type {object[]} */
  const plugins = [];
  /** @type {{ id: string, error: string }[]} */
  const errors = [];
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
      const manifestPath = path.join(dir, 'plugin.json');
      const entryPath = path.join(dir, 'index.html');
      if (!fs.existsSync(manifestPath)) throw new Error('plugin.json 이 없습니다.');
      if (!fs.existsSync(entryPath)) throw new Error('index.html 이 없습니다.');
      const manifest = normalizeManifest(readJsonFile(manifestPath), name);
      plugins.push(manifest);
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
