import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { statePath } from '../context.js';
import { resolveFfmpegBinary, runFfmpeg } from '../ffmpegService.js';
import { readJsonSync, withFileLock, writeJsonSync } from '../jsonStore.js';
import {
  AUTO_START_DELAY_DEFAULT_SEC,
  clampSegmentSeconds,
  clampStorageGb,
  formatDashcamTimestamp,
  normalizeDashcamOptions,
  SEGMENT_DEFAULT_SECONDS,
  STORAGE_DEFAULT_GB,
} from '../../shared/dashcamConstants.js';

const PREFS_FILE = () => statePath('dashcam.json');
const RECORDING_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm']);

/**
 * @typedef {{
 *   videoDevice: string,
 *   audioDevice: string,
 *   outputDir: string,
 *   segmentSeconds: number,
 *   maxStorageGb: number,
 *   autoStartOnLaunch: boolean,
 *   autoStartDelaySec: number,
 *   timestampOverlay: boolean,
 * }} DashcamPrefs
 *
 * @typedef {{
 *   id: string,
 *   state: 'idle' | 'starting' | 'recording' | 'stopping' | 'error',
 *   startedAt: number | null,
 *   elapsedSec: number,
 *   outputDir: string,
 *   segmentSeconds: number,
 *   maxStorageGb: number,
 *   videoDevice: string,
 *   audioDevice: string,
 *   currentFile: string,
 *   filesWritten: number,
 *   error: string,
 * }} DashcamStatus
 */

/** @type {import('node:child_process').ChildProcessWithoutNullStreams | null} */
let child = null;
/** @type {AbortController | null} */
let controller = null;
/** @type {ReturnType<typeof setInterval> | null} */
let pruneTimer = null;
/** @type {{ fd: number, timer: ReturnType<typeof setInterval> } | null} */
let clockOverlay = null;
/** @type {DashcamStatus} */
let status = idleStatus();

function idleStatus() {
  return {
    id: '',
    state: /** @type {const} */ ('idle'),
    startedAt: null,
    elapsedSec: 0,
    outputDir: '',
    segmentSeconds: SEGMENT_DEFAULT_SECONDS,
    maxStorageGb: STORAGE_DEFAULT_GB,
    videoDevice: '',
    audioDevice: '',
    currentFile: '',
    filesWritten: 0,
    error: '',
  };
}

function defaultOutputDir() {
  const dir = statePath('dashcam', 'recordings');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** @returns {DashcamPrefs} */
export function getDashcamPrefs() {
  const raw = readJsonSync(PREFS_FILE(), {});
  const normalized = normalizeDashcamOptions(raw);
  if (!normalized.outputDir) normalized.outputDir = defaultOutputDir();
  return normalized;
}

/**
 * @param {Partial<DashcamPrefs>} patch
 * @returns {Promise<DashcamPrefs>}
 */
export async function updateDashcamPrefs(patch) {
  return withFileLock(PREFS_FILE(), () => {
    const next = normalizeDashcamOptions({ ...getDashcamPrefs(), ...patch });
    if (!next.outputDir) next.outputDir = defaultOutputDir();
    writeJsonSync(PREFS_FILE(), next);
    return next;
  });
}

/**
 * Windows dshow 장치 목록.
 * @returns {Promise<{ video: string[], audio: string[] }>}
 */
export async function listDshowDevices() {
  if (process.platform !== 'win32') {
    throw new Error('USB 카메라 녹화는 Windows에서만 사용할 수 있습니다.');
  }
  const ffmpegPath = resolveFfmpegBinary().path;
  // list_devices 는 항상 실패 코드로 끝나며 stderr 에 목록이 나온다.
  const result = await runFfmpeg(ffmpegPath, [
    '-hide_banner',
    '-list_devices',
    'true',
    '-f',
    'dshow',
    '-i',
    'dummy',
  ]).catch((err) => ({
    code: 1,
    stdout: '',
    stderr: err instanceof Error ? err.message : String(err),
  }));

  const text = `${result.stdout}\n${result.stderr}`;
  /** @type {string[]} */
  const video = [];
  /** @type {string[]} */
  const audio = [];
  let mode = /** @type {'none' | 'video' | 'audio'} */ ('none');

  for (const line of text.split(/\r?\n/)) {
    if (/Alternative name/i.test(line)) continue;

    // 신형 ffmpeg: "장치명" (video) / "장치명" (audio)
    const typed = line.match(/"([^"]+)"\s*\(\s*(video|audio)\s*\)/i);
    if (typed) {
      const name = typed[1].trim();
      const kind = typed[2].toLowerCase();
      if (!name) continue;
      if (kind === 'video') video.push(name);
      else audio.push(name);
      continue;
    }

    // 구형: DirectShow video/audio devices 섹션 헤더
    if (/DirectShow\s+video\s+devices/i.test(line)) {
      mode = 'video';
      continue;
    }
    if (/DirectShow\s+audio\s+devices/i.test(line)) {
      mode = 'audio';
      continue;
    }

    const quoted = line.match(/"([^"]+)"/);
    if (!quoted) continue;
    const name = quoted[1].trim();
    if (!name) continue;
    if (mode === 'video') video.push(name);
    else if (mode === 'audio') audio.push(name);
  }

  return {
    video: [...new Set(video)],
    audio: [...new Set(audio)],
  };
}

/** @returns {DashcamStatus} */
export function getDashcamStatus() {
  if (status.state === 'recording' && status.startedAt) {
    status.elapsedSec = Math.max(0, Math.floor((Date.now() - status.startedAt) / 1000));
  }
  return structuredClone(status);
}

/**
 * 녹화 폴더의 파일 목록 (mtime 내림차순).
 * @param {string} [dir]
 */
export function listRecordings(dir) {
  const folder = path.resolve(String(dir || getDashcamPrefs().outputDir || defaultOutputDir()));
  if (!fs.existsSync(folder)) return { outputDir: folder, files: [] };
  const files = fs
    .readdirSync(folder)
    .map((name) => {
      const full = path.join(folder, name);
      let st;
      try {
        st = fs.statSync(full);
      } catch {
        return null;
      }
      if (!st.isFile()) return null;
      const ext = path.extname(name).toLowerCase();
      if (!RECORDING_EXTS.has(ext)) return null;
      return {
        name,
        path: full,
        size: st.size,
        mtime: st.mtimeMs,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (b?.mtime ?? 0) - (a?.mtime ?? 0));
  return { outputDir: folder, files };
}

/**
 * 용량 한도 초과 시 오래된 파일부터 삭제.
 * @param {string} dir
 * @param {number} maxStorageGb
 * @returns {{ deleted: string[], bytesUsed: number }}
 */
export function pruneRecordings(dir, maxStorageGb) {
  const folder = path.resolve(dir);
  const maxBytes = Math.max(1, clampStorageGb(maxStorageGb)) * 1024 * 1024 * 1024;
  const { files } = listRecordings(folder);
  // 오래된 것부터 지우려면 mtime 오름차순
  const oldestFirst = [...files].sort((a, b) => a.mtime - b.mtime);
  let bytesUsed = oldestFirst.reduce((sum, f) => sum + f.size, 0);
  /** @type {string[]} */
  const deleted = [];

  for (const file of oldestFirst) {
    if (bytesUsed <= maxBytes) break;
    // 녹화 중인 최신 파일은 가능하면 유지 (목록 맨 앞이 최신이므로 oldest만 삭제)
    try {
      fs.unlinkSync(file.path);
      bytesUsed -= file.size;
      deleted.push(file.path);
    } catch {
      // ignore locked files
    }
  }
  return { deleted, bytesUsed: Math.max(0, bytesUsed) };
}

/** drawtext 옵션 값용 경로 (`C:\a\b` → `C\:/a/b`) */
function drawtextPath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function overlayFontFile() {
  const fontsDir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
  for (const name of ['consola.ttf', 'arial.ttf', 'malgun.ttf']) {
    const full = path.join(fontsDir, name);
    if (fs.existsSync(full)) return full;
  }
  return '';
}

/**
 * 녹화 화면 우측 하단 시간 표시를 시작하고 drawtext 필터를 돌려준다.
 * ffmpeg 가 매 프레임 다시 읽으므로, 파일을 비우지 않고 같은 길이로 제자리 덮어쓴다.
 * @returns {string}
 */
function startClockOverlay() {
  stopClockOverlay();
  const file = statePath('dashcam', 'overlay-time.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, formatDashcamTimestamp(), 'utf8');
  const fd = fs.openSync(file, 'r+');
  const timer = setInterval(() => {
    try {
      fs.writeSync(fd, Buffer.from(formatDashcamTimestamp(), 'utf8'), 0, undefined, 0);
    } catch {
      // ignore
    }
  }, 200);
  clockOverlay = { fd, timer };

  const font = overlayFontFile();
  return [
    'drawtext=',
    font ? `fontfile='${drawtextPath(font)}':` : '',
    `textfile='${drawtextPath(file)}':reload=1:`,
    'fontcolor=white:fontsize=28:borderw=2:bordercolor=black@0.8:',
    'box=1:boxcolor=black@0.35:boxborderw=6:',
    'x=w-tw-20:y=h-th-20',
  ].join('');
}

function stopClockOverlay() {
  if (!clockOverlay) return;
  clearInterval(clockOverlay.timer);
  try {
    fs.closeSync(clockOverlay.fd);
  } catch {
    // ignore
  }
  clockOverlay = null;
}

/**
 * @param {Record<string, unknown>} raw
 */
export async function startDashcam(raw = {}) {
  if (process.platform !== 'win32') {
    throw new Error('USB 카메라 녹화는 Windows에서만 사용할 수 있습니다.');
  }
  if (status.state === 'recording' || status.state === 'starting') {
    throw new Error('이미 녹화가 진행 중입니다.');
  }

  const prefs = await updateDashcamPrefs(normalizeDashcamOptions({ ...getDashcamPrefs(), ...raw }));
  if (!prefs.videoDevice) throw new Error('비디오 장치를 선택해 주세요.');

  const outputDir = path.resolve(prefs.outputDir || defaultOutputDir());
  fs.mkdirSync(outputDir, { recursive: true });

  const segmentSeconds = clampSegmentSeconds(prefs.segmentSeconds);
  const maxStorageGb = clampStorageGb(prefs.maxStorageGb);
  const sessionId = randomUUID();
  // 구간마다 그 구간의 녹화 시작 시각(로컬)으로 이름을 붙인다. 예: rec_20261228_091302.mp4
  // ffmpeg strftime 은 경로에 한글이 있으면 실패하므로, 저장 폴더를 cwd 로 두고 파일명만 넘긴다.
  const pattern = 'rec_%Y%m%d_%H%M%S.mp4';

  let ffmpegPath;
  try {
    ffmpegPath = resolveFfmpegBinary().path;
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err));
  }

  // spawn 인자로는 따옴표 없이 video=이름:audio=이름 (한 인자 문자열)
  const clean = (name) => String(name).replace(/"/g, '').trim();
  const dshowInput = prefs.audioDevice
    ? `video=${clean(prefs.videoDevice)}:audio=${clean(prefs.audioDevice)}`
    : `video=${clean(prefs.videoDevice)}`;

  /** @type {string[]} */
  const args = [
    '-hide_banner',
    '-y',
    '-f',
    'dshow',
    '-rtbufsize',
    '256M',
    '-i',
    dshowInput,
  ];
  if (prefs.timestampOverlay) {
    args.push('-vf', startClockOverlay());
  }
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
  );
  if (prefs.audioDevice) {
    args.push('-c:a', 'aac', '-b:a', '128k');
  } else {
    args.push('-an');
  }
  args.push(
    '-f',
    'segment',
    '-segment_time',
    String(segmentSeconds),
    '-reset_timestamps',
    '1',
    '-strftime',
    '1',
    pattern,
  );

  status = {
    id: sessionId,
    state: 'starting',
    startedAt: Date.now(),
    elapsedSec: 0,
    outputDir,
    segmentSeconds,
    maxStorageGb,
    videoDevice: prefs.videoDevice,
    audioDevice: prefs.audioDevice,
    currentFile: '',
    filesWritten: 0,
    error: '',
  };

  controller = new AbortController();
  pruneRecordings(outputDir, maxStorageGb);

  /** ffmpeg stderr 누적 (실패 시 안내용) */
  let stderrBuf = '';

  try {
    child = spawn(ffmpegPath, args, {
      cwd: outputDir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    status.state = 'error';
    status.error = err instanceof Error ? err.message : String(err);
    child = null;
    controller = null;
    stopClockOverlay();
    throw new Error(status.error);
  }

  status.state = 'recording';

  const onAbort = () => {
    void stopDashcam();
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });

  child.stderr.on('data', (buf) => {
    const chunk = String(buf);
    stderrBuf += chunk;
    if (stderrBuf.length > 32_000) stderrBuf = stderrBuf.slice(-24_000);
    // Opening '...' for writing 로 현재 세그먼트 추적
    const openMatch = chunk.match(/Opening '([^']+\.mp4)' for writing/i);
    if (openMatch) {
      status.currentFile = path.resolve(outputDir, openMatch[1]);
      status.filesWritten += 1;
      pruneRecordings(outputDir, maxStorageGb);
    }
  });

  child.on('error', (err) => {
    status.state = 'error';
    status.error =
      err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT'
        ? 'ffmpeg 실행 파일을 찾을 수 없습니다. 환경설정에서 폴더를 지정해 주세요.'
        : err instanceof Error
          ? err.message
          : String(err);
    cleanupProcess();
  });

  child.on('close', (code) => {
    if (status.state === 'stopping') {
      status.state = 'idle';
      status.error = '';
    } else if (status.state === 'recording' || status.state === 'starting') {
      // Windows 에서 음수 종료코드가 큰 부호 없는 수로 올 수 있음
      const codeNum = typeof code === 'number' ? code : 1;
      const signed = codeNum > 0xffff ? codeNum - 0x100000000 : codeNum;
      if (signed !== 0) {
        status.state = 'error';
        status.error = formatDashcamFfmpegFailure(stderrBuf, signed);
      } else {
        status.state = 'idle';
      }
    }
    cleanupProcess();
    pruneRecordings(outputDir, maxStorageGb);
  });

  // 장치 점유 실패는 보통 1~2초 안에 난다. 바로 사용자에게 올리기 위해 짧게 대기.
  const earlyFail = await waitForEarlyDashcamFailure(child, () => stderrBuf, 2200);
  if (earlyFail) {
    throw new Error(earlyFail);
  }

  pruneTimer = setInterval(() => {
    if (status.state !== 'recording') return;
    pruneRecordings(outputDir, maxStorageGb);
    if (status.startedAt) {
      status.elapsedSec = Math.max(0, Math.floor((Date.now() - status.startedAt) / 1000));
    }
  }, 15_000);

  return getDashcamStatus();
}

/**
 * ffmpeg stderr 를 사용자 안내 문구로 변환.
 * @param {string} stderrBuf
 * @param {number} signedCode
 */
function formatDashcamFfmpegFailure(stderrBuf, signedCode) {
  const raw = String(stderrBuf || '');
  const lower = raw.toLowerCase();
  const tail = raw
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-10)
    .join('\n');

  if (
    /device in use|could not run graph|already in use|장치가 사용|사용 중/i.test(raw) ||
    lower.includes('device in use')
  ) {
    return (
      '카메라 또는 마이크가 다른 프로그램에서 사용 중입니다.\n' +
      'Windows 카메라 앱, Teams/Zoom, 브라우저 탭, 미리보기를 모두 끈 뒤 다시 시도해 주세요.\n' +
      '오디오만 충돌할 때도 같은 메시지가 납니다. 오디오 장치를 「없음」으로 두고 영상만 녹화해 보세요.' +
      (tail ? `\n\n${tail}` : '')
    );
  }

  return (
    (tail ? `${tail}\n\n` : '') +
    `녹화가 종료되었습니다 (코드 ${signedCode}).` +
    (signedCode === -5 || signedCode === 1
      ? '\n장치 이름·연결 상태, 또는 다른 프로그램의 카메라/마이크 사용 여부를 확인해 주세요.'
      : '')
  );
}

/**
 * spawn 직후 금방 죽는 실패만 잡아 메시지 반환. 살아 있으면 null.
 * @param {import('node:child_process').ChildProcessWithoutNullStreams} proc
 * @param {() => string} getStderr
 * @param {number} ms
 * @returns {Promise<string | null>}
 */
function waitForEarlyDashcamFailure(proc, getStderr, ms) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.off('close', onClose);
      resolve(msg);
    };
    const onClose = (code) => {
      const codeNum = typeof code === 'number' ? code : 1;
      const signed = codeNum > 0xffff ? codeNum - 0x100000000 : codeNum;
      if (signed === 0) {
        finish(null);
        return;
      }
      finish(formatDashcamFfmpegFailure(getStderr(), signed));
    };
    const timer = setTimeout(() => finish(null), ms);
    if (proc.exitCode != null) {
      onClose(proc.exitCode);
      return;
    }
    proc.once('close', onClose);
  });
}

function cleanupProcess() {
  if (pruneTimer) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
  stopClockOverlay();
  child = null;
  controller = null;
  status.startedAt = status.startedAt; // keep elapsed
  if (status.state === 'idle' || status.state === 'error') {
    status.elapsedSec = status.startedAt
      ? Math.max(0, Math.floor((Date.now() - status.startedAt) / 1000))
      : status.elapsedSec;
  }
}

/**
 * 녹화 중지.
 */
export async function stopDashcam() {
  if (!child && status.state !== 'recording' && status.state !== 'starting') {
    status.state = 'idle';
    return getDashcamStatus();
  }
  status.state = 'stopping';
  const proc = child;
  if (!proc) {
    status.state = 'idle';
    cleanupProcess();
    return getDashcamStatus();
  }

  try {
    // 정상 종료 유도 (stdin 'q')
    proc.stdin?.write('q');
  } catch {
    // ignore
  }

  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      resolve(undefined);
    }, 4000);
    proc.once('close', () => {
      clearTimeout(timer);
      resolve(undefined);
    });
  });

  status.state = 'idle';
  status.error = '';
  cleanupProcess();
  if (status.outputDir) pruneRecordings(status.outputDir, status.maxStorageGb);
  return getDashcamStatus();
}

export function getDefaultOutputDir() {
  return defaultOutputDir();
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 앱 부팅 후 자동 녹화 (설정이 켜져 있을 때만).
 * 장치 인식 대기·재시도 후 시작. 실패해도 앱은 계속 실행.
 */
export async function maybeAutoStartDashcam() {
  if (process.platform !== 'win32') return { started: false, reason: 'not-windows' };

  let prefs;
  try {
    prefs = getDashcamPrefs();
  } catch (err) {
    console.error('[dashcam] auto-start prefs 실패:', err);
    return { started: false, reason: 'prefs-error' };
  }

  if (!prefs.autoStartOnLaunch) return { started: false, reason: 'disabled' };
  if (!prefs.videoDevice) {
    console.warn('[dashcam] 자동 녹화: 비디오 장치가 저장되어 있지 않습니다.');
    return { started: false, reason: 'no-video-device' };
  }
  if (status.state === 'recording' || status.state === 'starting') {
    return { started: false, reason: 'already-running' };
  }

  const delaySec = prefs.autoStartDelaySec || AUTO_START_DELAY_DEFAULT_SEC;
  console.log(`[dashcam] 자동 녹화 ${delaySec}초 후 시도…`);
  await sleep(delaySec * 1000);

  const maxAttempts = 8;
  let lastError = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const devices = await listDshowDevices();
      if (!devices.video.includes(prefs.videoDevice)) {
        lastError = `비디오 장치를 아직 찾지 못함: ${prefs.videoDevice}`;
        console.warn(`[dashcam] 자동 녹화 재시도 ${attempt}/${maxAttempts}: ${lastError}`);
        await sleep(3000);
        continue;
      }
      if (prefs.audioDevice && !devices.audio.includes(prefs.audioDevice)) {
        // 마이크만 없으면 영상만으로 진행
        console.warn(`[dashcam] 오디오 장치 없음 → 영상만 녹화: ${prefs.audioDevice}`);
        prefs = { ...prefs, audioDevice: '' };
      }
      await startDashcam(prefs);
      console.log('[dashcam] 자동 녹화 시작됨');
      try {
        const { Notification } = await import('electron');
        if (Notification.isSupported()) {
          new Notification({
            title: 'USB 카메라 녹화',
            body: '앱 시작에 맞춰 자동 녹화를 시작했습니다.',
          }).show();
        }
      } catch {
        // ignore
      }
      return { started: true };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[dashcam] 자동 녹화 재시도 ${attempt}/${maxAttempts}: ${lastError}`);
      await sleep(3000);
    }
  }

  console.error('[dashcam] 자동 녹화 실패:', lastError);
  try {
    const { Notification } = await import('electron');
    if (Notification.isSupported()) {
      new Notification({
        title: 'USB 카메라 녹화',
        body: `자동 녹화를 시작하지 못했습니다.\n${lastError || '장치를 확인해 주세요.'}`,
      }).show();
    }
  } catch {
    // ignore
  }
  return { started: false, reason: lastError || 'failed' };
}
