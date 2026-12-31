/**
 * 보고서: 연번 변경 → 통계 수합 엑셀 → (선택) HWP 병합.
 */
import fs from 'node:fs';
import path from 'node:path';
import { extractReportStats } from './extractService.js';
import { writeStatsWorkbook } from './excelWriter.js';
import { checkMergeAvailability, mergeReports } from './mergeService.js';
import { listReportFiles, renameReportsBySubmitters, sortPathsBySubmitterOrder } from './renameService.js';
import { getSubmitters } from './submitters.js';

/**
 * @param {{
 *   folder: string,
 *   outputDir?: string,
 *   doRename?: boolean,
 *   doExcel?: boolean,
 *   doMerge?: boolean,
 *   excelName?: string,
 *   mergeName?: string,
 *   submitters?: import('./submitters.js').Submitter[],
 *   onProgress?: (p: number, message: string) => void,
 *   onLog?: (line: string) => void,
 * }} opts
 */
export async function runReportPipeline(opts) {
  const folder = path.resolve(opts.folder);
  const outputDir = path.resolve(opts.outputDir || folder);
  const doRename = opts.doRename !== false;
  const doExcel = opts.doExcel !== false;
  const doMerge = Boolean(opts.doMerge);
  const submitters = opts.submitters?.length ? opts.submitters : getSubmitters();
  const onProgress = opts.onProgress || (() => {});
  const onLog = opts.onLog || (() => {});

  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    throw new Error('입력 폴더를 찾을 수 없습니다.');
  }
  fs.mkdirSync(outputDir, { recursive: true });

  /** @type {any} */
  const summary = {
    folder,
    outputDir,
    rename: null,
    excelPath: null,
    mergePath: null,
    extracts: [],
    counts: { ok: 0, partial: 0, mismatch: 0, no_table: 0, error: 0 },
  };

  onProgress(5, '파일 목록 확인…');
  let files = listReportFiles(folder);
  onLog(`보고서 파일 ${files.length}개`);
  if (!files.length) throw new Error('폴더에 HWP/HWPX 보고서가 없습니다.');

  if (doRename) {
    onProgress(15, '연번 파일명 변경…');
    const renameResult = renameReportsBySubmitters({ folder, submitters });
    summary.rename = renameResult;
    onLog(
      `이름 변경: ${renameResult.renamed}건 · 미매칭 ${renameResult.unmatched} · 충돌 ${renameResult.conflicts}`,
    );
    for (const row of renameResult.results) {
      if (row.status === 'renamed') onLog(`  ${row.from} → ${row.to}`);
      else if (row.status === 'unmatched') onLog(`  미매칭: ${row.from}`);
      else if (row.status === 'conflict') onLog(`  충돌: ${row.from} → ${row.to}`);
    }
    files = listReportFiles(folder);
  }

  files = sortPathsBySubmitterOrder(files, submitters);

  /** @type {Awaited<ReturnType<typeof extractReportStats>>[]} */
  const extracts = [];
  if (doExcel) {
    onProgress(25, '지원건수 표 추출…');
    for (let i = 0; i < files.length; i += 1) {
      const filePath = files[i];
      const pct = 25 + Math.round(((i + 1) / files.length) * 45);
      onProgress(pct, `추출 ${i + 1}/${files.length}: ${path.basename(filePath)}`);
      const row = await extractReportStats(filePath);
      extracts.push(row);
      summary.counts[row.status] = (summary.counts[row.status] || 0) + 1;
      const flag =
        row.status === 'ok'
          ? 'OK'
          : row.status === 'mismatch'
            ? '불일치'
            : row.status === 'partial'
              ? '부분'
              : row.status === 'no_table'
                ? '표없음'
                : '오류';
      onLog(
        `[${flag}] ${row.fileName} · ${row.school || '-'} ${row.name || '-'} · 합 ${row.mappedSum}` +
          (row.docTotal != null ? ` / 계 ${row.docTotal}` : '') +
          (row.note ? ` · ${row.note}` : ''),
      );
    }

    onProgress(75, '엑셀 저장…');
    const excelName = opts.excelName || '지원건수_통합.xlsx';
    const excelPath = path.join(outputDir, excelName);
    await writeStatsWorkbook({
      rows: extracts.map((e) => ({
        fileName: e.fileName,
        school: e.school,
        name: e.name,
        values: e.values,
        docTotal: e.docTotal,
        mappedSum: e.mappedSum,
        status: e.status,
        note: e.note,
      })),
      outputPath: excelPath,
    });
    summary.excelPath = excelPath;
    summary.extracts = extracts;
    onLog(`엑셀 저장: ${excelPath}`);
  }

  if (doMerge) {
    onProgress(85, '한글 파일 병합…');
    const mergeCheck = await checkMergeAvailability();
    if (!mergeCheck.available) {
      onLog(`병합 건너뜀: ${mergeCheck.detail}`);
    } else {
      const mergeExt = files.every((f) => path.extname(f).toLowerCase() === '.hwpx') ? '.hwpx' : '.hwpx';
      const mergeName = opts.mergeName || `병합본${mergeExt}`;
      const mergePath = path.join(outputDir, mergeName);
      const merged = await mergeReports({
        files,
        outputPath: mergePath,
        onLog,
      });
      summary.mergePath = merged.outputPath;
    }
  }

  onProgress(100, '완료');
  return summary;
}

export { listReportFiles, checkMergeAvailability };
