/**
 * 저장된 기관 주소로 Edge 를 열어 연락처를 다시 읽는다.
 * 플러그인 화면은 인터넷에 나가지 않고, 본체만 이 갱신을 수행한다.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAppFolder } from '../plugins/pluginCatalog.js';
import { dgeDataDir, ensureDgeData, loadDgeData } from './store.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

/** @returns {string} */
function refreshScriptPath() {
  return resolveAppFolder(path.join(scriptDir, 'refresh.ps1'));
}

/**
 * @param {string} sourceId
 * @returns {Promise<{ sourceId: string, ok: boolean, message: string }>}
 */
function runRefresh(sourceId) {
  return new Promise((resolve) => {
    const script = refreshScriptPath();
    if (!fs.existsSync(script)) {
      resolve({ sourceId, ok: false, message: '연락처 갱신 스크립트를 찾지 못했습니다.' });
      return;
    }
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-DataDir', dgeDataDir(), '-SourceId', sourceId],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => resolve({ sourceId, ok: false, message: error.message }));
    child.on('close', (code) => {
      const lines = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const last = lines.at(-1) || '';
      try {
        const parsed = JSON.parse(last);
        resolve({
          sourceId,
          ok: parsed.ok !== false && code === 0,
          message: String(parsed.message || parsed.error || last),
        });
      } catch {
        resolve({ sourceId, ok: code === 0, message: (stderr || stdout || `종료 코드 ${code}`).trim() });
      }
    });
  });
}

/**
 * @param {unknown} rawIds
 */
export async function refreshDgeSources(rawIds) {
  if (process.platform !== 'win32') throw new Error('연락처 갱신은 Windows 에서만 할 수 있습니다.');
  ensureDgeData();
  const data = loadDgeData();
  if (!Array.isArray(rawIds)) throw new Error('갱신할 기관을 확인해 주세요.');
  const allowed = new Set(data.sources.map((source) => source.id));
  const ids = rawIds.map(String).filter((id) => allowed.has(id)).slice(0, 500);
  if (ids.length === 0) throw new Error('갱신할 기관을 선택해 주세요.');
  /** @type {{ sourceId: string, ok: boolean, message: string }[]} */
  const results = [];
  for (const id of ids) results.push(await runRefresh(id));
  return { data: loadDgeData(), results };
}
