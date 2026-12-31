/**
 * 제출자 연번 목록 (파일명 키워드 매칭). 같은 성씨 중복은 전체 이름으로 구분.
 */
import path from 'node:path';
import { statePath } from '../context.js';
import { readJsonSync, writeJsonSync, withFileLock } from '../jsonStore.js';

/** @typedef {{ order: number, keyword: string, label?: string }} Submitter */

/** 기본은 비움 — 가져오기/직접 입력으로 채움 */
export const DEFAULT_SUBMITTERS = /** @type {Submitter[]} */ ([]);

/** @typedef {{ id: string, name: string, submitters: Submitter[], updatedAt: number }} SubmitterPreset */

function storePath() {
  try {
    return statePath('report-merge-submitters.json');
  } catch {
    return '';
  }
}

function presetsStorePath() {
  try {
    return statePath('report-merge-submitter-presets.json');
  } catch {
    return '';
  }
}

/**
 * @returns {{ activeId: string | null, presets: SubmitterPreset[] }}
 */
function readPresetsStore() {
  const file = presetsStorePath();
  if (!file) return { activeId: null, presets: [] };
  const raw = readJsonSync(file, null);
  if (!raw || typeof raw !== 'object') return { activeId: null, presets: [] };
  const presets = Array.isArray(/** @type {any} */ (raw).presets)
    ? /** @type {any} */ (raw).presets
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const id = String(item.id ?? '').trim();
          const name = String(item.name ?? '').trim();
          if (!id || !name) return null;
          return {
            id,
            name,
            submitters: normalizeSubmitters(item.submitters),
            updatedAt: Number(item.updatedAt) || Date.now(),
          };
        })
        .filter(Boolean)
    : [];
  const activeId = String(/** @type {any} */ (raw).activeId ?? '').trim() || null;
  return {
    activeId: presets.some((p) => p.id === activeId) ? activeId : null,
    presets: presets.sort((a, b) => a.name.localeCompare(b.name, 'ko')),
  };
}

/**
 * @param {{ activeId: string | null, presets: SubmitterPreset[] }} store
 */
async function writePresetsStore(store) {
  const file = presetsStorePath();
  if (!file) return store;
  await withFileLock(file, () => {
    writeJsonSync(file, {
      activeId: store.activeId,
      presets: store.presets,
    });
  });
  return store;
}

function newPresetId() {
  return `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * @param {unknown} raw
 * @returns {Submitter[]}
 */
export function normalizeSubmitters(raw) {
  const list = Array.isArray(raw) ? raw : [];
  /** @type {Submitter[]} */
  const out = [];
  const seenOrder = new Set();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const order = Number(/** @type {any} */ (item).order);
    const keyword = String(/** @type {any} */ (item).keyword ?? '').trim();
    if (!Number.isInteger(order) || order < 1 || !keyword) continue;
    if (seenOrder.has(order)) continue;
    seenOrder.add(order);
    out.push({
      order,
      keyword,
      label: String(/** @type {any} */ (item).label ?? keyword).trim() || keyword,
    });
  }
  return out.sort((a, b) => a.order - b.order);
}

export function getSubmitters() {
  const file = storePath();
  if (!file) return [];
  const stored = readJsonSync(file, null);
  if (!stored) return [];
  return normalizeSubmitters(stored);
}

/**
 * @param {unknown} raw
 */
export async function saveSubmitters(raw) {
  const list = normalizeSubmitters(raw);
  const file = storePath();
  if (!file) return list;
  await withFileLock(file, () => {
    writeJsonSync(file, list);
  });
  return list;
}

export async function resetSubmitters() {
  const file = storePath();
  if (!file) return [];
  await withFileLock(file, () => {
    writeJsonSync(file, []);
  });
  return [];
}

/**
 * @returns {{ activeId: string | null, presets: { id: string, name: string, count: number, updatedAt: number }[] }}
 */
export function listSubmitterPresets() {
  const store = readPresetsStore();
  return {
    activeId: store.activeId,
    presets: store.presets.map((p) => ({
      id: p.id,
      name: p.name,
      count: p.submitters.length,
      updatedAt: p.updatedAt,
    })),
  };
}

/**
 * @param {{ name: string, submitters?: unknown, overwriteId?: string | null }} opts
 */
export async function saveSubmitterPreset(opts) {
  const name = String(opts?.name ?? '').trim();
  if (!name) throw new Error('프리셋 이름을 입력해 주세요.');
  const list = opts.submitters != null ? normalizeSubmitters(opts.submitters) : getSubmitters();
  if (!list.length) throw new Error('저장할 제출자 목록이 비어 있습니다.');

  const store = readPresetsStore();
  const overwriteId = String(opts?.overwriteId ?? '').trim();
  const sameName = store.presets.find((p) => p.name === name);
  let id = overwriteId || sameName?.id || newPresetId();
  const next = store.presets.filter((p) => p.id !== id && p.name !== name);
  /** @type {SubmitterPreset} */
  const preset = {
    id,
    name,
    submitters: list,
    updatedAt: Date.now(),
  };
  next.push(preset);
  await writePresetsStore({ activeId: id, presets: next });
  await saveSubmitters(list);
  return { preset: { id: preset.id, name: preset.name, count: list.length, updatedAt: preset.updatedAt }, submitters: list };
}

/**
 * @param {string} presetId
 */
export async function loadSubmitterPreset(presetId) {
  const id = String(presetId ?? '').trim();
  if (!id) throw new Error('프리셋을 선택해 주세요.');
  const store = readPresetsStore();
  const preset = store.presets.find((p) => p.id === id);
  if (!preset) throw new Error('프리셋을 찾을 수 없습니다.');
  await writePresetsStore({ ...store, activeId: id });
  const list = await saveSubmitters(preset.submitters);
  return {
    preset: { id: preset.id, name: preset.name, count: list.length, updatedAt: preset.updatedAt },
    submitters: list,
  };
}

/**
 * @param {string} presetId
 */
export async function deleteSubmitterPreset(presetId) {
  const id = String(presetId ?? '').trim();
  if (!id) throw new Error('프리셋을 선택해 주세요.');
  const store = readPresetsStore();
  const next = store.presets.filter((p) => p.id !== id);
  if (next.length === store.presets.length) throw new Error('프리셋을 찾을 수 없습니다.');
  const activeId = store.activeId === id ? null : store.activeId;
  await writePresetsStore({ activeId, presets: next });
  return listSubmitterPresets();
}

/**
 * 긴 키워드 우선 매칭 (김민록 vs 김).
 * @param {string} fileName
 * @param {Submitter[]} submitters
 */
export function matchSubmitter(fileName, submitters = getSubmitters()) {
  const sorted = [...submitters].sort((a, b) => b.keyword.length - a.keyword.length || a.order - b.order);
  for (const item of sorted) {
    if (fileName.includes(item.keyword)) return item;
  }
  return null;
}

/**
 * @param {number} order
 */
export function orderPrefix(order) {
  return `${String(order).padStart(2, '0')}_`;
}

/**
 * @param {string} fileName
 * @param {number} order
 */
export function stripExistingOrderPrefix(fileName) {
  return fileName.replace(/^\d{2}_/, '');
}

/**
 * @param {string} filePath
 * @param {Submitter} submitter
 */
export function buildRenamedPath(filePath, submitter) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const stripped = stripExistingOrderPrefix(base);
  const prefix = orderPrefix(submitter.order);
  if (base.startsWith(prefix)) return { path: filePath, name: base, changed: false };
  return {
    path: path.join(dir, `${prefix}${stripped}`),
    name: `${prefix}${stripped}`,
    changed: true,
  };
}
