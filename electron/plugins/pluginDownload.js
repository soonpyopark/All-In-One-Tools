/**
 * 공식 플러그인 목록을 받아 설치한다.
 * 내려받기는 메인 프로세스에서 하고, 해시를 확인한 뒤 기존 zip 설치를 쓴다.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAppContext } from '../context.js';
import { UPDATE_REPO, APP_VERSION } from '../../shared/constants.js';
import { compareVersionTuples, versionTuple } from '../../shared/updateCheck.js';
import { installUserPluginZip, listPlugins, readPluginManifest } from './pluginCatalog.js';

export const PLUGIN_CATALOG_NAME = 'plugins.json';
export const PLUGIN_BUNDLE_NAME = 'AllTools_plugins.zip';

const CATALOG_URL = `https://github.com/${UPDATE_REPO}/releases/latest/download/${PLUGIN_CATALOG_NAME}`;

/**
 * @param {string} fileName
 */
export function officialPluginZipName(fileName) {
  return String(fileName ?? '').trim();
}

function localReleaseDir() {
  return path.join(getAppContext().projectRoot, 'release');
}

/**
 * @param {string} url
 * @returns {Promise<Buffer>}
 */
async function downloadBuffer(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'All-In-One-Tools' },
  });
  if (!response.ok) {
    throw new Error(`공식 플러그인을 받지 못했습니다. (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * @param {Buffer} data
 * @param {string} expected
 */
function assertSha256(data, expected) {
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== String(expected ?? '').trim().toLowerCase()) {
    throw new Error('받은 플러그인 파일의 확인 값이 목록과 다릅니다.');
  }
}

/**
 * @param {unknown} raw
 */
function normalizeCatalog(raw) {
  const src = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const plugins = Array.isArray(src.plugins) ? src.plugins : [];
  return {
    appVersion: typeof src.appVersion === 'string' ? src.appVersion : '',
    bundle: src.bundle && typeof src.bundle === 'object' ? src.bundle : null,
    plugins: plugins
      .map((item) => (item && typeof item === 'object' ? /** @type {Record<string, unknown>} */ (item) : null))
      .filter(Boolean)
      .map((item) => ({
        id: String(item.id ?? '').trim(),
        name: String(item.name ?? '').trim(),
        version: String(item.version ?? '').trim() || '1.0.0',
        author: String(item.author ?? '').trim(),
        description: String(item.description ?? '').trim(),
        file: String(item.file ?? '').trim(),
        sha256: String(item.sha256 ?? '').trim().toLowerCase(),
        platforms: Array.isArray(item.platforms) ? item.platforms.map((value) => String(value)) : [],
        minAppVersion: String(item.minAppVersion ?? '').trim(),
      }))
      .filter((item) => item.id && item.file && item.sha256),
  };
}

/**
 * @returns {Promise<{ catalog: ReturnType<typeof normalizeCatalog>, source: 'release' | 'local' }>}
 */
export async function loadOfficialPluginCatalog() {
  try {
    const data = await downloadBuffer(CATALOG_URL);
    return { catalog: normalizeCatalog(JSON.parse(data.toString('utf8'))), source: 'release' };
  } catch (remoteError) {
    const localPath = path.join(localReleaseDir(), PLUGIN_CATALOG_NAME);
    if (getAppContext().isDev && fs.existsSync(localPath)) {
      const catalog = normalizeCatalog(JSON.parse(fs.readFileSync(localPath, 'utf8')));
      return { catalog, source: 'local' };
    }
    throw remoteError instanceof Error ? remoteError : new Error('공식 플러그인 목록을 받지 못했습니다.');
  }
}

/**
 * @param {string} fileName
 * @param {'release' | 'local'} source
 */
async function readOfficialFile(fileName, source) {
  const safeName = path.basename(fileName);
  if (safeName !== fileName || safeName.includes('..')) {
    throw new Error('공식 플러그인 파일 이름이 올바르지 않습니다.');
  }
  if (source === 'local') {
    const localPath = path.join(localReleaseDir(), safeName);
    if (!fs.existsSync(localPath)) throw new Error('로컬 공식 플러그인 파일이 없습니다.');
    return fs.readFileSync(localPath);
  }
  return downloadBuffer(`https://github.com/${UPDATE_REPO}/releases/latest/download/${encodeURIComponent(safeName)}`);
}

/**
 * @param {{ platforms?: string[], minAppVersion?: string }} plugin
 */
function pluginAvailable(plugin) {
  const platforms = Array.isArray(plugin.platforms) ? plugin.platforms : [];
  if (platforms.length > 0 && !platforms.includes(process.platform)) return false;
  if (plugin.minAppVersion && compareVersionTuples(versionTuple(APP_VERSION), versionTuple(plugin.minAppVersion)) < 0) {
    return false;
  }
  return true;
}

/** 공식 플러그인 목록과 설치 상태를 돌려준다. */
export async function listOfficialPlugins() {
  const { catalog, source } = await loadOfficialPluginCatalog();
  const installed = new Map(listPlugins().plugins.map((plugin) => [plugin.id, plugin]));
  return {
    source,
    plugins: catalog.plugins.map((plugin) => {
      const current = installed.get(plugin.id);
      const available = pluginAvailable(plugin);
      let state = 'missing';
      if (!available) state = 'unavailable';
      else if (current && current.version === plugin.version) state = 'installed';
      else if (current) state = 'update';
      return {
        ...plugin,
        available,
        state,
        installedVersion: current?.version ?? '',
      };
    }),
  };
}

/**
 * 공식 플러그인 zip 을 받아 확인 값을 검사한다.
 * @param {string} pluginId
 */
export async function fetchOfficialPluginZip(pluginId) {
  const id = String(pluginId ?? '').trim();
  const { catalog, source } = await loadOfficialPluginCatalog();
  const plugin = catalog.plugins.find((item) => item.id === id);
  if (!plugin) throw new Error('공식 플러그인 목록에 없습니다.');
  if (!pluginAvailable(plugin)) throw new Error('이 컴퓨터에서는 이 공식 플러그인을 받을 수 없습니다.');
  const data = await readOfficialFile(plugin.file, source);
  assertSha256(data, plugin.sha256);
  return {
    plugin,
    data,
    fileName: path.basename(plugin.file),
  };
}

/**
 * @param {string} pluginId
 * @param {{ overwrite?: boolean }} [options]
 */
export async function installOfficialPlugin(pluginId, options = {}) {
  const { data, fileName } = await fetchOfficialPluginZip(pluginId);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alltools-official-plugin-'));
  const zipPath = path.join(tempDir, fileName);
  try {
    fs.writeFileSync(zipPath, data);
    return installUserPluginZip(zipPath, { overwrite: options.overwrite === true });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * 이 컴퓨터에서 쓸 수 있는 공식 플러그인을 모두 설치한다.
 * 이미 같은 버전이면 건너뛰고, 다른 버전이면 덮어쓴다.
 */
export async function installAllOfficialPlugins() {
  const listed = await listOfficialPlugins();
  /** @type {{ id: string, name: string }[]} */
  const installed = [];
  /** @type {{ id: string, error: string }[]} */
  const errors = [];
  for (const plugin of listed.plugins) {
    if (!plugin.available || plugin.state === 'installed') continue;
    try {
      const current = readPluginManifest(plugin.id);
      await installOfficialPlugin(plugin.id, { overwrite: Boolean(current) });
      installed.push({ id: plugin.id, name: plugin.name });
    } catch (err) {
      errors.push({ id: plugin.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { installed, errors, source: listed.source };
}
