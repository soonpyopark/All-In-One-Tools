/**
 * NEIS ID · 권한 점검표 생성 API.
 */
import path from 'node:path';
import { BrowserWindow, dialog, shell } from 'electron';
import { APP_NAME } from '../../shared/constants.js';
import { ApiError, defineApi } from '../api/registry.js';
import {
  convertPairs,
  listExcelFiles,
  loadExcelPaths,
  scanPairs,
} from '../neis/convertService.js';

/** @returns {import('electron').BrowserWindow | null} */
function appMainWindow() {
  const wins = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
  return (
    wins.find((win) => win.getTitle().startsWith(APP_NAME) && !win.isFullScreen()) ??
    wins.find((win) => !win.isFullScreen()) ??
    null
  );
}

export function register() {
  defineApi('neis.pickFolder', async (body) => {
    const purpose = body?.purpose === 'output' ? 'output' : 'input';
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: purpose === 'output' ? '출력 폴더 선택' : '입력 폴더 선택',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { cancelled: true };
    return { path: result.filePaths[0] };
  });

  defineApi('neis.pickFiles', async () => {
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: '엑셀 파일 선택',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
    });
    if (result.canceled || !result.filePaths?.length) return { cancelled: true };
    return { paths: result.filePaths };
  });

  defineApi('neis.scanDir', (body) => {
    const inputDir = String(body?.inputDir ?? '').trim();
    if (!inputDir) throw new ApiError('입력 폴더를 선택해 주세요.');
    try {
      const files = listExcelFiles(inputDir);
      const pairs = scanPairs(files);
      return {
        inputDir: path.resolve(inputDir),
        fileCount: files.length,
        pairs,
      };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('neis.scanFiles', (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths.map(String) : [];
    if (!paths.length) throw new ApiError('엑셀 파일을 선택해 주세요.');
    try {
      const files = loadExcelPaths(paths);
      const pairs = scanPairs(files);
      return {
        fileCount: files.length,
        pairs,
      };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('neis.convert', async (body) => {
    const outputDir = String(body?.outputDir ?? '').trim();
    const inputDir = String(body?.inputDir ?? '').trim();
    const paths = Array.isArray(body?.paths) ? body.paths.map(String) : [];
    const out = outputDir || inputDir;
    if (!out) throw new ApiError('출력 폴더를 선택해 주세요. (없으면 입력 폴더에 저장합니다)');

    try {
      const files = inputDir ? listExcelFiles(inputDir) : loadExcelPaths(paths);
      if (!files.length) throw new ApiError('변환할 엑셀 파일이 없습니다.');
      const pairs = scanPairs(files);
      return await convertPairs({ pairs, outputDir: out });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('neis.reveal', async (body) => {
    const target = String(body?.path ?? '').trim();
    if (!target) throw new ApiError('경로가 비어 있습니다.');
    shell.showItemInFolder(path.resolve(target));
    return { ok: true };
  });

  defineApi('neis.openPath', async (body) => {
    const target = String(body?.path ?? '').trim();
    if (!target) throw new ApiError('경로가 비어 있습니다.');
    const err = await shell.openPath(path.resolve(target));
    if (err) throw new ApiError(err);
    return { ok: true };
  });
}
