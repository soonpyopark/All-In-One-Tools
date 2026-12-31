/**
 * 공문번호 및 날짜 정리 API.
 */
import path from 'node:path';
import { BrowserWindow, dialog, shell } from 'electron';
import { APP_NAME } from '../../shared/constants.js';
import { ApiError, defineApi } from '../api/registry.js';
import {
  applyPaths,
  inspectWorkbook,
  normalizeDocNumberOptions,
  previewPaths,
} from '../docNumber/convertService.js';
import { statePath } from '../context.js';
import { readJsonSync, writeJsonSync } from '../jsonStore.js';

const OPTIONS_FILE = 'doc-number-options.json';

/** 공문번호 정리 옵션은 앱 설정과 따로 저장한다. */
function readDocNumberOptions() {
  return normalizeDocNumberOptions(readJsonSync(statePath(OPTIONS_FILE), {}));
}

/** @param {unknown} options */
function writeDocNumberOptions(options) {
  const next = normalizeDocNumberOptions(options);
  writeJsonSync(statePath(OPTIONS_FILE), next);
  return next;
}
/** @returns {import('electron').BrowserWindow | null} */
function appMainWindow() {
  const wins = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
  return (
    wins.find((win) => win.getTitle().startsWith(APP_NAME) && !win.isFullScreen()) ??
    wins.find((win) => !win.isFullScreen()) ??
    null
  );
}

/**
 * @param {unknown} body
 * @returns {string[]}
 */
function resolvePaths(body) {
  const paths = Array.isArray(body?.paths) ? body.paths.map(String).filter(Boolean) : [];
  if (paths.length) return paths;
  const single = String(body?.path ?? '').trim();
  return single ? [single] : [];
}

export function register() {
  defineApi('docNumber.pickFile', async () => {
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: '공문번호·날짜를 정리할 엑셀 파일 선택',
      properties: ['openFile'],
      filters: [{ name: 'Excel 파일', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return { cancelled: true };
    return { path: result.filePaths[0] };
  });

  defineApi('docNumber.pickFiles', async () => {
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: '공문번호·날짜를 정리할 Excel 선택',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePaths?.length) return { cancelled: true };
    return { paths: result.filePaths };
  });

  defineApi('docNumber.pickFolder', async () => {
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: 'Excel 파일이 있는 폴더 선택',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths?.[0]) return { cancelled: true };
    return { path: result.filePaths[0] };
  });

  defineApi('docNumber.getOptions', () => ({
    options: readDocNumberOptions(),
  }));

  defineApi('docNumber.saveOptions', async (body) => {
    const options = normalizeDocNumberOptions(body?.options ?? body);
    return { options: writeDocNumberOptions(options) };
  });

  defineApi('docNumber.inspect', async (body) => {
    const filePath = String(body?.path ?? '').trim();
    if (!filePath) throw new ApiError('엑셀 파일을 선택해 주세요.');
    try {
      return await inspectWorkbook(filePath);
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('docNumber.preview', async (body) => {
    const plans = Array.isArray(body?.plans) ? body.plans : [];
    const paths = plans.length ? plans.map((p) => String(p?.path ?? '')).filter(Boolean) : resolvePaths(body);
    if (!paths.length) throw new ApiError('엑셀 파일을 선택해 주세요.');
    const options = normalizeDocNumberOptions(body?.options ?? readDocNumberOptions());
    try {
      return await previewPaths(paths, options, {
        sampleLimit: Number(body?.sampleLimit) || 200,
        plans,
      });
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('docNumber.apply', async (body) => {
    const plans = Array.isArray(body?.plans) ? body.plans : [];
    const paths = plans.length ? plans.map((p) => String(p?.path ?? '')).filter(Boolean) : resolvePaths(body);
    if (!paths.length) throw new ApiError('엑셀 파일을 선택해 주세요.');
    const options = normalizeDocNumberOptions(body?.options ?? readDocNumberOptions());
    try {
      writeDocNumberOptions(options);
      return await applyPaths(paths, options, { plans });
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('docNumber.reveal', async (body) => {
    const target = String(body?.path ?? '').trim();
    if (!target) throw new ApiError('경로가 비어 있습니다.');
    shell.showItemInFolder(path.resolve(target));
    return { ok: true };
  });

  defineApi('docNumber.openPath', async (body) => {
    const target = String(body?.path ?? '').trim();
    if (!target) throw new ApiError('경로가 비어 있습니다.');
    const err = await shell.openPath(path.resolve(target));
    if (err) throw new ApiError(err);
    return { ok: true };
  });
}
