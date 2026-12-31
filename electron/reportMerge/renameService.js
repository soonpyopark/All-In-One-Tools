/**
 * 제출자 연번 접두사로 HWP/HWPX 파일명 변경.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  buildRenamedPath,
  getSubmitters,
  matchSubmitter,
  orderPrefix,
  stripExistingOrderPrefix,
} from './submitters.js';

/**
 * @param {string} dir
 */
export function listReportFiles(dir) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('폴더를 찾을 수 없습니다.');
  }
  return fs
    .readdirSync(root)
    .filter((name) => /\.(hwp|hwpx)$/i.test(name) && !name.startsWith('병합본') && !name.startsWith('~$'))
    .map((name) => path.join(root, name))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'ko'));
}

/**
 * @param {{ folder: string, submitters?: import('./submitters.js').Submitter[], dryRun?: boolean }} opts
 */
export function renameReportsBySubmitters(opts) {
  const folder = path.resolve(opts.folder);
  const submitters = opts.submitters?.length ? opts.submitters : getSubmitters();
  const dryRun = Boolean(opts.dryRun);
  const files = listReportFiles(folder);

  /** @type {{ from: string, to: string, order: number | null, keyword: string | null, status: string }[]} */
  const results = [];
  /** @type {Set<string>} */
  const usedTargets = new Set();

  for (const filePath of files) {
    const base = path.basename(filePath);
    const matched = matchSubmitter(base, submitters);
    if (!matched) {
      results.push({
        from: base,
        to: base,
        order: null,
        keyword: null,
        status: 'unmatched',
      });
      continue;
    }
    const planned = buildRenamedPath(filePath, matched);
    if (!planned.changed) {
      results.push({
        from: base,
        to: planned.name,
        order: matched.order,
        keyword: matched.keyword,
        status: 'already',
      });
      usedTargets.add(planned.name.toLowerCase());
      continue;
    }
    if (usedTargets.has(planned.name.toLowerCase()) || fs.existsSync(planned.path)) {
      results.push({
        from: base,
        to: planned.name,
        order: matched.order,
        keyword: matched.keyword,
        status: 'conflict',
      });
      continue;
    }
    if (!dryRun) {
      fs.renameSync(filePath, planned.path);
    }
    usedTargets.add(planned.name.toLowerCase());
    results.push({
      from: base,
      to: planned.name,
      order: matched.order,
      keyword: matched.keyword,
      status: dryRun ? 'would_rename' : 'renamed',
    });
  }

  return {
    folder,
    dryRun,
    results,
    renamed: results.filter((r) => r.status === 'renamed' || r.status === 'would_rename').length,
    unmatched: results.filter((r) => r.status === 'unmatched').length,
    conflicts: results.filter((r) => r.status === 'conflict').length,
  };
}

/**
 * 연번 순 정렬된 경로 목록 (매칭 실패 분은 뒤로, 이름순).
 * @param {string[]} filePaths
 * @param {import('./submitters.js').Submitter[]} [submitters]
 */
export function sortPathsBySubmitterOrder(filePaths, submitters = getSubmitters()) {
  return [...filePaths].sort((a, b) => {
    const ba = path.basename(a);
    const bb = path.basename(b);
    const ma = matchSubmitter(ba, submitters);
    const mb = matchSubmitter(bb, submitters);
    const oa = ma?.order ?? 9999;
    const ob = mb?.order ?? 9999;
    if (oa !== ob) return oa - ob;
    // 이미 01_ 접두가 있으면 그 숫자
    const pa = Number(ba.match(/^(\d{2})_/)?.[1] ?? 9999);
    const pb = Number(bb.match(/^(\d{2})_/)?.[1] ?? 9999);
    if (pa !== pb) return pa - pb;
    return ba.localeCompare(bb, 'ko');
  });
}

export { orderPrefix, stripExistingOrderPrefix, matchSubmitter };
