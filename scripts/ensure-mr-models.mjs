#!/usr/bin/env node
/**
 * MR 제작용 UVR ONNX 모델을 mr/models 에 둡니다 (배포 번들용).
 *
 *   node scripts/ensure-mr-models.mjs
 *   node scripts/ensure-mr-models.mjs --update
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS_DIR = path.join(ROOT, 'mr', 'models');
const ENSURE_SCRIPT = fileURLToPath(import.meta.url);

/** @type {{ name: string, filename: string, url: string, sha256: string }[]} */
const MODELS = [
  {
    name: 'UVR-MDX-NET-Voc_FT',
    filename: 'UVR-MDX-NET-Voc_FT.onnx',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/UVR-MDX-NET-Voc_FT.onnx',
    // 첫 다운로드 후 핀. --update 로 갱신.
    sha256: 'e411182ce2c53541fefdcc99a8f46f2fe03978eb22038b9497c1d9d95a00fad4',
  },
];

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * @param {{ name: string, url: string }} spec
 */
async function fetchModelBytes(spec) {
  const response = await fetch(spec.url, {
    headers: { 'User-Agent': 'AllInOneTools-MR/1.0' },
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`${spec.name} 다운로드 실패 (HTTP ${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * 스크립트 안 MODELS 배열의 sha256 핀을 갱신.
 * @param {string} filename
 * @param {string} digest
 */
function updatePinInScript(filename, digest) {
  let text = fs.readFileSync(ENSURE_SCRIPT, 'utf8');
  const re = new RegExp(
    `(filename:\\s*'${filename.replace(/\./g, '\\.')}',\\s*url:[^\\n]+\\n\\s*//[^\\n]*\\n\\s*sha256:\\s*')[a-f0-9]+(')`,
    'm',
  );
  const alt = new RegExp(
    `(filename:\\s*'${filename.replace(/\./g, '\\.')}'[\\s\\S]*?sha256:\\s*')[a-f0-9]+(')`,
    'm',
  );
  let next = text.replace(re, `$1${digest}$2`);
  if (next === text) next = text.replace(alt, `$1${digest}$2`);
  if (next === text) {
    throw new Error(`ensure-mr-models.mjs 에서 ${filename} sha256 핀을 찾지 못했습니다.`);
  }
  fs.writeFileSync(ENSURE_SCRIPT, next, 'utf8');
}

/**
 * @param {{ name: string, filename: string, url: string, sha256: string }} spec
 * @param {boolean} update
 */
async function ensureOne(spec, update) {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  const dest = path.join(MODELS_DIR, spec.filename);
  const placeholder = /^e8c3f2c0/; // 초기 더미 핀

  if (!update && fs.existsSync(dest)) {
    const digest = sha256File(dest);
    if (digest === spec.sha256 || placeholder.test(spec.sha256)) {
      if (placeholder.test(spec.sha256) && digest !== spec.sha256) {
        updatePinInScript(spec.filename, digest);
        console.log(`[mr] ${spec.filename} 해시 핀 기록: ${digest}`);
      } else {
        console.log(`[mr] ${spec.filename} 준비됨`);
      }
      return;
    }
    console.warn(`[mr] ${spec.filename} 해시 불일치 → 다시 받습니다.`);
  }

  console.log(`[mr] ${spec.name} 다운로드 중…`);
  const body = await fetchModelBytes(spec);
  const digest = sha256Buffer(body);

  if (!update && !placeholder.test(spec.sha256) && digest !== spec.sha256) {
    throw new Error(
      `${spec.name} 해시가 핀과 다릅니다.\n  기대: ${spec.sha256}\n  실제: ${digest}\n` +
        `upstream 이 바뀌었으면: node scripts/ensure-mr-models.mjs --update`,
    );
  }

  const tmp = `${dest}.part`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, dest);

  if (update || placeholder.test(spec.sha256) || digest !== spec.sha256) {
    updatePinInScript(spec.filename, digest);
  }
  console.log(`[mr] ${spec.filename} 저장 완료 (${(body.length / (1024 * 1024)).toFixed(1)} MB, sha256=${digest})`);
}

async function main() {
  const update = process.argv.includes('--update');
  for (const spec of MODELS) {
    await ensureOne(spec, update);
  }
  console.log('[mr] 기본 MR 모델 준비됨');
}

main().catch((err) => {
  console.error('[mr]', err instanceof Error ? err.message : err);
  process.exit(1);
});
