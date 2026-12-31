/**
 * 플러그인이 호출할 수 있는 본체 처리 API.
 * 내부 defineApi 이름을 그대로 열지 않고, 권한과 선택 경로를 검사한 뒤 넘긴다.
 */
import { dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { dispatchApi } from '../api/registry.js';
import { isShippedUserPluginId, pluginDataDir, readPluginManifest } from './pluginCatalog.js';

const METHOD_PERMISSION = {
  'rename.inspect': 'rename',
  'rename.apply': 'rename',
  'qr.generate': 'qr',
  'qr.scanPick': 'qr',
  'qr.scanRegion': 'qr',
  'qr.showFullscreen': 'qr',
  'qr.savePng': 'qr',
  'qr.clipboardRead': 'qr',
  'qr.clipboardWrite': 'qr',
  'pdf.compress.options': 'pdf',
  'pdf.passwords.probe': 'pdf',
  'pdf.passwords.verify': 'pdf',
  'pdf.compress.run': 'pdf',
  'cleanup.start': 'pdf-dedup',
  'cleanup.status': 'pdf-dedup',
  'cleanup.cancel': 'pdf-dedup',
  'ocr.info': 'ocr',
  'ocr.modelsStatus': 'ocr',
  'ocr.inspect': 'ocr',
  'ocr.start': 'ocr',
  'ocr.status': 'ocr',
  'ocr.cancel': 'ocr',
  'excelCompare.meta': 'excel',
  'excelCompare.inspect': 'excel',
  'excelCompare.start': 'excel',
  'excelCompare.job': 'excel',
  'excelCompare.reveal': 'excel',
  'excelMerge.meta': 'excel',
  'excelMerge.detectHeader': 'excel',
  'excelMerge.detectKeyRange': 'excel',
  'excelMerge.inspectFile': 'excel',
  'excelMerge.resolveOutput': 'excel',
  'excelMerge.run': 'excel',
  'excelMerge.job': 'excel',
  'hwpMerge.available': 'hwp',
  'hwpMerge.resolveOutput': 'hwp',
  'hwpMerge.run': 'hwp',
  'hwpMerge.job': 'hwp',
  'convert.listConverters': 'convert',
  'convert.estimateSize': 'convert',
  'convert.start': 'convert',
  'convert.status': 'convert',
  'convert.cancel': 'convert',
  'ffmpeg.probe': 'convert',
};

const BUNDLED_CONVERTERS = {
  convert: ['video-to-gif'],
  'merge-gifs': ['merge-gifs'],
  adjust: ['adjust-pitch-volume', 'separate-vocals'],
};

const PATH_KEYS = new Set([
  'path',
  'paths',
  'inputPaths',
  'outputDir',
  'outputPath',
  'originalPath',
  'comparePath',
  'from',
  'to',
  'toDir',
]);

function permissionFile(pluginId) {
  return path.join(pluginDataDir(pluginId), 'permissions.json');
}

function readGrantedPermissions(pluginId) {
  const file = permissionFile(pluginId);
  if (!fs.existsSync(file)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return [];
  }
}

function writeGrantedPermissions(pluginId, permissions) {
  const dir = pluginDataDir(pluginId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(permissionFile(pluginId), JSON.stringify(permissions), 'utf8');
}

/**
 * @param {string} pluginId
 * @param {string} permission
 * @param {import('electron').BrowserWindow | undefined} parent
 */
export async function ensurePermission(pluginId, permission, parent) {
  const manifest = readPluginManifest(pluginId);
  if (!manifest) throw new Error('플러그인을 찾을 수 없습니다.');
  if (!manifest.permissions.includes(permission)) {
    throw new Error(`이 플러그인에는 ${permission} 권한이 없습니다.`);
  }
  if (manifest.bundled || isShippedUserPluginId(pluginId)) return;
  const granted = readGrantedPermissions(pluginId);
  if (granted.includes(permission)) return;
  const result = await dialog.showMessageBox(parent, {
    type: 'question',
    buttons: ['허용', '거부'],
    defaultId: 0,
    cancelId: 1,
    title: '플러그인 권한',
    message: `${manifest.name} 플러그인이 ${permission} 기능을 사용하려고 합니다.`,
    detail: '허용하면 이 플러그인이 사용자가 고른 파일에 해당 작업을 요청할 수 있습니다.',
  });
  if (result.response !== 0) throw new Error('플러그인 권한을 허용하지 않았습니다.');
  writeGrantedPermissions(pluginId, [...granted, permission]);
}

function collectPaths(value, out) {
  if (typeof value === 'string' && value.trim()) {
    out.push(value.trim());
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPaths(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (PATH_KEYS.has(key) || key === 'items') collectPaths(child, out);
    }
  }
}

/**
 * @param {(pluginId: string, filePath: string) => boolean} canAccess
 * @param {string} pluginId
 * @param {Record<string, unknown>} args
 */
export function assertGrantedPaths(canAccess, pluginId, args) {
  /** @type {string[]} */
  const paths = [];
  collectPaths(args, paths);
  for (const filePath of paths) {
    if (!canAccess(pluginId, filePath)) {
      throw new Error('이 경로는 플러그인이 사용할 수 없습니다. 먼저 파일이나 폴더를 선택하세요.');
    }
  }
}

/**
 * @param {string} pluginId
 * @param {string} method
 * @param {Record<string, unknown>} args
 * @param {{ canAccess: (pluginId: string, filePath: string) => boolean, parent?: import('electron').BrowserWindow }} ctx
 */
export async function invokeHostPluginApi(pluginId, method, args, ctx) {
  const permission = METHOD_PERMISSION[method];
  if (!permission) throw new Error(`지원하지 않는 플러그인 요청입니다: ${method}`);
  await ensurePermission(pluginId, permission, ctx.parent);
  if (method === 'cleanup.start') {
    const kind = args?.kind === 'pdf-dedup' ? 'pdf-dedup' : '';
    if (kind !== 'pdf-dedup') throw new Error('이 플러그인은 PDF 중복페이지 정리만 요청할 수 있습니다.');
  }
  if (method === 'convert.start') {
    const allowed = BUNDLED_CONVERTERS[pluginId];
    const converterId = String(args?.converterId ?? '').trim();
    if (allowed && !allowed.includes(converterId)) {
      throw new Error('이 플러그인이 시작할 수 있는 변환이 아닙니다.');
    }
  }
  if (method === 'ffmpeg.probe') {
    // 플러그인이 임의의 FFmpeg 폴더를 지정하지 못하게 한다.
    args = { ...args, ffmpegDir: undefined };
  }
  assertGrantedPaths(ctx.canAccess, pluginId, args);
  return dispatchApi(method, args);
}

export function hostMethodPermission(method) {
  return METHOD_PERMISSION[method] || '';
}
