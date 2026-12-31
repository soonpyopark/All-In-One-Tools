#!/usr/bin/env node
/**
 * 공식 사용자 플러그인을 배포용 zip 과 plugins.json 으로 묶는다.
 * 본체 설치본에는 넣지 않고 GitHub Release 에 따로 올린다.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { setAppContext } from '../electron/context.js';
import { SHIPPED_USER_PLUGIN_IDS } from '../electron/plugins/pluginCatalog.js';
import { materializePluginFolder } from '../electron/plugins/pluginMaterialize.js';
import { APP_VERSION } from '../shared/constants.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shippedRoot = path.join(root, 'shipped-plugins');
const releaseDir = path.join(root, 'release');

export const PLUGIN_CATALOG_NAME = 'plugins.json';
export const PLUGIN_BUNDLE_NAME = 'AllTools_plugins.zip';

/** @param {string} pluginId */
export function officialPluginZipName(pluginId) {
  return `AllTools_plugin_${pluginId}.zip`;
}

/**
 * @param {string} dir
 * @param {string} prefix
 * @param {Record<string, Uint8Array>} entries
 */
function addDirToZip(dir, prefix, entries) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const full = path.join(dir, name);
    const next = prefix ? `${prefix}/${name}` : name;
    const st = fs.statSync(full);
    if (st.isDirectory()) addDirToZip(full, next, entries);
    else entries[next] = new Uint8Array(fs.readFileSync(full));
  }
}

/**
 * @param {string} pluginId
 * @param {string} stageRoot
 */
function stagePlugin(pluginId, stageRoot) {
  const from = path.join(shippedRoot, pluginId);
  const dest = path.join(stageRoot, pluginId);
  if (!fs.existsSync(path.join(from, 'plugin.json'))) {
    throw new Error(`공식 플러그인 원본이 없습니다: ${pluginId}`);
  }
  fs.cpSync(from, dest, { recursive: true });
  materializePluginFolder(dest, [shippedRoot]);
  return dest;
}

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function packOfficialPlugins() {
  setAppContext({
    isDev: true,
    projectRoot: root,
    distDir: root,
    stateRoot: path.join(root, 'data'),
    portable: false,
  });
  fs.mkdirSync(releaseDir, { recursive: true });
  for (const name of fs.readdirSync(releaseDir)) {
    if (name === PLUGIN_CATALOG_NAME || name === PLUGIN_BUNDLE_NAME || /^AllTools_plugin_.+\.zip$/.test(name)) {
      fs.rmSync(path.join(releaseDir, name), { force: true });
    }
  }

  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alltools-pack-plugins-'));
  try {
    /** @type {object[]} */
    const plugins = [];
    /** @type {Record<string, Uint8Array>} */
    const bundleEntries = {};
    for (const id of SHIPPED_USER_PLUGIN_IDS) {
      const staged = stagePlugin(id, stageRoot);
      const manifest = JSON.parse(fs.readFileSync(path.join(staged, 'plugin.json'), 'utf8'));
      const zipName = officialPluginZipName(id);
      const zipPath = path.join(releaseDir, zipName);
      /** @type {Record<string, Uint8Array>} */
      const entries = {};
      addDirToZip(staged, id, entries);
      fs.writeFileSync(zipPath, zipSync(entries));
      addDirToZip(staged, id, bundleEntries);
      plugins.push({
        id,
        name: String(manifest.name ?? id),
        version: String(manifest.version ?? '1.0.0'),
        author: String(manifest.author ?? ''),
        description: String(manifest.description ?? ''),
        file: zipName,
        sha256: sha256File(zipPath),
        platforms: Array.isArray(manifest.platforms) ? manifest.platforms : [],
        minAppVersion: APP_VERSION,
      });
    }

    const bundlePath = path.join(releaseDir, PLUGIN_BUNDLE_NAME);
    fs.writeFileSync(bundlePath, zipSync(bundleEntries));
    const catalog = {
      appVersion: APP_VERSION,
      bundle: {
        file: PLUGIN_BUNDLE_NAME,
        sha256: sha256File(bundlePath),
      },
      plugins,
    };
    fs.writeFileSync(path.join(releaseDir, PLUGIN_CATALOG_NAME), `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
    return catalog;
  } finally {
    fs.rmSync(stageRoot, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const catalog = packOfficialPlugins();
    console.log(`[plugins] ${catalog.plugins.length}개 공식 플러그인을 release/ 에 만들었습니다.`);
  } catch (error) {
    console.error('[plugins] 실패:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
