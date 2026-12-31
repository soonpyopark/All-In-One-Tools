import { shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError, defineApi } from '../api/registry.js';
import {
  getDashcamPrefs,
  getDashcamStatus,
  getDefaultOutputDir,
  listDshowDevices,
  listRecordings,
  recoverDashcamRecordings,
  startDashcam,
  stopDashcam,
  updateDashcamPrefs,
} from '../services/dashcamRecorder.js';

export function register() {
  defineApi('dashcam.prefs', () => ({
    prefs: getDashcamPrefs(),
    defaultOutputDir: getDefaultOutputDir(),
  }));

  defineApi('dashcam.setPrefs', async (body) => {
    try {
      const prefs = await updateDashcamPrefs(body && typeof body === 'object' ? body : {});
      return { prefs };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('dashcam.listDevices', async () => {
    try {
      return await listDshowDevices();
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('dashcam.start', async (body) => {
    try {
      const status = await startDashcam(body && typeof body === 'object' ? body : {});
      return { status };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('dashcam.stop', async () => {
    try {
      const status = await stopDashcam();
      return { status };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('dashcam.status', () => ({ status: getDashcamStatus() }));

  defineApi('dashcam.recover', async (body) => {
    try {
      const dir = typeof body?.outputDir === 'string' ? body.outputDir : undefined;
      return await recoverDashcamRecordings(dir);
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('dashcam.listRecordings', (body) => {
    try {
      const dir = typeof body?.outputDir === 'string' ? body.outputDir : undefined;
      return listRecordings(dir);
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('dashcam.reveal', async (body) => {
    const target = typeof body?.path === 'string' ? body.path.trim() : '';
    if (!target) throw new ApiError('경로가 없습니다.');
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) throw new ApiError('파일 또는 폴더를 찾을 수 없습니다.');
    shell.showItemInFolder(resolved);
    return { ok: true };
  });
}
