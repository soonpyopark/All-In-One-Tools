/**
 * 플러그인 호스트.
 * 공식·사용자 플러그인은 받은 뒤 `data/plugins/<id>/` 에 있으면 메뉴가 생긴다.
 * HTML 플러그인 화면은 앱 API 전체가 아니라 window.alltools 만 호출할 수 있다.
 */
import { BrowserWindow, clipboard, dialog, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  ensurePluginWorkspace,
  pluginDataDir,
  pluginRoot,
  pluginsDir,
} from './pluginCatalog.js';
import { hostMethodPermission, invokeHostPluginApi } from './pluginApi.js';
import { REACT_BUNDLE_NAME, reactBundlePath } from './compileReactPlugin.js';

export { ensurePluginWorkspace, listPlugins, PLUGIN_API_VERSION } from './pluginCatalog.js';

export const PLUGIN_SCHEME = 'alltools-plugin';

const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_BINARY_BYTES = 16 * 1024 * 1024;
const MAX_LIST_FILES = 2000;

/** @type {Map<string, Set<string>>} */
const grantedPaths = new Map();
/** @type {Map<string, Set<string>>} */
const grantedDirs = new Map();
/** @type {Map<string, Set<string>>} */
const ownedJobs = new Map();

const JOB_METHODS = new Set([
  'cleanup.status',
  'cleanup.cancel',
  'ocr.status',
  'ocr.cancel',
  'convert.status',
  'convert.cancel',
  'excelCompare.job',
  'excelMerge.job',
  'hwpMerge.job',
]);

/** 특권 스킴은 app ready 전에 등록해야 한다. */
export function registerPluginScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PLUGIN_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function grantPath(pluginId, filePath) {
  const resolved = path.resolve(filePath);
  let set = grantedPaths.get(pluginId);
  if (!set) {
    set = new Set();
    grantedPaths.set(pluginId, set);
  }
  set.add(resolved);
  try {
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      let dirs = grantedDirs.get(pluginId);
      if (!dirs) {
        dirs = new Set();
        grantedDirs.set(pluginId, dirs);
      }
      dirs.add(resolved);
    }
  } catch {
    /* 아직 없는 저장 경로는 파일로만 기억한다 */
  }
  return resolved;
}

function canAccess(pluginId, filePath) {
  const resolved = path.resolve(filePath);
  const dataRoot = path.resolve(pluginDataDir(pluginId));
  if (resolved === dataRoot || resolved.startsWith(dataRoot + path.sep)) return true;
  if (grantedPaths.get(pluginId)?.has(resolved) === true) return true;
  const dirs = grantedDirs.get(pluginId);
  if (dirs) {
    for (const dir of dirs) {
      if (resolved === dir || resolved.startsWith(dir + path.sep)) return true;
    }
  }
  // 고른 파일과 같은 폴더에 결과를 두는 기본 저장을 허용한다.
  const files = grantedPaths.get(pluginId);
  if (files) {
    for (const file of files) {
      if (path.dirname(file) === resolved) return true;
    }
  }
  return false;
}

function rememberJob(pluginId, value) {
  const id = String(value ?? '').trim();
  if (!id) return;
  let set = ownedJobs.get(pluginId);
  if (!set) {
    set = new Set();
    ownedJobs.set(pluginId, set);
  }
  set.add(id);
}

function collectJobIds(value, out) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectJobIds(item, out);
    return;
  }
  const rec = /** @type {Record<string, unknown>} */ (value);
  for (const key of ['id', 'jobId', 'batchId']) {
    if (typeof rec[key] === 'string' && rec[key]) out.add(rec[key]);
  }
  if (rec.job) collectJobIds(rec.job, out);
  if (rec.jobs) collectJobIds(rec.jobs, out);
  if (rec.batch) collectJobIds(rec.batch, out);
}

function grantResultPaths(pluginId, value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) grantResultPaths(pluginId, item);
    return;
  }
  const rec = /** @type {Record<string, unknown>} */ (value);
  for (const key of ['path', 'filePath', 'outputPath', 'to', 'outputDir']) {
    if (typeof rec[key] === 'string' && rec[key]) grantPath(pluginId, rec[key]);
  }
  if (Array.isArray(rec.files)) {
    for (const item of rec.files) {
      if (typeof item === 'string') grantPath(pluginId, item);
      else grantResultPaths(pluginId, item);
    }
  }
  for (const child of Object.values(rec)) {
    if (child && typeof child === 'object') grantResultPaths(pluginId, child);
  }
}

function assertOwnedJob(pluginId, method, args) {
  if (!JOB_METHODS.has(method)) return;
  const id = String(args?.jobId ?? args?.batchId ?? args?.id ?? '').trim();
  if (!id || ownedJobs.get(pluginId)?.has(id) !== true) {
    throw new Error('이 플러그인이 시작한 작업만 확인할 수 있습니다.');
  }
}

function mimeOf(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js') return 'text/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.json') return 'application/json; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'application/octet-stream';
}

const BRIDGE_TAG = '<script src="./__alltools_bridge.js"></script>';

/** 플러그인 스크립트보다 먼저 window.alltools 가 생기도록 head 맨 앞에 넣는다. */
function injectBridge(html) {
  if (html.includes('__alltools_bridge.js')) return html;
  const headOpen = html.match(/<head[^>]*>/i);
  if (headOpen && headOpen.index != null) {
    const at = headOpen.index + headOpen[0].length;
    return `${html.slice(0, at)}${BRIDGE_TAG}${html.slice(at)}`;
  }
  return `${BRIDGE_TAG}${html}`;
}

function bridgeScript() {
  return `(() => {
  const pending = new Map();
  let seq = 0;
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.source !== 'alltools-host' || !pending.has(data.requestId)) return;
    const item = pending.get(data.requestId);
    pending.delete(data.requestId);
    if (data.ok) item.resolve(data.result);
    else item.reject(new Error(data.error || '플러그인 요청이 실패했습니다.'));
  });
  function call(method, args) {
    const requestId = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve, reject });
      parent.postMessage({ source: 'alltools-plugin', requestId, method, args: args || {} }, '*');
    });
  }
  window.alltools = {
    apiVersion: 1,
    pickFiles: (options) => call('pickFiles', options),
    pickFolder: (options) => call('pickFolder', options),
    listFiles: (folderPath, options) => call('listFiles', { path: folderPath, ...(options || {}) }),
    revealPath: (filePath) => call('revealPath', { path: filePath }),
    readText: (filePath) => call('readText', { path: filePath }),
    writeText: (filePath, text) => call('writeText', { path: filePath, text }),
    saveText: (options) => call('saveText', options),
    readBinary: (filePath) => call('readBinary', { path: filePath }),
    writeBinary: (filePath, base64) => call('writeBinary', { path: filePath, base64 }),
    saveBinary: (options) => call('saveBinary', options),
    clipboardRead: () => call('clipboardRead', {}),
    clipboardWrite: (text) => call('clipboardWrite', { text }),
    dataRead: (name) => call('dataRead', { name }),
    dataWrite: (name, text) => call('dataWrite', { name, text }),
    call: (method, args) => call('hostCall', { method, args: args || {} }),
  };
})();`;
}

function htmlHeaders() {
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy':
      "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'",
  };
}

/** app ready 이후 플러그인 파일을 제공한다. HTML 에는 bridge 를 넣는다. */
export function registerPluginProtocol() {
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      const pluginId = url.hostname;
      const root = pluginRoot(pluginId);
      if (!root) return new Response('unknown plugin', { status: 404 });
      let rel = decodeURIComponent(url.pathname || '/');
      if (rel === '/' || rel === '') rel = '/index.html';
      if (rel === `/${REACT_BUNDLE_NAME}`) {
        const bundlePath = reactBundlePath(pluginId);
        if (!fs.existsSync(bundlePath)) return new Response('not found', { status: 404 });
        return new Response(fs.readFileSync(bundlePath), {
          headers: {
            'content-type': 'text/javascript; charset=utf-8',
            'access-control-allow-origin': '*',
          },
        });
      }
      if (rel === '/__alltools_bridge.js') {
        return new Response(bridgeScript(), {
          headers: {
            'content-type': 'text/javascript; charset=utf-8',
            'content-security-policy': "default-src 'none'",
          },
        });
      }
      const target = path.resolve(root, `.${rel}`);
      if (target !== root && !target.startsWith(root + path.sep)) {
        return new Response('forbidden', { status: 403 });
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return new Response('not found', { status: 404 });
      }
      if (path.extname(target).toLowerCase() === '.html') {
        const html = injectBridge(fs.readFileSync(target, 'utf8'));
        return new Response(html, { headers: htmlHeaders() });
      }
      return new Response(fs.readFileSync(target), {
        headers: { 'content-type': mimeOf(target) },
      });
    } catch (err) {
      return new Response(err instanceof Error ? err.message : 'plugin error', { status: 500 });
    }
  });
}

function dialogParent() {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((win) => !win.isDestroyed());
}

function safeDataName(name) {
  const base = path.basename(String(name ?? '').trim());
  if (!base || base === '.' || base === '..') throw new Error('저장 이름이 올바르지 않습니다.');
  return base;
}

/** @param {unknown} raw */
function sanitizeFilters(raw) {
  if (!Array.isArray(raw)) return undefined;
  /** @type {{ name: string, extensions: string[] }[]} */
  const filters = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 40) : '파일';
    const extensions = Array.isArray(item.extensions)
      ? item.extensions
          .map((ext) => String(ext ?? '').replace(/^\./, '').trim().slice(0, 16))
          .filter((ext) => /^[a-z0-9]+$/i.test(ext))
      : [];
    if (!extensions.length) continue;
    filters.push({ name, extensions });
    if (filters.length >= 8) break;
  }
  return filters.length ? filters : undefined;
}

function assertTextSize(byteLength) {
  if (byteLength > MAX_TEXT_BYTES) {
    throw new Error('파일이 너무 큽니다. 8MB 이하 텍스트만 다룰 수 있습니다.');
  }
}

function assertBinarySize(byteLength) {
  if (byteLength > MAX_BINARY_BYTES) {
    throw new Error('파일이 너무 큽니다. 16MB 이하만 다룰 수 있습니다.');
  }
}

function readTextLimited(filePath) {
  const st = fs.statSync(filePath);
  if (!st.isFile()) throw new Error('파일만 열 수 있습니다.');
  assertTextSize(st.size);
  return fs.readFileSync(filePath, 'utf8');
}

function writeTextLimited(filePath, text) {
  const body = String(text ?? '');
  assertTextSize(Buffer.byteLength(body, 'utf8'));
  fs.writeFileSync(filePath, body, 'utf8');
}

function decodeBase64(raw) {
  const text = String(raw ?? '').replace(/^data:[^;]+;base64,/, '');
  const buf = Buffer.from(text, 'base64');
  assertBinarySize(buf.length);
  return buf;
}

function collectFolderFiles(dir, recursive, out) {
  if (out.length >= MAX_LIST_FILES) return true;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (out.length >= MAX_LIST_FILES) return true;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        if (collectFolderFiles(full, true, out)) return true;
      }
      continue;
    }
    if (!entry.isFile()) continue;
    let size = 0;
    try {
      size = fs.statSync(full).size;
    } catch {
      continue;
    }
    out.push({ path: full, name: entry.name, dir, size });
  }
  return out.length >= MAX_LIST_FILES;
}

/**
 * 플러그인이 요청할 수 있는 동작만 처리한다.
 * @param {string} pluginId
 * @param {string} method
 * @param {Record<string, unknown>} args
 */
export async function invokePluginApi(pluginId, method, args = {}) {
  const root = pluginRoot(pluginId);
  if (!root || !fs.existsSync(path.join(root, 'plugin.json'))) {
    throw new Error('플러그인을 찾을 수 없습니다.');
  }
  const parent = dialogParent();

  if (method === 'pickFiles') {
    const result = await dialog.showOpenDialog(parent, {
      title: typeof args.title === 'string' ? args.title : '파일 선택',
      properties: args.multiple === false ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: sanitizeFilters(args.filters),
    });
    if (result.canceled) return [];
    return result.filePaths.map((filePath) => ({
      path: grantPath(pluginId, filePath),
      name: path.basename(filePath),
    }));
  }

  if (method === 'pickFolder') {
    const result = await dialog.showOpenDialog(parent, {
      title: typeof args.title === 'string' ? args.title : '폴더 선택',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true, path: '' };
    return { canceled: false, path: grantPath(pluginId, result.filePaths[0]) };
  }

  if (method === 'listFiles') {
    const folder = path.resolve(String(args.path ?? ''));
    if (!canAccess(pluginId, folder)) throw new Error('이 폴더는 플러그인이 열 수 없습니다. 먼저 폴더를 선택하세요.');
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error('폴더를 찾을 수 없습니다.');
    /** @type {{ path: string, name: string, dir: string, size: number }[]} */
    const files = [];
    const truncated = collectFolderFiles(folder, args.recursive === true, files);
    return {
      files: files.map((item) => ({ ...item, path: grantPath(pluginId, item.path) })),
      truncated,
    };
  }

  if (method === 'revealPath') {
    const filePath = path.resolve(String(args.path ?? ''));
    if (!canAccess(pluginId, filePath)) throw new Error('이 경로는 플러그인이 열 수 없습니다.');
    shell.showItemInFolder(filePath);
    return { ok: true };
  }

  if (method === 'readText') {
    const filePath = path.resolve(String(args.path ?? ''));
    if (!canAccess(pluginId, filePath)) throw new Error('이 파일은 플러그인이 열 수 없습니다. 먼저 파일 선택으로 고르세요.');
    return readTextLimited(filePath);
  }

  if (method === 'writeText') {
    const filePath = path.resolve(String(args.path ?? ''));
    if (!canAccess(pluginId, filePath)) throw new Error('이 파일은 플러그인이 저장할 수 없습니다.');
    writeTextLimited(filePath, args.text);
    return { ok: true, path: filePath };
  }

  if (method === 'saveText') {
    const result = await dialog.showSaveDialog(parent, {
      title: typeof args.title === 'string' ? args.title : '다른 이름으로 저장',
      defaultPath: typeof args.defaultPath === 'string' ? args.defaultPath : 'untitled.txt',
    });
    if (result.canceled || !result.filePath) return { canceled: true, path: '' };
    const filePath = grantPath(pluginId, result.filePath);
    writeTextLimited(filePath, args.text);
    return { canceled: false, path: filePath };
  }

  if (method === 'readBinary') {
    const filePath = path.resolve(String(args.path ?? ''));
    if (!canAccess(pluginId, filePath)) throw new Error('이 파일은 플러그인이 열 수 없습니다. 먼저 파일 선택으로 고르세요.');
    const st = fs.statSync(filePath);
    if (!st.isFile()) throw new Error('파일만 열 수 있습니다.');
    assertBinarySize(st.size);
    return { base64: fs.readFileSync(filePath).toString('base64'), size: st.size, name: path.basename(filePath) };
  }

  if (method === 'writeBinary') {
    const filePath = path.resolve(String(args.path ?? ''));
    if (!canAccess(pluginId, filePath)) throw new Error('이 파일은 플러그인이 저장할 수 없습니다.');
    fs.writeFileSync(filePath, decodeBase64(args.base64));
    return { ok: true, path: filePath };
  }

  if (method === 'saveBinary') {
    const result = await dialog.showSaveDialog(parent, {
      title: typeof args.title === 'string' ? args.title : '다른 이름으로 저장',
      defaultPath: typeof args.defaultPath === 'string' ? args.defaultPath : 'untitled.bin',
      filters: sanitizeFilters(args.filters),
    });
    if (result.canceled || !result.filePath) return { canceled: true, path: '' };
    const filePath = grantPath(pluginId, result.filePath);
    fs.writeFileSync(filePath, decodeBase64(args.base64));
    return { canceled: false, path: filePath };
  }

  if (method === 'clipboardRead') {
    return { text: clipboard.readText() || '' };
  }

  if (method === 'clipboardWrite') {
    const text = String(args.text ?? '');
    clipboard.writeText(text);
    return { ok: true, length: text.length };
  }

  if (method === 'dataRead' || method === 'dataWrite') {
    const dir = pluginDataDir(pluginId);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, safeDataName(args.name));
    if (method === 'dataRead') {
      if (!fs.existsSync(filePath)) return '';
      return readTextLimited(filePath);
    }
    writeTextLimited(filePath, args.text);
    return { ok: true };
  }

  if (method === 'hostCall') {
    const hostMethod = typeof args.method === 'string' ? args.method.trim() : '';
    const hostArgs = args.args && typeof args.args === 'object' ? /** @type {Record<string, unknown>} */ (args.args) : {};
    if (!hostMethodPermission(hostMethod)) {
      throw new Error(`지원하지 않는 플러그인 요청입니다: ${hostMethod}`);
    }
    assertOwnedJob(pluginId, hostMethod, hostArgs);
    const result = await invokeHostPluginApi(pluginId, hostMethod, hostArgs, { canAccess, parent });
    const ids = new Set();
    collectJobIds(result, ids);
    for (const id of ids) rememberJob(pluginId, id);
    grantResultPaths(pluginId, result);
    return result;
  }

  throw new Error(`지원하지 않는 플러그인 요청입니다: ${method}`);
}

export function pluginPageUrl(pluginId) {
  return `${PLUGIN_SCHEME}://${pluginId}/index.html`;
}

/**
 * 홈의 폴더 열기 버튼이 쓰는 사용자 플러그인 경로.
 */
export async function openPluginsFolder() {
  ensurePluginWorkspace();
  const target = pluginsDir();
  fs.mkdirSync(target, { recursive: true });
  const error = await shell.openPath(target);
  return { opened: error === '', path: target };
}
