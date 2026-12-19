import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAppContext } from '../context.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const UVR_MODEL = {
  id: 'uvr-mdx-voc-ft',
  filename: 'UVR-MDX-NET-Voc_FT.onnx',
  sha256: 'e411182ce2c53541fefdcc99a8f46f2fe03978eb22038b9497c1d9d95a00fad4',
};

/** 개발/배포본에서 MR 모델 폴더를 찾습니다. */
export function modelsDir() {
  try {
    const { isDev, projectRoot } = getAppContext();
    if (isDev) return path.join(projectRoot, 'mr', 'models');
  } catch {
    // 컨텍스트 전
  }
  try {
    if (process.resourcesPath && process.versions?.electron) {
      return path.join(process.resourcesPath, 'mr', 'models');
    }
  } catch {
    // ignore
  }
  // 스크립트·테스트 폴백
  return path.join(path.dirname(__dirname), '..', 'mr', 'models');
}

/** @returns {string} */
export function resolveUvrModelPath() {
  return path.join(modelsDir(), UVR_MODEL.filename);
}

/** @returns {{ available: boolean, path: string, reason?: string }} */
export function checkBuiltinMrModel() {
  const modelPath = resolveUvrModelPath();
  if (!fs.existsSync(modelPath)) {
    return {
      available: false,
      path: modelPath,
      reason:
        '내장 MR 모델이 없습니다. 프로젝트 루트에서 npm run prepare:mr 를 실행하거나 앱을 다시 빌드해 주세요.',
    };
  }
  const size = fs.statSync(modelPath).size;
  if (size < 1_000_000) {
    return {
      available: false,
      path: modelPath,
      reason: '내장 MR 모델 파일이 손상된 것 같습니다.',
    };
  }
  return { available: true, path: modelPath };
}
