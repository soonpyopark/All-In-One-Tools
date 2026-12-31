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
const RECORDING_EXTS = new Set(['.mp4', '.ts', '.mkv', '.avi', '.mov', '.webm']);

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
/** @type {{ fd: number, timer: ReturnType<typeof setInterval>, file: string } | null} */
let clockOverlay = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let rotateTimer = null;
/** @type {DashcamPrefs | null} */
let sessionPrefs = null;
/** @type {string} */
let sessionFfmpegPath = '';
/** @type {string} */
let activeTsPath = '';
/** 구간을 넘기려고 ffmpeg 를 멈추는 중이면 close 를 오류로 보지 않는다. */
let rotating = false;
/** @type {Promise<unknown> | null} */
let recoverLock = null;
/** @type {Promise<DashcamStatus> | null} */
let stopLock = null;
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
      const recordingNow =
        Boolean(activeTsPath) && path.resolve(full) === path.resolve(activeTsPath);
      return {
        name,
        path: full,
        size: st.size,
        mtime: st.mtimeMs,
        broken: recordingNow ? false : isBrokenRecording(full, ext, st.size),
        pending: ext === '.ts',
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
  if (clockOverlay) return clockOverlayFilter();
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
  clockOverlay = { fd, timer, file };
  return clockOverlayFilter();
}

function clockOverlayFilter() {
  const file = clockOverlay?.file || statePath('dashcam', 'overlay-time.txt');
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

/** 녹화 구간 파일 이름. 예: rec_20261231_092600 */
function recordingBaseName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `rec_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/**
 * MP4 에 재생용 색인(moov) 또는 조각(moof)이 있는지 본다.
 * 갑자기 끊긴 일반 MP4 는 mdat 만 있고 moov 가 없다.
 * @param {string} filePath
 */
function mp4HasIndex(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(16);
    let offset = 0;
    while (offset + 8 <= size) {
      fs.readSync(fd, buf, 0, 8, offset);
      let boxSize = buf.readUInt32BE(0);
      const type = buf.toString('ascii', 4, 8);
      let header = 8;
      if (boxSize === 1) {
        if (offset + 16 > size) return false;
        fs.readSync(fd, buf, 0, 8, offset + 8);
        const big = buf.readBigUInt64BE(0);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return false;
        boxSize = Number(big);
        header = 16;
      } else if (boxSize === 0) {
        boxSize = size - offset;
      }
      if (boxSize < header) return false;
      if (type === 'moov' || type === 'moof') return true;
      if (offset + boxSize > size) return false;
      offset += boxSize;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * @param {string} filePath
 * @param {string} ext
 * @param {number} size
 */
function isBrokenRecording(filePath, ext, size) {
  if (size <= 0) return true;
  if (ext === '.mp4') return !mp4HasIndex(filePath);
  return false;
}

/**
 * 완료된 TS 를 같은 이름의 MP4 로 옮긴다. 성공하면 TS 를 지운다.
 * @param {string} tsPath
 */
async function remuxTsToMp4(tsPath) {
  const source = path.resolve(tsPath);
  if (!fs.existsSync(source)) return '';
  const stat = fs.statSync(source);
  if (!stat.isFile() || stat.size <= 0) {
    try {
      fs.unlinkSync(source);
    } catch {
      // ignore
    }
    return '';
  }
  const mp4Path = source.replace(/\.ts$/i, '.mp4');
  if (fs.existsSync(mp4Path) && mp4HasIndex(mp4Path)) {
    try {
      fs.unlinkSync(source);
    } catch {
      // ignore
    }
    return mp4Path;
  }
  let ffmpegPath;
  try {
    ffmpegPath = resolveFfmpegBinary().path;
  } catch (err) {
    console.warn('[dashcam] TS 변환용 ffmpeg 없음:', err);
    return '';
  }
  const tempPath = `${mp4Path}.partial`;
  try {
    const result = await runFfmpeg(ffmpegPath, [
      '-hide_banner',
      '-y',
      '-i',
      source,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      tempPath,
    ]);
    if (result.code !== 0 || !fs.existsSync(tempPath) || !mp4HasIndex(tempPath)) {
      throw new Error(result.stderr.trim() || 'TS 변환 실패');
    }
    fs.renameSync(tempPath, mp4Path);
    fs.unlinkSync(source);
    return mp4Path;
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // ignore
    }
    console.warn('[dashcam] TS → MP4 변환 실패:', source, err);
    return '';
  }
}

/**
 * 색인이 없는 MP4 를 다시 저장해 본다. 예전 녹화 방식이 끊긴 파일은 실패할 수 있다.
 * @param {string} mp4Path
 */
async function tryRepairMp4(mp4Path) {
  if (mp4HasIndex(mp4Path)) return true;
  let ffmpegPath;
  try {
    ffmpegPath = resolveFfmpegBinary().path;
  } catch {
    return false;
  }
  const tempPath = `${mp4Path}.partial`;
  try {
    const result = await runFfmpeg(ffmpegPath, [
      '-hide_banner',
      '-y',
      '-err_detect',
      'ignore_err',
      '-i',
      mp4Path,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      tempPath,
    ]);
    if (result.code !== 0 || !fs.existsSync(tempPath) || !mp4HasIndex(tempPath)) return false;
    fs.renameSync(tempPath, mp4Path);
    return true;
  } catch {
    return false;
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // ignore
    }
  }
}

/**
 * 끊긴 녹화를 재생 가능한 MP4 로 마무리한다. 녹화 중인 TS 는 건드리지 않는다.
 * @param {string} [dir]
 */
export async function recoverDashcamRecordings(dir) {
  if (recoverLock) return recoverLock;
  recoverLock = recoverDashcamRecordingsNow(dir).finally(() => {
    recoverLock = null;
  });
  return recoverLock;
}

/** @param {string} [dir] */
async function recoverDashcamRecordingsNow(dir) {
  const folder = path.resolve(String(dir || getDashcamPrefs().outputDir || defaultOutputDir()));
  if (!fs.existsSync(folder)) return { recovered: [], failed: [] };
  /** @type {string[]} */
  const recovered = [];
  /** @type {string[]} */
  const failed = [];
  for (const name of fs.readdirSync(folder)) {
    const full = path.join(folder, name);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    if (ext === '.ts') {
      if (activeTsPath && path.resolve(full) === path.resolve(activeTsPath)) continue;
      const mp4 = await remuxTsToMp4(full);
      if (mp4) recovered.push(mp4);
      else if (fs.existsSync(full)) failed.push(full);
      continue;
    }
    if (ext === '.mp4' && !mp4HasIndex(full)) {
      const ok = await tryRepairMp4(full);
      if (ok) recovered.push(full);
      else failed.push(full);
    }
  }
  return { recovered, failed };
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
 * @param {DashcamPrefs} prefs
 * @param {string} outputPath
 */
function buildRecordArgs(prefs, outputPath) {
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
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p');
  if (prefs.audioDevice) {
    args.push('-c:a', 'aac', '-b:a', '128k');
  } else {
    args.push('-an');
  }
  // segment muxer 는 구간이 끝나기 전까지 파일을 비워 두므로, 끊기면 통째로 사라진다.
  // TS 는 녹화 중에도 바로 기록되고, 강제 종료 뒤에도 재생·MP4 변환이 된다.
  args.push('-flush_packets', '1', '-f', 'mpegts', outputPath);
  return args;
}

/**
 * @param {import('node:child_process').ChildProcessWithoutNullStreams} proc
 * @param {number} [timeoutMs]
 */
function waitForFfmpegExit(proc, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (proc.exitCode != null) {
      resolve(undefined);
      return;
    }
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      resolve(undefined);
    }, timeoutMs);
    proc.once('close', () => {
      clearTimeout(timer);
      resolve(undefined);
    });
  });
}

/** @param {import('node:child_process').ChildProcessWithoutNullStreams} proc */
function requestFfmpegStop(proc) {
  try {
    proc.stdin?.write('q');
  } catch {
    // ignore
  }
}

function scheduleRotate() {
  if (rotateTimer) clearTimeout(rotateTimer);
  const seconds = status.segmentSeconds || SEGMENT_DEFAULT_SECONDS;
  rotateTimer = setTimeout(() => {
    void rotateSegment();
  }, seconds * 1000);
}

/**
 * 한 구간을 TS 로 연다.
 * @param {{ waitReady?: boolean }} [opts]
 */
async function spawnSegment(opts = {}) {
  const prefs = sessionPrefs;
  if (!prefs) throw new Error('녹화 설정이 없습니다.');
  const outputDir = status.outputDir;
  const tsPath = path.join(outputDir, `${recordingBaseName()}.ts`);
  activeTsPath = tsPath;
  status.currentFile = tsPath;
  status.filesWritten += 1;

  let stderrBuf = '';
  const proc = spawn(sessionFfmpegPath, buildRecordArgs(prefs, tsPath), {
    cwd: outputDir,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child = proc;

  proc.stderr.on('data', (buf) => {
    stderrBuf += String(buf);
    if (stderrBuf.length > 32_000) stderrBuf = stderrBuf.slice(-24_000);
  });

  proc.on('error', (err) => {
    if (child !== proc) return;
    status.state = 'error';
    status.error =
      err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT'
        ? 'ffmpeg 실행 파일을 찾을 수 없습니다. 환경설정에서 폴더를 지정해 주세요.'
        : err instanceof Error
          ? err.message
          : String(err);
    child = null;
  });

  proc.on('close', (code) => {
    if (child !== proc) return;
    child = null;
    if (rotating || status.state === 'stopping') return;
    if (status.state === 'recording' || status.state === 'starting') {
      const codeNum = typeof code === 'number' ? code : 1;
      const signed = codeNum > 0xffff ? codeNum - 0x100000000 : codeNum;
      if (signed !== 0) {
        status.state = 'error';
        status.error = formatDashcamFfmpegFailure(stderrBuf, signed);
      } else {
        status.state = 'idle';
      }
      const finishedTs = activeTsPath;
      activeTsPath = '';
      cleanupProcess();
      void remuxTsToMp4(finishedTs).finally(() => {
        if (status.outputDir) pruneRecordings(status.outputDir, status.maxStorageGb);
      });
    }
  });

  if (opts.waitReady) {
    const earlyFail = await waitForEarlyDashcamFailure(proc, () => stderrBuf, 2200);
    if (earlyFail) throw new Error(earlyFail);
  }
}

async function rotateSegment() {
  if (status.state !== 'recording' || rotating) return;
  rotating = true;
  const proc = child;
  const finishedTs = activeTsPath;
  try {
    if (proc) {
      requestFfmpegStop(proc);
      await waitForFfmpegExit(proc);
    }
    child = null;
    activeTsPath = '';
    if (finishedTs) await remuxTsToMp4(finishedTs);
    if (status.state !== 'recording') return;
    await spawnSegment();
    scheduleRotate();
    if (status.outputDir) pruneRecordings(status.outputDir, status.maxStorageGb);
  } catch (err) {
    status.state = 'error';
    status.error = err instanceof Error ? err.message : String(err);
    cleanupProcess();
  } finally {
    rotating = false;
  }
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
  await recoverDashcamRecordings(outputDir);

  const segmentSeconds = clampSegmentSeconds(prefs.segmentSeconds);
  const maxStorageGb = clampStorageGb(prefs.maxStorageGb);

  try {
    sessionFfmpegPath = resolveFfmpegBinary().path;
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err));
  }

  sessionPrefs = prefs;
  rotating = false;
  status = {
    id: randomUUID(),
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

  try {
    await spawnSegment({ waitReady: true });
  } catch (err) {
    status.state = 'error';
    status.error = err instanceof Error ? err.message : String(err);
    const proc = child;
    const failedTs = activeTsPath;
    if (proc) {
      requestFfmpegStop(proc);
      await waitForFfmpegExit(proc);
    }
    child = null;
    activeTsPath = '';
    cleanupProcess();
    if (failedTs) await remuxTsToMp4(failedTs);
    throw new Error(status.error);
  }

  status.state = 'recording';
  controller.signal.addEventListener(
    'abort',
    () => {
      void stopDashcam();
    },
    { once: true },
  );

  pruneTimer = setInterval(() => {
    if (status.state !== 'recording') return;
    pruneRecordings(outputDir, maxStorageGb);
    if (status.startedAt) {
      status.elapsedSec = Math.max(0, Math.floor((Date.now() - status.startedAt) / 1000));
    }
  }, 15_000);
  scheduleRotate();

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
  if (rotateTimer) {
    clearTimeout(rotateTimer);
    rotateTimer = null;
  }
  stopClockOverlay();
  child = null;
  controller = null;
  sessionPrefs = null;
  activeTsPath = '';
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
  if (stopLock) return stopLock;
  stopLock = stopDashcamNow().finally(() => {
    stopLock = null;
  });
  return stopLock;
}

async function stopDashcamNow() {
  if (!child && status.state !== 'recording' && status.state !== 'starting' && !rotating) {
    status.state = 'idle';
    return getDashcamStatus();
  }
  status.state = 'stopping';
  if (rotateTimer) {
    clearTimeout(rotateTimer);
    rotateTimer = null;
  }
  const proc = child;
  const finishedTs = activeTsPath;
  const outputDir = status.outputDir;
  if (proc) {
    requestFfmpegStop(proc);
    await waitForFfmpegExit(proc);
  }
  child = null;
  activeTsPath = '';
  if (finishedTs) await remuxTsToMp4(finishedTs);
  if (outputDir) await recoverDashcamRecordings(outputDir);

  status.state = 'idle';
  status.error = '';
  cleanupProcess();
  if (outputDir) pruneRecordings(outputDir, status.maxStorageGb);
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
