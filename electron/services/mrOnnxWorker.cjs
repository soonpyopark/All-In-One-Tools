#!/usr/bin/env node
/**
 * 내장 UVR ONNX 보컬 분리 워커 (ELECTRON_RUN_AS_NODE / node 로 실행).
 * argv: <modelPath> <inputWav> <outputMrWav>
 * stdout: JSON 줄 { progress } / { ok: true } / { error }
 */
'use strict';

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
  if (typeof process.stdout.write === 'function' && process.stdout.writableNeedDrain) {
    // ignore
  }
}

try {
  const modelPath = process.argv[2];
  const inputWav = process.argv[3];
  const outputMrWav = process.argv[4];

  if (!modelPath || !inputWav || !outputMrWav) {
    emit({ error: '사용법: mrOnnxWorker.cjs <model> <input.wav> <output-mr.wav>' });
    process.exit(1);
  }

  // eslint-disable-next-line import/no-dynamic-require, global-require
  const sherpa = require('sherpa-onnx-node');
  emit({ progress: 0.05 });

  const separator = new sherpa.OfflineSourceSeparation({
    model: {
      uvr: { model: modelPath },
      numThreads: Math.max(1, Math.min(4, require('node:os').cpus().length || 2)),
    },
  });
  emit({ progress: 0.15 });

  // Electron에서는 external buffer 금지 — 항상 복사본을 받음
  const wave = sherpa.readWaveMultiChannel(inputWav, false);
  if (!wave?.samples?.length) {
    emit({ error: '입력 WAV를 읽지 못했습니다.' });
    process.exit(1);
  }
  // TypedArray를 JS 소유 버퍼로 한 번 더 복사 (Electron 안정성)
  const samples = wave.samples.map((ch) => {
    const copy = new Float32Array(ch.length);
    copy.set(ch);
    return copy;
  });
  emit({ progress: 0.25 });

  const output = separator.process({
    samples,
    sampleRate: wave.sampleRate,
    enableExternalBuffer: false,
  });
  emit({ progress: 0.9 });

  // stems[0]=vocals, stems[1]=accompaniment(MR)
  const mrStem = output.stems?.[1] ?? output.stems?.[0];
  if (!mrStem) {
    emit({ error: '분리 결과에서 MR 스템을 찾지 못했습니다.' });
    process.exit(1);
  }

  const mrSamples = mrStem.map((ch) => {
    const copy = new Float32Array(ch.length);
    copy.set(ch);
    return copy;
  });

  sherpa.writeWaveMultiChannel(outputMrWav, {
    samples: mrSamples,
    sampleRate: output.sampleRate,
  });
  emit({ progress: 1, ok: true });
  process.exit(0);
} catch (err) {
  emit({ error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
}
