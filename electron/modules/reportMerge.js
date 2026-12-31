/**
 * 활동보고서 HWP 연번·병합·지원건수 수합 API.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BrowserWindow, dialog, shell } from 'electron';
import { APP_NAME } from '../../shared/constants.js';
import { ApiError, defineApi } from '../api/registry.js';
import { extractReportStats } from '../reportMerge/extractService.js';
import {
  checkMergeAvailability,
  listReportFiles,
  runReportPipeline,
} from '../reportMerge/pipelineService.js';
import {
  deleteSubmitterPreset,
  getSubmitters,
  listSubmitterPresets,
  loadSubmitterPreset,
  normalizeSubmitters,
  resetSubmitters,
  saveSubmitterPreset,
  saveSubmitters,
} from '../reportMerge/submitters.js';

/**
 * @param {string} filePath
 */
function readSubmitterTxtFile(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new ApiError('파일을 찾을 수 없습니다.');
  }
  const ext = path.extname(resolved).toLowerCase();
  if (ext && ext !== '.txt') {
    throw new ApiError('txt 파일만 불러올 수 있습니다.');
  }
  let text = fs.readFileSync(resolved, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return {
    path: resolved,
    name: path.basename(resolved),
    text,
    submitters: normalizeSubmitters(
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => {
          const parts = line.split(/[\t,|]/).map((p) => p.trim()).filter(Boolean);
          // "11 홍길동" 공백 구분도 허용
          const spaced = parts.length === 1 ? line.trim().split(/\s+/).filter(Boolean) : parts;
          const cols = spaced.length >= 2 ? spaced : parts;
          if (cols.length < 2) return null;
          return { order: Number(cols[0]), keyword: cols[1], label: cols[2] || cols[1] };
        })
        .filter(Boolean),
    ),
  };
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
 * @typedef {{
 *   id: string,
 *   state: 'queued' | 'running' | 'done' | 'error',
 *   progress: number,
 *   message: string,
 *   logs: string[],
 *   result?: any,
 *   error?: string,
 *   updatedAt: number,
 * }} ReportJob
 */

/** @type {Map<string, ReportJob>} */
const jobs = new Map();

function pushJobLog(job, line) {
  job.logs.push(line);
  if (job.logs.length > 300) job.logs.splice(0, job.logs.length - 300);
  job.updatedAt = Date.now();
}

export function register() {
  defineApi('reportMerge.meta', async () => {
    const merge = await checkMergeAvailability();
    const presets = listSubmitterPresets();
    return {
      submitters: getSubmitters(),
      presets: presets.presets,
      activePresetId: presets.activeId,
      merge,
      extensions: ['.hwp', '.hwpx'],
    };
  });

  defineApi('reportMerge.getSubmitters', () => ({ submitters: getSubmitters() }));

  defineApi('reportMerge.saveSubmitters', async (body) => {
    const list = await saveSubmitters(body?.submitters);
    return { submitters: list };
  });

  defineApi('reportMerge.resetSubmitters', async () => {
    const list = await resetSubmitters();
    return { submitters: list };
  });

  defineApi('reportMerge.listPresets', () => listSubmitterPresets());

  defineApi('reportMerge.savePreset', async (body) => {
    try {
      return await saveSubmitterPreset({
        name: body?.name,
        submitters: body?.submitters,
        overwriteId: body?.overwriteId,
      });
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('reportMerge.loadPreset', async (body) => {
    try {
      return await loadSubmitterPreset(String(body?.id ?? ''));
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('reportMerge.deletePreset', async (body) => {
    try {
      return await deleteSubmitterPreset(String(body?.id ?? ''));
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('reportMerge.pickSubmitterTxt', async () => {
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: '제출자 목록 txt 선택',
      properties: ['openFile'],
      filters: [{ name: 'Text', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { cancelled: true };
    try {
      return readSubmitterTxtFile(result.filePaths[0]);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('reportMerge.loadSubmitterTxt', (body) => {
    const filePath = String(body?.path ?? '').trim();
    if (!filePath) throw new ApiError('파일 경로가 비어 있습니다.');
    try {
      return readSubmitterTxtFile(filePath);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('reportMerge.exportSubmitterTxt', async (body) => {
    const text = String(body?.text ?? '');
    const win = appMainWindow();
    const result = await dialog.showSaveDialog(win ?? undefined, {
      title: '제출자 목록 내보내기',
      defaultPath: '제출자목록.txt',
      filters: [{ name: 'Text', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    const out = result.filePath.toLowerCase().endsWith('.txt')
      ? result.filePath
      : `${result.filePath}.txt`;
    fs.writeFileSync(out, text.endsWith('\n') ? text : `${text}\n`, 'utf8');
    return { path: out, name: path.basename(out) };
  });

  defineApi('reportMerge.pickFolder', async (body) => {
    const purpose = body?.purpose === 'output' ? 'output' : 'input';
    const win = appMainWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: purpose === 'output' ? '출력 폴더 선택' : '보고서 폴더 선택',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { cancelled: true };
    return { path: result.filePaths[0] };
  });

  defineApi('reportMerge.scan', (body) => {
    const folder = String(body?.folder ?? '').trim();
    if (!folder) throw new ApiError('폴더를 선택해 주세요.');
    try {
      const files = listReportFiles(folder);
      const submitters = getSubmitters();
      return {
        folder: path.resolve(folder),
        files: files.map((f) => path.basename(f)),
        fileCount: files.length,
        submitterCount: submitters.length,
      };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });

  defineApi('reportMerge.start', async (body) => {
    const folder = String(body?.folder ?? '').trim();
    if (!folder) throw new ApiError('보고서 폴더를 선택해 주세요.');
    const outputDir = String(body?.outputDir ?? '').trim() || folder;
    const doRename = body?.doRename !== false;
    const doExcel = body?.doExcel !== false;
    const doMerge = Boolean(body?.doMerge);
    const submitters = body?.submitters ? normalizeSubmitters(body.submitters) : getSubmitters();

    const id = randomUUID();
    /** @type {ReportJob} */
    const job = {
      id,
      state: 'queued',
      progress: 0,
      message: '대기…',
      logs: [],
      updatedAt: Date.now(),
    };
    jobs.set(id, job);

    setImmediate(() => {
      job.state = 'running';
      runReportPipeline({
        folder,
        outputDir,
        doRename,
        doExcel,
        doMerge,
        submitters,
        onProgress: (p, message) => {
          job.progress = p;
          job.message = message;
          job.updatedAt = Date.now();
        },
        onLog: (line) => pushJobLog(job, line),
      })
        .then((result) => {
          job.state = 'done';
          job.progress = 100;
          job.message = '완료';
          job.result = {
            excelPath: result.excelPath,
            mergePath: result.mergePath,
            counts: result.counts,
            rename: result.rename
              ? {
                  renamed: result.rename.renamed,
                  unmatched: result.rename.unmatched,
                  conflicts: result.rename.conflicts,
                }
              : null,
            extracts: (result.extracts || []).map((e) => ({
              fileName: e.fileName,
              school: e.school,
              name: e.name,
              status: e.status,
              mappedSum: e.mappedSum,
              docTotal: e.docTotal,
              note: e.note,
            })),
          };
          job.updatedAt = Date.now();
        })
        .catch((err) => {
          job.state = 'error';
          job.error = err instanceof Error ? err.message : String(err);
          job.message = '실패';
          pushJobLog(job, `오류: ${job.error}`);
          job.updatedAt = Date.now();
        });
    });

    return { jobId: id };
  });

  defineApi('reportMerge.job', (body) => {
    const jobId = String(body?.jobId ?? '');
    const job = jobs.get(jobId);
    if (!job) throw new ApiError('작업을 찾을 수 없습니다.');
    return {
      id: job.id,
      state: job.state,
      progress: job.progress,
      message: job.message,
      logs: job.logs,
      result: job.result,
      error: job.error,
      updatedAt: job.updatedAt,
    };
  });

  defineApi('reportMerge.probeFile', async (body) => {
    const filePath = String(body?.path ?? '').trim();
    if (!filePath) throw new ApiError('파일 경로가 비어 있습니다.');
    return extractReportStats(filePath);
  });

  defineApi('reportMerge.reveal', async (body) => {
    const target = String(body?.path ?? '').trim();
    if (!target) throw new ApiError('경로가 비어 있습니다.');
    shell.showItemInFolder(path.resolve(target));
    return { ok: true };
  });

  defineApi('reportMerge.openPath', async (body) => {
    const target = String(body?.path ?? '').trim();
    if (!target) throw new ApiError('경로가 비어 있습니다.');
    const err = await shell.openPath(path.resolve(target));
    if (err) throw new ApiError(err);
    return { ok: true };
  });
}
