/**
 * 대구교육 연락처 플러그인이 쓰는 저장·기관 관리·갱신 API.
 */
import { BrowserWindow, dialog } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { ApiError, defineApi } from '../api/registry.js';
import { refreshDgeSources } from '../dgeContacts/refresh.js';
import { loadDgeData, saveDgeSources, validSources } from '../dgeContacts/store.js';

function parentWindow() {
  return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || undefined;
}

/** @param {unknown} err */
function asApiError(err) {
  if (err instanceof ApiError) return err;
  return new ApiError(err instanceof Error ? err.message : String(err));
}

export function register() {
  defineApi('dgeContacts.load', () => {
    try {
      return loadDgeData();
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('dgeContacts.saveSources', (body) => {
    try {
      return saveDgeSources(body?.sources);
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('dgeContacts.refresh', async (body) => {
    try {
      return await refreshDgeSources(body?.ids);
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('dgeContacts.exportSources', async (body) => {
    try {
      const sources = validSources(body?.sources);
      const now = new Date();
      const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      const result = await dialog.showSaveDialog(parentWindow() ?? undefined, {
        title: '기관 목록 내보내기',
        defaultPath: `대구교육-기관목록-${date}.json`,
        filters: [{ name: 'JSON 파일', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      await writeFile(result.filePath, `${JSON.stringify(sources, null, 2)}\n`, 'utf8');
      return { canceled: false, filePath: result.filePath };
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('dgeContacts.importSources', async () => {
    try {
      const result = await dialog.showOpenDialog(parentWindow() ?? undefined, {
        title: '기관 목록 가져오기',
        properties: ['openFile'],
        filters: [{ name: 'JSON 파일', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePaths[0]) return { canceled: true };
      const filePath = result.filePaths[0];
      const parsed = JSON.parse(await readFile(filePath, 'utf8'));
      const raw = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && 'sources' in parsed ? parsed.sources : parsed;
      return { canceled: false, filePath, sources: validSources(raw) };
    } catch (err) {
      throw asApiError(err);
    }
  });
}
