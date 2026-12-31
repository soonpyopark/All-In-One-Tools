/**
 * 한글 COM(PowerShell)으로 HWP/HWPX 병합.
 * All In One Tools 수정 반영: 32비트 PowerShell + 문서 열기/삽입/저장 폴백.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MSG_AUTOMATION =
  '한컴 한글은 설치되어 있지만 병합에 실패했습니다.\n\n다음을 확인한 뒤 다시 시도해 주세요.\n• 한컴 한글을 한 번 실행해 초기 설정을 완료했는지\n• 파일이 암호로 보호되어 있지 않은지\n• 다른 프로그램에서 해당 파일을 열고 있지 않은지';

/** 한글 COM 은 32비트 PowerShell 이 더 안정적입니다. */
function powershell32() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const wow = path.join(root, 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (fs.existsSync(wow)) return wow;
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * @returns {{ root: string, script: string, dll: string }}
 */
export function resolveMergeRuntime() {
  /** @type {string[]} */
  const roots = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    roots.push(path.join(process.resourcesPath, 'hwp-merge'));
  }
  roots.push(path.join(__dirname, 'runtime'));

  for (const root of roots) {
    const script = path.join(root, 'merge_hwp.ps1');
    const dll = path.join(root, 'FilePathCheckerModule.dll');
    if (fs.existsSync(script) && fs.existsSync(dll)) {
      return { root, script, dll };
    }
  }
  const fallback = path.join(__dirname, 'runtime');
  return {
    root: fallback,
    script: path.join(fallback, 'merge_hwp.ps1'),
    dll: path.join(fallback, 'FilePathCheckerModule.dll'),
  };
}

/**
 * @returns {Promise<{ available: boolean, python: string | null, detail: string, engine?: string }>}
 */
export async function checkMergeAvailability() {
  if (process.platform !== 'win32') {
    return {
      available: false,
      python: null,
      detail: '한글 병합은 Windows에서만 지원합니다.',
      engine: 'none',
    };
  }

  const runtime = resolveMergeRuntime();
  if (!fs.existsSync(runtime.script) || !fs.existsSync(runtime.dll)) {
    return {
      available: false,
      python: null,
      detail: '병합 런타임(스크립트·보안모듈)이 패키지에 없습니다.',
      engine: 'none',
    };
  }

  const ps = powershell32();
  const comOk = await new Promise((resolve) => {
    const child = spawn(
      ps,
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "try { $h = New-Object -ComObject HWPFrame.HwpObject; try { $h.Quit() } catch {}; 'OK' } catch { 'FAIL' }",
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.on('data', (d) => {
      out += String(d);
    });
    child.on('error', () => resolve(false));
    child.on('close', () => resolve(out.includes('OK')));
  });

  if (!comOk) {
    return {
      available: false,
      python: null,
      detail: '한글(HWP) 프로그램이 설치되어 있지 않거나 COM을 사용할 수 없습니다.',
      engine: 'hwp-com',
    };
  }

  return {
    available: true,
    python: null,
    detail: '병합 가능 (앱 내장 런타임 + 한글 COM, 32비트 PowerShell). 한글(HWP)만 설치되어 있으면 됩니다.',
    engine: 'hwp-com',
  };
}

/**
 * @param {{
 *   files: string[],
 *   outputPath: string,
 *   python?: string | null,
 *   onLog?: (line: string) => void,
 * }} opts
 */
export async function mergeReports(opts) {
  const files = (opts.files || []).map((f) => path.resolve(f)).filter((f) => fs.existsSync(f));
  if (files.length < 1) throw new Error('병합할 파일이 없습니다.');
  if (process.platform !== 'win32') throw new Error('한글 병합은 Windows에서만 지원합니다.');

  const outputPath = path.resolve(opts.outputPath);
  const check = await checkMergeAvailability();
  if (!check.available) {
    throw new Error(check.detail || '병합 환경을 준비할 수 없습니다.');
  }

  const runtime = resolveMergeRuntime();
  opts.onLog?.(`병합 시작: ${files.length}개 → ${path.basename(outputPath)}`);

  const payloadPath = path.join(os.tmpdir(), `alltools-hwp-merge-${randomUUID()}.json`);
  fs.writeFileSync(
    payloadPath,
    JSON.stringify({
      files,
      output: outputPath,
      dll: runtime.dll,
    }),
    'utf8',
  );

  const ps = powershell32();
  const timeoutMs = 10 * 60 * 1000;

  /** @type {{ code: number | null, stdout: string, stderr: string }} */
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      const child = spawn(
        ps,
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          runtime.script,
          '-PayloadPath',
          payloadPath,
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill();
        } catch {
          /* ignore */
        }
        reject(new Error('병합 시간이 초과되었습니다. 한컴 한글이 응답하는지 확인해 주세요.'));
      }, timeoutMs);

      child.stdout.on('data', (d) => {
        stdout += String(d);
      });
      child.stderr.on('data', (d) => {
        stderr += String(d);
      });
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  } finally {
    try {
      fs.unlinkSync(payloadPath);
    } catch {
      // ignore
    }
  }

  let parsed = null;
  try {
    const line = result.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
    parsed = JSON.parse(line);
  } catch {
    parsed = null;
  }

  if (!parsed?.ok) {
    const msg =
      parsed?.error ||
      result.stderr.trim() ||
      result.stdout.trim() ||
      `병합 실패 (code ${result.code})`;
    if (/HANCOM_COM/i.test(msg) || /문서를 열지 못했/.test(msg)) {
      throw new Error(`${msg}\n\n${MSG_AUTOMATION}`);
    }
    throw new Error(msg);
  }

  const finalPath = parsed.output || outputPath;
  if (!fs.existsSync(finalPath) || fs.statSync(finalPath).size <= 0) {
    throw new Error(MSG_AUTOMATION);
  }

  opts.onLog?.(`병합 완료: ${finalPath}`);
  return { outputPath: finalPath, fileCount: files.length };
}
