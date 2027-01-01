/**
 * 대구교육 연락처 플러그인의 저장 자료.
 * 기관 주소와 연락처는 플러그인 폴더가 아니라 plugin-data 에 둔다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pluginDataDir, pluginRoot } from '../plugins/pluginCatalog.js';

export const DGE_PLUGIN_ID = 'daniel-daegu-education-contacts';

const DATA_FILES = ['dge_contacts.json', 'dge_sources.json', 'dge_meta.json'];

/** @returns {string} */
export function dgeDataDir() {
  return pluginDataDir(DGE_PLUGIN_ID);
}

/** @param {string} filePath @param {unknown} fallback */
function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

/** @param {string} filePath @param {unknown} value */
function writeJson(filePath, value) {
  const temp = `${filePath}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value)}\n`, 'utf8');
  fs.renameSync(temp, filePath);
}

/** 플러그인이 설치되어 있고 저장 자료가 없으면 기본 자료를 복사한다. */
export function ensureDgeData() {
  const root = pluginRoot(DGE_PLUGIN_ID);
  if (!root) throw new Error('대구교육 연락처 플러그인이 설치되어 있지 않습니다.');
  const dir = dgeDataDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const name of DATA_FILES) {
    const dest = path.join(dir, name);
    const src = path.join(root, name);
    if (!fs.existsSync(dest) && fs.existsSync(src)) fs.copyFileSync(src, dest);
  }
  if (!fs.existsSync(path.join(dir, 'dge_contacts.json')) || !fs.existsSync(path.join(dir, 'dge_sources.json'))) {
    throw new Error('연락처 기본 자료가 없습니다. 플러그인을 다시 설치해 주세요.');
  }
  return dir;
}

/**
 * @param {unknown} value
 * @param {number} index
 */
export function normalizeSource(value, index) {
  const src = value && typeof value === 'object' ? /** @type {Record<string, unknown>} */ (value) : {};
  const id = String(src.id || `custom-${Date.now().toString(36)}-${index}`).trim();
  const agency = String(src.agency || '').trim();
  const url = String(src.url || '').trim();
  if (!id || !agency || !/^https:\/\//i.test(url)) return null;
  return {
    id,
    agency,
    label: String(src.label || '업무분장').trim() || '업무분장',
    url,
    minimum: Math.max(1, Number(src.minimum) || 1),
    selected: src.selected !== false,
  };
}

/** @param {unknown} input */
export function validSources(input) {
  if (!Array.isArray(input) || input.length > 500) throw new Error('기관 목록 형식이 올바르지 않습니다.');
  const result = input.map(normalizeSource).filter(Boolean);
  if (result.length !== input.length) throw new Error('기관명과 HTTPS 주소를 확인해 주세요.');
  const ids = new Set(result.map((source) => source.id));
  if (ids.size !== result.length) throw new Error('기관 식별자가 중복되었습니다.');
  return result;
}

/** @param {unknown} item @param {Set<string>} validIds */
function normalizeContact(item, validIds) {
  if (!item || typeof item !== 'object') return null;
  const row = /** @type {Record<string, unknown>} */ (item);
  const sid = String(row.sid || '').trim();
  const agency = String(row.a || '').trim();
  if (!agency || !sid || !validIds.has(sid)) return null;
  return {
    a: agency,
    sid,
    d: String(row.d || ''),
    g: String(row.g || ''),
    t: String(row.t || ''),
    n: String(row.n || ''),
    p: String(row.p || ''),
    w: String(row.w || ''),
  };
}

export function loadDgeData() {
  const dir = ensureDgeData();
  const sources = /** @type {unknown[]} */ (readJson(path.join(dir, 'dge_sources.json'), []))
    .map(normalizeSource)
    .filter(Boolean);
  const valid = new Set(sources.map((source) => source.id));
  const contacts = /** @type {unknown[]} */ (readJson(path.join(dir, 'dge_contacts.json'), []))
    .map((item) => normalizeContact(item, valid))
    .filter(Boolean);
  const metaRaw = readJson(path.join(dir, 'dge_meta.json'), {});
  const meta = metaRaw && typeof metaRaw === 'object' ? metaRaw : {};
  return { contacts, sources, meta, dataDir: dir };
}

/** @param {unknown} input */
export function saveDgeSources(input) {
  const sources = validSources(input);
  const dir = ensureDgeData();
  const valid = new Set(sources.map((source) => source.id));
  const contacts = /** @type {unknown[]} */ (readJson(path.join(dir, 'dge_contacts.json'), []))
    .map((item) => normalizeContact(item, valid))
    .filter(Boolean);
  writeJson(path.join(dir, 'dge_sources.json'), sources);
  writeJson(path.join(dir, 'dge_contacts.json'), contacts);
  return loadDgeData();
}
