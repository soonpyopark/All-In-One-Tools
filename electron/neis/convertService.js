/**
 * NEIS 사용자/권한 엑셀 → 부서별 점검표 변환 (디스크 I/O).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const NeisConvert = require('./neis-convert.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param {string} dir
 * @returns {{ name: string, path: string, buffer: Buffer }[]}
 */
export function listExcelFiles(dir) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('입력 폴더를 찾을 수 없습니다.');
  }
  /** @type {{ name: string, path: string, buffer: Buffer }[]} */
  const files = [];
  for (const name of fs.readdirSync(root)) {
    if (!/\.xlsx?$/i.test(name)) continue;
    if (name.startsWith('~$')) continue;
    const full = path.join(root, name);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    files.push({
      name,
      path: full,
      buffer: fs.readFileSync(full),
    });
  }
  return files;
}

/**
 * @param {string[]} filePaths
 * @returns {{ name: string, path: string, buffer: Buffer }[]}
 */
export function loadExcelPaths(filePaths) {
  /** @type {{ name: string, path: string, buffer: Buffer }[]} */
  const files = [];
  for (const raw of filePaths) {
    const full = path.resolve(String(raw ?? ''));
    const name = path.basename(full);
    if (!/\.xlsx?$/i.test(name) || name.startsWith('~$')) continue;
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    files.push({ name, path: full, buffer: fs.readFileSync(full) });
  }
  return files;
}

/**
 * @param {{ name: string, path?: string, buffer: Buffer }[]} files
 */
export function scanPairs(files) {
  const pairs = NeisConvert.pairFiles(files, {
    readWorkbook: (buf) => NeisConvert.readWorkbook(buf),
  });
  return pairs.map((pair) => ({
    key: pair.key,
    dept: pair.dept,
    status: pair.status,
    note: pair.note,
    userName: pair.user?.name ?? null,
    userPath: pair.user?.path ?? null,
    permName: pair.perm?.name ?? null,
    permPath: pair.perm?.path ?? null,
  }));
}

/**
 * @param {{
 *   pairs: ReturnType<typeof scanPairs>,
 *   outputDir: string,
 * }} options
 */
export async function convertPairs({ pairs, outputDir }) {
  const outRoot = path.resolve(outputDir);
  fs.mkdirSync(outRoot, { recursive: true });

  let ok = 0;
  let fail = 0;
  /** @type {string[]} */
  const logs = [];
  /** @type {string[]} */
  const outputs = [];

  for (const pair of pairs) {
    if (!pair.userPath && !pair.permPath) continue;
    try {
      let users = [];
      let groups = [];
      let dataPerms = [];
      let dept = pair.dept;

      if (pair.userPath) {
        const buf = fs.readFileSync(pair.userPath);
        const parsed = NeisConvert.parseUsers(NeisConvert.readWorkbook(buf), dept);
        users = parsed.users;
        if (parsed.dept) dept = parsed.dept;
      }
      if (pair.permPath) {
        const buf = fs.readFileSync(pair.permPath);
        const parsed = NeisConvert.parsePermissions(NeisConvert.readWorkbook(buf), dept);
        groups = parsed.groups;
        dataPerms = parsed.dataPerms;
        if (parsed.dept) dept = parsed.dept;
      }

      const nameDept =
        (pair.userName && NeisConvert.extractDeptFromName(pair.userName)) ||
        (pair.permName && NeisConvert.extractDeptFromName(pair.permName)) ||
        '';
      if (nameDept) dept = nameDept;
      else if (pair.dept) dept = pair.dept;

      const outWb = NeisConvert.buildWorkbook(dept, users, groups, dataPerms);
      const filename = NeisConvert.safeFileName(dept);
      const outPath = path.join(outRoot, filename);
      const data = await NeisConvert.workbookToArrayBuffer(outWb);
      fs.writeFileSync(outPath, Buffer.from(data));
      ok += 1;
      outputs.push(outPath);
      logs.push(
        `완료: ${dept} → ${filename} (시트: 사용자계정 ${users.length}행, 업무그룹권한 ${groups.length}행, 자료권한 ${dataPerms.length}행)`,
      );
    } catch (err) {
      fail += 1;
      logs.push(`실패: ${pair.dept} — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  logs.push(`변환 종료 — 성공 ${ok}, 실패 ${fail}`);
  return { ok, fail, logs, outputs, outputDir: outRoot };
}

export { NeisConvert, __dirname as neisLibDir };
