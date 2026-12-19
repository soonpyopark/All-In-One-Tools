/**
 * MR 제작(보컬 제거) 기능 관련 상수 및 유틸리티.
 */

// 음성 분리 엔진
export const MR_ENGINES = {
  /** 배포 번들 내장 (sherpa-onnx UVR ONNX) — pip 불필요 */
  BUILTIN: 'builtin',
  AUDIO_SEPARATOR: 'audio-separator',
  DEMUCS: 'demucs',
};

// 모델 타입
export const MR_MODEL_TYPES = {
  HTDEMUCS: 'htdemucs', // 고품질 Demucs 모델
  MDX: 'mdx', // MDX-Net 기반
  MDX_EXTRA: 'mdx_extra',
  BASIC: 'basic', // 경량 모델
};

// 분리 모드
export const MR_SEPARATION_MODES = {
  MR_ONLY: 'mr-only', // MR만 추출
  VOCALS_MR: 'vocals-mr', // 보컬과 MR 모두 추출
};

// 기본 MR 옵션
export const DEFAULT_MR_OPTIONS = {
  engine: MR_ENGINES.BUILTIN,
  modelType: MR_MODEL_TYPES.HTDEMUCS,
  separationMode: MR_SEPARATION_MODES.MR_ONLY,
  exportMrToPlayer: true, // 분리된 MR을 즉시 플레이어에 로드
  exportFormat: 'mp4', // 'wav' | 'mp3' | 'mp4'
  keepTemporary: false, // 임시 파일 보관
};

// 트랙 타입
export const TRACK_TYPES = {
  ORIGINAL: 'original',
  SEPARATED_VOCALS: 'separated-vocals',
  SEPARATED_MR: 'separated-mr',
};

// UI 모드
export const ADJUST_MODES = {
  PITCH_VOLUME: 'pitch-volume',
  MR_CREATION: 'mr-creation',
};

/** @param {Record<string, unknown>} [raw] */
export function normalizeMrOptions(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const engine = Object.values(MR_ENGINES).includes(src.engine)
    ? src.engine
    : MR_ENGINES.BUILTIN;
  const modelType = Object.values(MR_MODEL_TYPES).includes(src.modelType)
    ? src.modelType
    : MR_MODEL_TYPES.HTDEMUCS;
  const separationMode = Object.values(MR_SEPARATION_MODES).includes(src.separationMode)
    ? src.separationMode
    : MR_SEPARATION_MODES.MR_ONLY;
  /** @type {'wav' | 'mp3' | 'mp4'} */
  let exportFormat = 'mp4';
  if (src.exportFormat === 'wav' || src.exportFormat === 'mp3' || src.exportFormat === 'mp4') {
    exportFormat = src.exportFormat;
  }

  return {
    engine,
    modelType,
    separationMode,
    exportMrToPlayer: Boolean(src.exportMrToPlayer),
    exportFormat,
    keepTemporary: Boolean(src.keepTemporary),
  };
}
