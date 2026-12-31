/**
 * 공용 파일·폴더 경로 펼치기와 문서 선택·저장 API.
 */
import { BrowserWindow, dialog, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { ApiError, defineApi } from '../api/registry.js';
import { inspectPaths } from '../files/inspectPaths.js';

const DOC_FILTERS = [
  {
    name: '문서',
    extensions: ['hwp', 'hwpx', 'hml', 'pdf', 'xls', 'xlsx', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'md', 'txt'],
  },
  { name: '한글', extensions: ['hwp', 'hwpx', 'hml'] },
  { name: 'Office / PDF', extensions: ['pdf', 'docx', 'xls', 'xlsx'] },
  { name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
  { name: '모든 파일', extensions: ['*'] },
];

function parentWindow() {
  return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || undefined;
}

export function register() {
  defineApi('files.inspect', (body) => {
    try {
      return inspectPaths(body ?? {});
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('files.open', async (body) => {
    const result = await dialog.showOpenDialog(parentWindow() ?? undefined, {
      properties: body?.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: body?.filters ?? DOC_FILTERS,
    });
    return result.canceled ? [] : result.filePaths;
  });

  defineApi('files.folder', async () => {
    const result = await dialog.showOpenDialog(parentWindow() ?? undefined, {
      properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  defineApi('files.save', async (body) => {
    const result = await dialog.showSaveDialog(parentWindow() ?? undefined, {
      defaultPath: body?.defaultPath,
      filters: body?.filters ?? [{ name: '파일', extensions: ['*'] }],
    });
    return result.canceled ? null : result.filePath;
  });

  defineApi('files.saveText', async (body) => {
    if (!body?.filePath) throw new ApiError('저장 경로가 없습니다.');
    try {
      await writeFile(body.filePath, body.text ?? '', 'utf8');
      return { outputPath: body.filePath };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('files.showItem', (body) => {
    if (!body?.filePath) throw new ApiError('경로가 없습니다.');
    shell.showItemInFolder(body.filePath);
    return { ok: true };
  });
}
