import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { MR_ENGINES, MR_MODEL_TYPES } from '../../shared/mrConstants.js';
import { checkBuiltinMrModel, resolveUvrModelPath } from '../mr/models.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * @typedef {{
 *   engine: string,
 *   modelType: string,
 *   inputPath: string,
 *   outputDir: string,
 *   signal?: AbortSignal,
 *   onProgress?: (ratio: number) => void,
 * }} MrSeparationContext
 */

/**
 * 음성 분리 엔진 가용성 체크.
 * @param {string} engine
 * @returns {Promise<{ available: boolean, reason?: string }>}
 */
export async function checkEngineAvailability(engine) {
  try {
    if (engine === MR_ENGINES.BUILTIN || engine === 'onnx' || engine === 'builtin-onnx') {
      const status = checkBuiltinMrModel();
      return status.available
        ? { available: true }
        : { available: false, reason: status.reason };
    }
    if (engine === MR_ENGINES.AUDIO_SEPARATOR) {
      return await checkAudioSeparatorAvailability();
    }
    if (engine === MR_ENGINES.DEMUCS) {
      return await checkDemucsAvailability();
    }
    return { available: false, reason: `알 수 없는 엔진: ${engine}` };
  } catch (err) {
    return {
      available: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 내장 ONNX(UVR) 워커 스크립트 경로.
 * asar 안에서는 실행이 어려워 unpacked 경로를 우선한다.
 */
function resolveWorkerScript() {
  const candidates = [
    path.join(__dirname, 'mrOnnxWorker.cjs'),
    // electron-builder asarUnpack → app.asar.unpacked/…
    path.join(__dirname.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`), 'mrOnnxWorker.cjs'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

/**
 * 배포본에 포함된 UVR ONNX 엔진으로 분리.
 * inputPath는 WAV여야 하며, outputDir에 no_vocals.wav(MR)를 쓴다.
 * @param {MrSeparationContext} ctx
 */
export async function runBuiltinOnnx(ctx) {
  const { inputPath, outputDir, signal, onProgress } = ctx;
  const modelCheck = checkBuiltinMrModel();
  if (!modelCheck.available) {
    throw new Error(modelCheck.reason || '내장 MR 모델을 찾을 수 없습니다.');
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const mrOut = path.join(outputDir, 'no_vocals.wav');
  const workerScript = resolveWorkerScript();
  if (!fs.existsSync(workerScript)) {
    throw new Error(`MR 워커 스크립트를 찾을 수 없습니다.\n${workerScript}`);
  }

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
  };

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(process.execPath, [workerScript, resolveUvrModelPath(), inputPath, mrOut], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    let stderr = '';
    let settled = false;
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(result);
    };

    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(new Error('음성 분리가 취소되었습니다.'));
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (buf) => {
      const lines = String(buf).split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          const msg = JSON.parse(line);
          if (typeof msg.progress === 'number') onProgress?.(msg.progress);
          if (msg.error) finish(new Error(msg.error));
          if (msg.ok) {
            if (!fs.existsSync(mrOut)) {
              finish(new Error('MR 출력 파일이 생성되지 않았습니다.'));
              return;
            }
            onProgress?.(1);
            finish(null, { success: true, mrPath: mrOut });
          }
        } catch {
          // non-json line
        }
      }
    });
    child.stderr.on('data', (buf) => {
      stderr += String(buf);
    });
    child.on('error', (err) => finish(err));
    child.on('close', (code) => {
      if (settled) return;
      if (code === 0 && fs.existsSync(mrOut)) {
        onProgress?.(1);
        finish(null, { success: true, mrPath: mrOut });
      } else {
        finish(
          new Error(
            stderr.trim().split(/\r?\n/).slice(-12).join('\n') ||
              `내장 MR 엔진 실패 (종료 코드: ${code})`,
          ),
        );
      }
    });
  });
}

/**
 * audio-separator Python 패키지 가용성 확인.
 * @private
 */
async function checkAudioSeparatorAvailability() {
  return new Promise((resolve) => {
    const child = spawn('python', ['-m', 'audio_separator', '--version'], {
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let resolved = false;
    const finish = (available, reason) => {
      if (resolved) return;
      resolved = true;
      try {
        child.kill();
      } catch {}
      resolve({ available, reason });
    };

    setTimeout(() => finish(false, '타임아웃'), 5000);
    child.on('close', (code) => {
      if (!resolved) {
        if (code === 0) {
          finish(true);
        } else {
          finish(false, 'audio-separator를 찾을 수 없습니다. pip로 설치해 주세요.');
        }
      }
    });
    child.on('error', (err) => {
      finish(false, err.message);
    });
  });
}

/**
 * Demucs 가용성 확인.
 * @private
 */
async function checkDemucsAvailability() {
  return new Promise((resolve) => {
    const child = spawn('python', ['-c', 'import demucs; print("ok")'], {
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let resolved = false;
    const finish = (available, reason) => {
      if (resolved) return;
      resolved = true;
      try {
        child.kill();
      } catch {}
      resolve({ available, reason });
    };

    setTimeout(() => finish(false, '타임아웃'), 5000);
    child.on('close', (code) => {
      if (!resolved) {
        if (code === 0) {
          finish(true);
        } else {
          finish(false, 'Demucs를 찾을 수 없습니다. pip로 설치해 주세요.');
        }
      }
    });
    child.on('error', (err) => {
      finish(false, err.message);
    });
  });
}

/**
 * audio-separator를 사용한 음성 분리.
 * @private
 * @param {MrSeparationContext} ctx
 */
export async function runAudioSeparator(ctx) {
  const { inputPath, outputDir, modelType, signal, onProgress } = ctx;

  return new Promise((resolve, reject) => {
    // 모델 타입을 audio-separator 인자에 맞춤
    const model =
      modelType === MR_MODEL_TYPES.HTDEMUCS
        ? 'htdemucs'
        : modelType === MR_MODEL_TYPES.MDX
          ? 'mdx'
          : 'htdemucs'; // 기본값

    // 명령: python -m audio_separator --model_name {model} --input_file {inputPath} --output_dir {outputDir}
    const args = [
      '-m',
      'audio_separator',
      '--model_name',
      model,
      '--input_file',
      inputPath,
      '--output_dir',
      outputDir,
      '--normalization',
      '0.9',
    ];

    let child;
    try {
      child = spawn('python', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    let stderr = '';
    let settled = false;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(result);
    };

    const onAbort = () => {
      try {
        child.kill();
      } catch {}
      finish(new Error('음성 분리가 취소되었습니다.'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (buf) => {
      const text = String(buf);
      // audio-separator는 진행률을 별도로 출력하지 않으므로 간단한 진행 추적만 함
      if (onProgress && text.includes('Processing')) {
        onProgress(0.5);
      }
    });

    child.stderr.on('data', (buf) => {
      stderr += String(buf);
      if (onProgress) {
        // stderr에서 진행 정보 추출 시도
        if (stderr.includes('Processing')) onProgress(0.7);
      }
    });

    child.on('error', (err) => {
      finish(err);
    });

    child.on('close', (code) => {
      if (!settled) {
        if (code === 0) {
          onProgress?.(1);
          finish(null, { success: true });
        } else {
          finish(
            new Error(
              stderr.trim() || `audio-separator 실패 (종료 코드: ${code})`
            )
          );
        }
      }
    });
  });
}

/**
 * Demucs를 사용한 음성 분리.
 * @private
 * @param {MrSeparationContext} ctx
 */
export async function runDemucs(ctx) {
  const { inputPath, outputDir, modelType, signal, onProgress } = ctx;

  return new Promise((resolve, reject) => {
    // 모델 타입을 Demucs 모델 이름으로 변환
    const model =
      modelType === MR_MODEL_TYPES.HTDEMUCS
        ? 'htdemucs'
        : modelType === MR_MODEL_TYPES.MDX
          ? 'mdx_extra'
          : modelType === MR_MODEL_TYPES.BASIC
            ? 'basic'
            : 'htdemucs';

    // --two-stems=vocals → vocals.wav + no_vocals.wav (MR) 생성
    const args = [
      '-m',
      'demucs.separate',
      '-n',
      model,
      '--two-stems',
      'vocals',
      '-o',
      outputDir,
      inputPath,
    ];

    let child;
    try {
      child = spawn('python', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    let stderr = '';
    let settled = false;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(result);
    };

    const onAbort = () => {
      try {
        child.kill();
      } catch {}
      finish(new Error('음성 분리가 취소되었습니다.'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (buf) => {
      const text = String(buf);
      if (onProgress) {
        if (text.includes('Separating')) onProgress(0.6);
        if (text.includes('Done')) onProgress(0.95);
      }
    });

    child.stderr.on('data', (buf) => {
      stderr += String(buf);
      if (onProgress && stderr.includes('Processing')) {
        onProgress(0.5);
      }
    });

    child.on('error', (err) => {
      finish(err);
    });

    child.on('close', (code) => {
      if (!settled) {
        if (code === 0) {
          onProgress?.(1);
          finish(null, { success: true });
        } else {
          finish(
            new Error(
              stderr.trim() || `Demucs 실패 (종료 코드: ${code})`
            )
          );
        }
      }
    });
  });
}

/**
 * 임시 폴더 생성 및 경로 반환.
 * @returns {string}
 */
export function createTempDir() {
  const tempBase = path.join(os.tmpdir(), 'alltoolsmr');
  fs.mkdirSync(tempBase, { recursive: true });
  
  const tempDir = path.join(
    tempBase,
    `mr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(tempDir, { recursive: true });
  return tempDir;
}

/**
 * 임시 폴더 정리.
 * @param {string} tempDir
 */
export function cleanupTempDir(tempDir) {
  try {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn(`[MR] 임시 폴더 정리 실패: ${tempDir}`, err);
  }
}

/**
 * 분리 결과 폴더를 재귀적으로 훑어 WAV 목록을 모은다.
 * @param {string} dir
 * @returns {string[]}
 */
function collectWavFiles(dir) {
  /** @type {string[]} */
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) found.push(...collectWavFiles(full));
    else if (st.isFile() && name.toLowerCase().endsWith('.wav')) found.push(full);
  }
  return found;
}

/**
 * 분리된 파일에서 MR(Instrumental) 경로를 찾는다.
 * 우선순위: no_vocals / instrumental → 보컬 제외 스템 믹스용 목록
 * @param {string} separatedDir
 * @param {string} [_engine]
 * @returns {Promise<{ vocalPath?: string, mrPath: string, mrStemPaths?: string[] } | null>}
 */
export async function extractMrFromSeparated(separatedDir, _engine) {
  try {
    const wavs = collectWavFiles(separatedDir);
    if (wavs.length === 0) return null;

    const byBase = (name) =>
      wavs.find((p) => path.basename(p).toLowerCase() === name);

    const noVocals = byBase('no_vocals.wav');
    const instrumental = byBase('instrumental.wav');
    const vocals = byBase('vocals.wav');

    if (noVocals) {
      return { vocalPath: vocals, mrPath: noVocals };
    }
    if (instrumental) {
      return { vocalPath: vocals, mrPath: instrumental };
    }

    // 4스템 등: vocals 제외한 전부 믹스
    const mrStemPaths = wavs.filter(
      (p) => path.basename(p).toLowerCase() !== 'vocals.wav',
    );
    if (mrStemPaths.length === 0) return null;

    return {
      vocalPath: vocals,
      mrPath: mrStemPaths[0],
      mrStemPaths: mrStemPaths.length > 1 ? mrStemPaths : undefined,
    };
  } catch (err) {
    console.error('[MR] 분리된 파일 추출 오류:', err);
    return null;
  }
}

/**
 * 여러 MR 스템을 FFmpeg amix로 합쳐 최종 MR WAV 생성.
 * @param {string[]} mrStemPaths
 * @param {string} outputPath
 * @param {string} ffmpegPath
 * @param {AbortSignal} [signal]
 */
export async function mixMrStems(mrStemPaths, outputPath, ffmpegPath, signal) {
  const { runFfmpeg } = await import('../ffmpegService.js');
  const inputs = mrStemPaths.filter((p) => fs.existsSync(p));
  if (inputs.length === 0) throw new Error('믹스할 MR 스템이 없습니다.');
  if (inputs.length === 1) {
    fs.copyFileSync(inputs[0], outputPath);
    return;
  }

  /** @type {string[]} */
  const args = ['-y'];
  for (const p of inputs) args.push('-i', p);
  const n = inputs.length;
  args.push(
    '-filter_complex',
    `amix=inputs=${n}:duration=longest:normalize=0`,
    '-ac',
    '2',
    outputPath,
  );

  const result = await runFfmpeg(ffmpegPath, args, { signal });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim().split(/\r?\n/).slice(-8).join('\n') || 'MR 스템 믹스 실패',
    );
  }
}
