/**
 * USB 카메라 블랙박스 녹화 상수.
 */

/** 분할 시간(초) — UI는 분 단위(10분 기본·10분 스텝) */
export const SEGMENT_MIN_SECONDS = 600; // 10분
export const SEGMENT_MAX_SECONDS = 3600; // 60분
export const SEGMENT_DEFAULT_SECONDS = 600; // 10분
export const SEGMENT_STEP_SECONDS = 600; // 10분 단위

/** 앱 시작 후 자동 녹화 지연(초) */
export const AUTO_START_DELAY_MIN_SEC = 5;
export const AUTO_START_DELAY_MAX_SEC = 120;
export const AUTO_START_DELAY_DEFAULT_SEC = 30;

/** 최대 저장 용량(GB) */
export const STORAGE_MIN_GB = 0.5;
export const STORAGE_MAX_GB = 500;
export const STORAGE_DEFAULT_GB = 10;

/** @param {unknown} value */
export function clampSegmentSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return SEGMENT_DEFAULT_SECONDS;
  const clamped = Math.min(SEGMENT_MAX_SECONDS, Math.max(SEGMENT_MIN_SECONDS, Math.round(n)));
  // 10분 단위로 맞춤
  const stepped = Math.round(clamped / SEGMENT_STEP_SECONDS) * SEGMENT_STEP_SECONDS;
  return Math.min(SEGMENT_MAX_SECONDS, Math.max(SEGMENT_MIN_SECONDS, stepped));
}

/** @param {unknown} value */
export function clampStorageGb(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return STORAGE_DEFAULT_GB;
  const rounded = Math.round(n * 10) / 10;
  return Math.min(STORAGE_MAX_GB, Math.max(STORAGE_MIN_GB, rounded));
}

/** @param {unknown} value */
export function clampAutoStartDelaySec(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return AUTO_START_DELAY_DEFAULT_SEC;
  return Math.min(
    AUTO_START_DELAY_MAX_SEC,
    Math.max(AUTO_START_DELAY_MIN_SEC, Math.round(n)),
  );
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * 녹화 화면 시간 표시. 예: `2026.12.28.(mon) 09:03:02` — 항상 같은 길이.
 * @param {Date} [date]
 */
export function formatDashcamTimestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}.${p(date.getMonth() + 1)}.${p(date.getDate())}.` +
    `(${WEEKDAYS[date.getDay()]}) ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
  );
}

/**
 * @param {Record<string, unknown>} [raw]
 */
export function normalizeDashcamOptions(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    videoDevice: typeof src.videoDevice === 'string' ? src.videoDevice.trim() : '',
    audioDevice: typeof src.audioDevice === 'string' ? src.audioDevice.trim() : '',
    outputDir: typeof src.outputDir === 'string' ? src.outputDir.trim() : '',
    segmentSeconds: clampSegmentSeconds(src.segmentSeconds),
    maxStorageGb: clampStorageGb(src.maxStorageGb),
    autoStartOnLaunch: Boolean(src.autoStartOnLaunch),
    autoStartDelaySec: clampAutoStartDelaySec(src.autoStartDelaySec),
    timestampOverlay: src.timestampOverlay === undefined ? true : Boolean(src.timestampOverlay),
  };
}
