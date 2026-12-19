import fs from 'node:fs';
import path from 'node:path';
import {
  checkEngineAvailability,
  createTempDir,
  cleanupTempDir,
  extractMrFromSeparated,
  mixMrStems,
  runAudioSeparator,
  runBuiltinOnnx,
  runDemucs,
} from '../services/mrService.js';
import {
  DEFAULT_MR_OPTIONS,
  MR_ENGINES,
  normalizeMrOptions,
} from '../../shared/mrConstants.js';
import { probeMediaFile, runFfmpeg, resolveFfprobeBinary } from '../ffmpegService.js';

const VIDEO_EXTS = ['.mp4', '.ts', '.mkv', '.mov', '.avi', '.webm', '.m4v'];
const AUDIO_EXTS = ['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac'];

/**
 * 입력 파일에 비디오 스트림이 있는지 확인.
 * @param {string} ffprobePath
 * @param {string} inputPath
 */
async function hasVideoStream(ffprobePath, inputPath) {
  try {
    const result = await runFfmpeg(ffprobePath, [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      inputPath,
    ]);
    return result.code === 0 && String(result.stdout).trim() === 'video';
  } catch {
    return false;
  }
}

/**
 * 영상에서 오디오만 WAV로 추출 (보컬 분리 엔진 입력용).
 * @param {string} ffmpegPath
 * @param {string} inputPath
 * @param {string} wavPath
 * @param {AbortSignal} [signal]
 */
async function extractAudioToWav(ffmpegPath, inputPath, wavPath, signal) {
  const args = [
    '-y',
    '-i',
    inputPath,
    '-vn',
    '-acodec',
    'pcm_s16le',
    '-ar',
    '44100',
    '-ac',
    '2',
    wavPath,
  ];
  const result = await runFfmpeg(ffmpegPath, args, { signal });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim().split(/\r?\n/).slice(-8).join('\n') ||
        '영상에서 오디오를 추출하지 못했습니다.',
    );
  }
  if (!fs.existsSync(wavPath)) {
    throw new Error('추출된 오디오 파일이 생성되지 않았습니다.');
  }
}

/**
 * 분리 직후 WAV를 리샘플·타임스탬프 정리해 끊김을 줄인다.
 * @param {string} ffmpegPath
 * @param {string} inputWav
 * @param {string} outputWav
 * @param {AbortSignal} [signal]
 */
async function smoothMrWav(ffmpegPath, inputWav, outputWav, signal) {
  const args = [
    '-y',
    '-i',
    inputWav,
    '-af',
    'aresample=44100:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    outputWav,
  ];
  const result = await runFfmpeg(ffmpegPath, args, { signal });
  if (result.code !== 0) {
    // 실패 시 원본을 그대로 쓴다
    fs.copyFileSync(inputWav, outputWav);
  }
}

/**
 * 영상 비디오 스트림에 MR 오디오를 삽입해 영상으로 저장.
 * @param {string} ffmpegPath
 * @param {string} videoPath
 * @param {string} mrAudioPath
 * @param {string} outputPath
 * @param {AbortSignal} [signal]
 */
async function replaceAudioInVideo(ffmpegPath, videoPath, mrAudioPath, outputPath, signal) {
  const outExt = path.extname(outputPath).toLowerCase();
  /** @type {string[]} */
  const audioCodec =
    outExt === '.webm'
      ? ['-c:a', 'libopus', '-b:a', '192k']
      : ['-c:a', 'aac', '-b:a', '192k', '-aac_coder', 'twoloop'];

  // 영상 길이에 맞춰 패딩/자르기 → -shortest 로 중간에 잘리는 현상 완화
  const media = await probeMediaFile(videoPath);
  const duration =
    media.ok && Number.isFinite(media.durationSec) && media.durationSec > 0
      ? media.durationSec
      : null;

  /** @type {string[]} */
  const args = [
    '-y',
    '-i',
    videoPath,
    '-i',
    mrAudioPath,
    '-filter_complex',
    // async 리샘플로 타임스탬프 구멍을 메우고, 영상보다 짧으면 무음 패딩
    '[1:a]aformat=sample_fmts=fltp:channel_layouts=stereo,aresample=44100:async=1:first_pts=0,apad[a]',
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    ...audioCodec,
  ];
  if (duration != null) {
    args.push('-t', duration.toFixed(3));
  }
  if (outExt === '.mp4' || outExt === '.m4v' || outExt === '.mov') {
    args.push('-movflags', '+faststart');
  }
  args.push(outputPath);

  const result = await runFfmpeg(ffmpegPath, args, { signal });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim().split(/\r?\n/).slice(-8).join('\n') ||
        '영상에 MR 오디오를 넣지 못했습니다.',
    );
  }
}

/**
 * WAV → MP3 변환.
 * @param {string} ffmpegPath
 * @param {string} wavPath
 * @param {string} mp3Path
 * @param {AbortSignal} [signal]
 */
async function wavToMp3(ffmpegPath, wavPath, mp3Path, signal) {
  const args = ['-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '192k', mp3Path];
  const result = await runFfmpeg(ffmpegPath, args, { signal });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim().split(/\r?\n/).slice(-8).join('\n') || 'MP3 변환에 실패했습니다.',
    );
  }
}

/** @type {import('./registry.js').ConverterDefinition} */
export const separateVocals = {
  id: 'separate-vocals',
  label: 'MR 제작 (보컬 제거)',
  description:
    '음성 분리 AI로 보컬을 제거하고 MR을 만듭니다. 영상 입력 시 원본 영상에 MR 오디오를 넣어 영상으로 저장합니다.',
  inputExts: [...AUDIO_EXTS, ...VIDEO_EXTS],
  outputExt: '.wav',
  optionProfile: 'mr-creation',
  defaultOptions: DEFAULT_MR_OPTIONS,
  normalizeOptions: normalizeMrOptions,

  /**
   * @param {string} inputPath
   * @param {Record<string, unknown>} [options]
   */
  resolveOutputExt(inputPath, options) {
    const opts = normalizeMrOptions(options);
    if (opts.exportFormat === 'mp4') return '.mp4';
    if (opts.exportFormat === 'mp3') return '.mp3';
    return '.wav';
  },

  /**
   * @param {import('./registry.js').ConverterRunContext} ctx
   */
  async run({ inputPath, outputPath, options, signal, onProgress, ffmpegPath }) {
    const opts = normalizeMrOptions(options);

    const availability = await checkEngineAvailability(opts.engine);
    if (!availability.available) {
      throw new Error(
        `음성 분리 엔진을 사용할 수 없습니다 (${opts.engine}): ${availability.reason || '알 수 없는 오류'}`,
      );
    }

    onProgress?.(0.02);

    const tempDir = createTempDir();
    let success = false;

    try {
      const ffprobePath = resolveFfprobeBinary().path;
      const byExt = VIDEO_EXTS.includes(path.extname(inputPath).toLowerCase());
      const hasVideo = byExt || (await hasVideoStream(ffprobePath, inputPath));

      // 1) 분리 엔진 입력용 WAV 준비 (영상·압축 음원 모두 PCM WAV로)
      let audioForSeparation = inputPath;
      const needWav =
        hasVideo || path.extname(inputPath).toLowerCase() !== '.wav';
      if (needWav) {
        onProgress?.(0.05);
        audioForSeparation = path.join(tempDir, 'source_audio.wav');
        await extractAudioToWav(ffmpegPath, inputPath, audioForSeparation, signal);
      }
      onProgress?.(0.12);

      // 2) 보컬 분리
      const separateDir = path.join(tempDir, 'separated');
      fs.mkdirSync(separateDir, { recursive: true });

      const progressWrap = (ratio) => {
        // 12% ~ 80%
        onProgress?.(0.12 + Math.min(1, Math.max(0, ratio)) * 0.68);
      };

      let mrWavPath;
      if (opts.engine === MR_ENGINES.BUILTIN || opts.engine === 'onnx' || opts.engine === 'builtin-onnx') {
        const result = await runBuiltinOnnx({
          inputPath: audioForSeparation,
          outputDir: separateDir,
          modelType: opts.modelType,
          signal,
          onProgress: progressWrap,
        });
        if (!result?.success) throw new Error('음성 분리 실패');
        mrWavPath = result.mrPath;
        if (!mrWavPath || !fs.existsSync(mrWavPath)) {
          const found = await extractMrFromSeparated(separateDir, opts.engine);
          mrWavPath = found?.mrPath;
        }
      } else if (opts.engine === MR_ENGINES.AUDIO_SEPARATOR) {
        const result = await runAudioSeparator({
          inputPath: audioForSeparation,
          outputDir: separateDir,
          modelType: opts.modelType,
          signal,
          onProgress: progressWrap,
        });
        if (!result?.success) throw new Error('음성 분리 실패');
        const mrInfo = await extractMrFromSeparated(separateDir, opts.engine);
        if (!mrInfo) throw new Error('분리된 MR 파일을 찾을 수 없습니다.');
        mrWavPath = mrInfo.mrPath;
        if (mrInfo.mrStemPaths?.length > 1) {
          const mixed = path.join(tempDir, 'mr_mixed.wav');
          await mixMrStems(mrInfo.mrStemPaths, mixed, ffmpegPath, signal);
          mrWavPath = mixed;
        }
      } else if (opts.engine === MR_ENGINES.DEMUCS) {
        const result = await runDemucs({
          inputPath: audioForSeparation,
          outputDir: separateDir,
          modelType: opts.modelType,
          signal,
          onProgress: progressWrap,
        });
        if (!result?.success) throw new Error('음성 분리 실패');
        const mrInfo = await extractMrFromSeparated(separateDir, opts.engine);
        if (!mrInfo) throw new Error('분리된 MR 파일을 찾을 수 없습니다.');
        mrWavPath = mrInfo.mrPath;
        if (mrInfo.mrStemPaths?.length > 1) {
          const mixed = path.join(tempDir, 'mr_mixed.wav');
          await mixMrStems(mrInfo.mrStemPaths, mixed, ffmpegPath, signal);
          mrWavPath = mixed;
        }
      } else {
        throw new Error(`지원하지 않는 엔진: ${opts.engine}`);
      }

      if (!mrWavPath || !fs.existsSync(mrWavPath)) {
        throw new Error('분리된 MR 파일을 찾을 수 없습니다.');
      }

      // 분리 결과 타임스탬프/샘플레이트 정리 (뚝뚝 끊김 완화)
      const smoothedWav = path.join(tempDir, 'mr_smooth.wav');
      await smoothMrWav(ffmpegPath, mrWavPath, smoothedWav, signal);
      mrWavPath = smoothedWav;
      onProgress?.(0.9);

      fs.mkdirSync(path.dirname(outputPath), { recursive: true });

      // 4) 출력 형식에 따라 저장
      const outExt = path.extname(outputPath).toLowerCase();
      const wantVideo = opts.exportFormat === 'mp4' || outExt === '.mp4';

      if (wantVideo) {
        if (!hasVideo) {
          throw new Error('MP4 출력은 영상 파일 입력일 때만 가능합니다. WAV/MP3를 선택하거나 영상을 넣어 주세요.');
        }
        await replaceAudioInVideo(ffmpegPath, inputPath, mrWavPath, outputPath, signal);
      } else if (opts.exportFormat === 'mp3' || outExt === '.mp3') {
        await wavToMp3(ffmpegPath, mrWavPath, outputPath, signal);
      } else {
        fs.copyFileSync(mrWavPath, outputPath);
      }

      success = true;
      onProgress?.(1);

      if (!fs.existsSync(outputPath)) {
        throw new Error('출력 파일이 생성되지 않았습니다.');
      }
    } finally {
      if (!opts.keepTemporary) cleanupTempDir(tempDir);
      if (!success && fs.existsSync(outputPath)) {
        try {
          fs.unlinkSync(outputPath);
        } catch {
          // ignore
        }
      }
    }
  },
};
