/**
 * HTML 플러그인 호스트.
 * 사용자는 `data/plugins/<id>/` 에 plugin.json 과 index.html 을 넣으면 메뉴가 생긴다.
 * 플러그인 화면은 앱 API 전체가 아니라 window.alltools 만 호출할 수 있다.
 */
import { BrowserWindow, dialog, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pluginDataDir, pluginRoot } from './pluginCatalog.js';

export { ensurePluginWorkspace, listPlugins, PLUGIN_API_VERSION } from './pluginCatalog.js';

export const PLUGIN_SCHEME = 'alltools-plugin';

const MAX_TEXT_BYTES = 8 * 1024 * 1024;

/** @type {Map<string, Set<string>>} */
const grantedPaths = new Map();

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
  return resolved;
}

function canAccess(pluginId, filePath) {
  const resolved = path.resolve(filePath);
  const dataRoot = path.resolve(pluginDataDir(pluginId));
  if (resolved === dataRoot || resolved.startsWith(dataRoot + path.sep)) return true;
  return grantedPaths.get(pluginId)?.has(resolved) === true;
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
    readText: (filePath) => call('readText', { path: filePath }),
    writeText: (filePath, text) => call('writeText', { path: filePath, text }),
    saveText: (options) => call('saveText', options),
    dataRead: (name) => call('dataRead', { name }),
    dataWrite: (name, text) => call('dataWrite', { name, text }),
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

  throw new Error(`지원하지 않는 플러그인 요청입니다: ${method}`);
}

export function pluginPageUrl(pluginId) {
  return `${PLUGIN_SCHEME}://${pluginId}/index.html`;
}
