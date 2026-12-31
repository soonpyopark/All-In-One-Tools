#!/usr/bin/env node
/**
 * kordoc 내장 서식 파일명은 한글이라 WiX MSI 가 파일명을 0x7F 로 깨뜨리고
 * (일반/간이 기안문이 같은 깨진 이름으로 덮어씀) 설치본에서 ENOENT 가 난다.
 * 배포용으로 ASCII 파일명 사본을 build/kordoc-templates 에 둔다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(projectRoot, 'node_modules', 'kordoc', 'templates');
const OUT_DIR = path.join(projectRoot, 'build', 'kordoc-templates');

/** @type {ReadonlyArray<{ from: string, to: string }>} */
export const KORDOC_TEMPLATE_FILES = [
  { from: '일반기안문_서식.hwpx', to: 'gian.hwpx' },
  { from: '일반기안문_예시값.json', to: 'gian.sample.json' },
  { from: '간이기안문_서식.hwpx', to: 'gian-simple.hwpx' },
  { from: '간이기안문_예시값.json', to: 'gian-simple.sample.json' },
];

export function prepareKordocTemplates() {
  if (!fs.existsSync(SRC_DIR)) {
    throw new Error(`kordoc templates not found: ${SRC_DIR}`);
  }
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const { from, to } of KORDOC_TEMPLATE_FILES) {
    const src = path.join(SRC_DIR, from);
    if (!fs.existsSync(src)) throw new Error(`missing kordoc template: ${from}`);
    fs.copyFileSync(src, path.join(OUT_DIR, to));
  }
  return OUT_DIR;
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const out = prepareKordocTemplates();
  console.log(`[kordoc-templates] ${KORDOC_TEMPLATE_FILES.length} files → ${path.relative(projectRoot, out)}`);
}
