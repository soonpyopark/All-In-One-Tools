import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../shared/constants.js';

/** @type {Promise<typeof import('kordoc')> | null} */
let kordocPromise = null;

/**
 * WiX MSI 가 한글 서식 파일명을 깨뜨리므로, 배포본은 ASCII 사본(extraResources)을 쓴다.
 * id → 파일명 (scripts/prepare-kordoc-templates.mjs 와 동일).
 */
const ASCII_TEMPLATE_FILES = {
  gian: 'gian.hwpx',
  'gian-simple': 'gian-simple.hwpx',
};

function asciiTemplateCandidates(fileName) {
  const candidates = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'kordoc-templates', fileName));
    // build:release 가 asar.unpacked 안 서식도 ASCII 로 바꿔 둔 경우
    candidates.push(
      path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'kordoc', 'templates', fileName),
    );
  }
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  candidates.push(path.join(projectRoot, 'build', 'kordoc-templates', fileName));
  return candidates;
}

/** @param {string} templateId */
function resolveAsciiTemplatePath(templateId) {
  const fileName = ASCII_TEMPLATE_FILES[templateId];
  if (!fileName) return null;
  for (const candidate of asciiTemplateCandidates(fileName)) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export async function loadKordoc() {
  if (!kordocPromise) kordocPromise = import('kordoc');
  return kordocPromise;
}

export function toSerializable(value) {
  return JSON.parse(
    JSON.stringify(value, (_key, item) => {
      if (item instanceof Uint8Array) return { __bytes: item.byteLength };
      if (item instanceof ArrayBuffer) return { __bytes: item.byteLength };
      if (typeof Buffer !== 'undefined' && Buffer.isBuffer(item)) return { __bytes: item.byteLength };
      return item;
    }),
  );
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|tiff?|bmp|heic|heif|avif|pcx|dcx)$/i;

/**
 * @param {string} filePath
 * @param {unknown} [err]
 */
function fileReadError(filePath, err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'ENOENT') return `파일을 찾을 수 없습니다: ${filePath}`;
  if (code === 'EACCES' || code === 'EPERM') return `파일을 열 권한이 없습니다: ${filePath}`;
  return `파일 읽기 실패: ${filePath}${err instanceof Error && err.message ? ` (${err.message})` : ''}`;
}

/**
 * @param {{ success?: boolean, code?: string, error?: string, fileType?: string }} result
 * @param {boolean} isImage
 */
function enrichParseFailure(result, isImage) {
  const code = String(result.code ?? '');
  const base = String(result.error ?? '문서를 읽지 못했습니다.');
  if (code === 'MISSING_DEPENDENCY' || /optional dependency|libheif|sharp|onnxruntime/i.test(base)) {
    return {
      ...result,
      error: `${base}\n\n이미지·OCR에 필요한 구성 요소가 없거나 Electron에서 로드되지 못했습니다. 앱을 다시 설치하거나 개발 환경에서 npm install 후 재시작해 보세요.`,
    };
  }
  if (code === 'UNSUPPORTED_FORMAT' && isImage) {
    return {
      ...result,
      error: `${base}\n\n지원 형식: PNG, JPEG, WebP, TIFF, GIF, BMP, AVIF, HEIC(별도 모듈). 다른 형식이면 PNG/JPEG로 변환해 주세요.`,
    };
  }
  if (code === 'PARSE_ERROR' && isImage) {
    return {
      ...result,
      error: `${base}\n\n이미지가 손상되었거나 OCR 엔진 초기화에 실패했을 수 있습니다. OCR을 켠 뒤 다시 시도하거나, PNG/JPEG로 다시 저장해 보세요.`,
    };
  }
  return result;
}

export async function parseDocument(filePath, options = {}) {
  const kordoc = await loadKordoc();
  const resolved = path.resolve(String(filePath ?? '').trim());
  if (!resolved) {
    return { success: false, fileType: 'unknown', code: 'EMPTY_INPUT', error: '파일 경로가 비어 있습니다.' };
  }

  let buffer;
  try {
    buffer = await readFile(resolved);
  } catch (err) {
    return {
      success: false,
      fileType: 'unknown',
      code: 'FILE_NOT_FOUND',
      error: fileReadError(resolved, err),
    };
  }
  if (!buffer.length) {
    return { success: false, fileType: 'unknown', code: 'EMPTY_INPUT', error: '빈 파일입니다.' };
  }

  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const detected = kordoc.detectFormat(ab);
  const isImage = detected === 'image' || IMAGE_EXT_RE.test(resolved);

  // 이미지 글 추출에는 OCR이 필요합니다. 호출측이 false를 준 경우만 끕니다.
  const ocr =
    options.ocr === false
      ? false
      : options.ocr !== undefined && options.ocr !== null
        ? options.ocr
        : isImage
          ? true
          : undefined;

  /** @type {any} */
  let result;
  try {
    result = await kordoc.parse(buffer, {
      pages: options.pages || undefined,
      ocr,
      password: options.password || undefined,
      removeHeaderFooter: options.removeHeaderFooter,
      keepTrailingEmptyCols: options.keepTrailingEmptyCols,
      keepEmptyParagraphs: options.keepEmptyParagraphs,
      tables: options.tables,
      filePath: resolved,
    });
  } catch (err) {
    result = {
      success: false,
      fileType: detected || 'unknown',
      code: 'PARSE_ERROR',
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!result?.success) {
    return toSerializable(enrichParseFailure(result ?? { success: false, error: '문서를 읽지 못했습니다.' }, isImage));
  }

  return toSerializable({
    success: true,
    fileType: result.fileType,
    markdown: result.markdown,
    metadata: result.metadata,
    outline: result.outline,
    warnings: result.warnings,
    pages: result.pages,
    pageCount: result.pageCount ?? result.metadata?.pageCount,
    blockCount: result.blocks?.length ?? 0,
    qualitySummary: 'qualitySummary' in result ? result.qualitySummary : undefined,
    isImageBased: 'isImageBased' in result ? result.isImageBased : undefined,
  });
}

export async function detectDocumentFormat(filePath) {
  const kordoc = await loadKordoc();
  const buf = await readFile(filePath);
  return kordoc.detectFormat(buf);
}

export async function compareDocuments(oldPath, newPath) {
  const kordoc = await loadKordoc();
  const [oldBuf, newBuf] = await Promise.all([readFile(oldPath), readFile(newPath)]);
  const diff = await kordoc.compare(oldBuf, newBuf);
  return toSerializable({
    stats: diff.stats,
    diffs: diff.diffs.map((item) => ({
      type: item.type,
      similarity: item.similarity,
      beforeText: item.before?.text ?? summarizeBlock(item.before),
      afterText: item.after?.text ?? summarizeBlock(item.after),
      beforeType: item.before?.type,
      afterType: item.after?.type,
      cellDiffs: item.cellDiffs,
    })),
  });
}

function summarizeBlock(block) {
  if (!block) return '';
  if (block.text) return block.text;
  if (block.table) return `[표 ${block.table.rows ?? '?'}×${block.table.cols ?? '?'}]`;
  return block.type ? `[${block.type}]` : '';
}

export async function inspectForm(filePath, template) {
  const kordoc = await loadKordoc();
  let buffer;
  let sourceLabel = filePath ?? template ?? 'unknown';

  if (template) {
    buffer = Buffer.from(await loadBuiltin(kordoc, template));
    sourceLabel = `templates:${template}`;
  } else if (filePath) {
    buffer = await readFile(filePath);
  } else {
    throw new Error('서식 파일 또는 내장 템플릿이 필요합니다.');
  }

  const parsed = await kordoc.parse(buffer);
  if (!parsed.success) throw new Error(parsed.error);

  const fields = kordoc.extractFormFields(parsed.blocks);
  const schema = kordoc.extractFormSchema(parsed.blocks);
  let clickHere = [];
  try {
    const hwpx = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    const extracted = await kordoc.extractClickHereFields(hwpx);
    clickHere = Array.isArray(extracted) ? extracted : [];
  } catch {
    clickHere = [];
  }

  return toSerializable({
    source: sourceLabel,
    confidence: fields.confidence,
    fields: fields.fields,
    schema,
    clickHere,
    markdown: parsed.markdown,
    fileType: parsed.fileType,
  });
}

export async function fillDocument(payload) {
  const kordoc = await loadKordoc();
  const input = payload.template
    ? await loadBuiltin(kordoc, payload.template)
    : payload.filePath;
  if (!input) throw new Error('채울 서식이 없습니다.');

  const result = await kordoc.fillForm(input, payload.values, payload.format);
  if (typeof result.output === 'string') {
    await writeFile(payload.outputPath, result.output, 'utf8');
  } else {
    await writeFile(payload.outputPath, Buffer.from(result.output));
  }

  return toSerializable({
    outputPath: payload.outputPath,
    format: result.format,
    fill: result.fill,
  });
}

async function loadBuiltin(kordoc, name) {
  const resolved = kordoc.resolveBuiltinTemplate(name);
  if (!resolved) throw new Error(`내장 서식을 찾을 수 없습니다: ${name}`);

  const asciiPath = resolveAsciiTemplatePath(String(resolved.id));
  if (asciiPath) {
    const buf = await readFile(asciiPath);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }

  // 개발 환경: node_modules/kordoc/templates 한글 파일명
  return kordoc.readBuiltinTemplate(resolved);
}

export async function listBuiltinTemplates() {
  const kordoc = await loadKordoc();
  const raw = kordoc.BUILTIN_TEMPLATES;
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      if (typeof item === 'string') return { id: item, name: item };
      return {
        id: String(item.id ?? item.name ?? item.key ?? 'template'),
        name: String(item.title ?? item.label ?? item.name ?? item.id ?? '서식'),
        description: Array.isArray(item.aliases) ? item.aliases.join(', ') : item.description ? String(item.description) : undefined,
      };
    });
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([id, value]) => {
      if (value && typeof value === 'object') {
        return {
          id,
          name: String(value.title ?? value.label ?? value.name ?? id),
          description: value.description ? String(value.description) : undefined,
        };
      }
      return { id, name: String(value ?? id) };
    });
  }
  return [
    { id: 'gian', name: '일반기안문', description: '별지 제1호서식' },
    { id: 'gian-simple', name: '간이기안문', description: '별지 제2호서식' },
  ];
}

function toGongmun(payload) {
  if (!payload?.preset) return undefined;
  return {
    preset: payload.preset,
    cover: payload.cover === false
      ? false
      : payload.org || payload.date
        ? { org: payload.org, date: payload.date }
        : payload.cover,
    toc: payload.toc,
    approval: payload.approval?.filter(Boolean),
    pageNumbers: payload.pageNumbers,
    endMark: payload.endMark,
    bodyFont: payload.bodyFont,
    bodyPt: payload.bodyPt,
  };
}

export async function generateDocument(payload) {
  const kordoc = await loadKordoc();
  const bytes = await kordoc.markdownToHwpx(payload.markdown, {
    gongmun: toGongmun(payload),
    page: {
      size: payload.paper,
      orientation: payload.landscape ? 'landscape' : 'portrait',
      header: payload.header,
      footer: payload.footer,
    },
  });
  await writeFile(payload.outputPath, Buffer.from(bytes));
  return { outputPath: payload.outputPath, bytes: Buffer.from(bytes).byteLength };
}

export async function patchDocument(payload) {
  const kordoc = await loadKordoc();
  const original = await readFile(payload.originalPath);
  const format = kordoc.detectFormat(original);
  const result = format === 'hwp'
    ? await kordoc.patchHwp(original, payload.markdown)
    : await kordoc.patchHwpx(original, payload.markdown);

  if (result.success && result.data) {
    await writeFile(payload.outputPath, Buffer.from(result.data));
  }

  return toSerializable({
    success: result.success,
    applied: result.applied,
    skipped: result.skipped,
    verification: result.verification ? { stats: result.verification.stats } : undefined,
    error: result.error,
    outputPath: result.success ? payload.outputPath : undefined,
  });
}

export async function renderDocument(payload) {
  const kordoc = await loadKordoc();
  let buffer;
  if (payload.filePath) {
    buffer = await readFile(payload.filePath);
  } else if (payload.markdown) {
    buffer = new Uint8Array(await kordoc.markdownToHwpx(payload.markdown, { gongmun: toGongmun(payload) }));
  } else {
    throw new Error('미리볼 문서가 없습니다.');
  }

  const rendered = await kordoc.renderHwpxToSvg(buffer, {
    highlights: payload.highlights?.filter(Boolean),
    reflow: payload.reflow ?? true,
  });

  return {
    svg: rendered.svg,
    width: rendered.width,
    height: rendered.height,
    pageCount: rendered.pageCount,
    stats: rendered.stats,
    warnings: rendered.warnings,
  };
}

export async function lintText(text, munche = false) {
  const kordoc = await loadKordoc();
  const gongmun = kordoc.lintGongmunText(text);
  const style = munche ? kordoc.lintMuncheText(text) : [];
  return toSerializable({ gongmun, munche: style });
}

export async function redactDocument(payload) {
  const kordoc = await loadKordoc();
  let markdown = payload.text ?? '';
  const originalPath = payload.filePath;

  if (payload.filePath && !payload.text) {
    const parsed = await kordoc.parse(payload.filePath);
    if (!parsed.success) throw new Error(parsed.error);
    markdown = parsed.markdown;
  }

  const result = kordoc.redactMarkdown(markdown, { maskChar: payload.maskChar || '●' });
  let outputPath;
  if (payload.outputPath && originalPath) {
    const original = await readFile(originalPath);
    const format = kordoc.detectFormat(original);
    if (format === 'hwpx' || format === 'hwp') {
      const patched = format === 'hwp'
        ? await kordoc.patchHwp(original, result.text)
        : await kordoc.patchHwpx(original, result.text);
      if (patched.success && patched.data) {
        await writeFile(payload.outputPath, Buffer.from(patched.data));
        outputPath = payload.outputPath;
      }
    }
    if (!outputPath) {
      const mdPath = payload.outputPath.replace(/\.[^.]+$/, '') + '.md';
      await writeFile(mdPath, result.text, 'utf8');
      outputPath = mdPath;
    }
  }

  return toSerializable({ text: result.text, hits: result.hits, outputPath });
}

export async function sealDocument(payload) {
  const kordoc = await loadKordoc();
  const [doc, image] = await Promise.all([readFile(payload.filePath), readFile(payload.imagePath)]);
  const result = await kordoc.placeSealHwpx(doc.buffer.slice(doc.byteOffset, doc.byteOffset + doc.byteLength), [
    {
      image: new Uint8Array(image),
      anchor: payload.anchor || '(인)',
      dxMm: payload.dxMm,
      dyMm: payload.dyMm,
    },
  ]);
  await writeFile(payload.outputPath, Buffer.from(result.buffer));
  return toSerializable({
    outputPath: payload.outputPath,
    placements: result.placed,
    warnings: result.placed.flatMap((item) => item.warnings ?? []),
  });
}

export async function saveText(filePath, text) {
  await writeFile(filePath, text, 'utf8');
  return { outputPath: filePath };
}

export async function batchParse({ files, outputDir, options }) {
  const results = [];
  for (const file of files ?? []) {
    try {
      const parsed = await parseDocument(file, options);
      if (!parsed.success || !parsed.markdown) throw new Error(parsed.error || '변환 실패');
      const out = path.join(outputDir, `${path.parse(file).name}.md`);
      await saveText(out, parsed.markdown);
      results.push({ file, ok: true, output: out });
    } catch (error) {
      results.push({ file, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}

export async function getRuntimeInfo() {
  try {
    const kordoc = await loadKordoc();
    return {
      appVersion: APP_VERSION,
      kordocVersion: String(kordoc.VERSION ?? '4.25.22'),
    };
  } catch (error) {
    console.error('[kordoc] 로드 실패', error);
    return { appVersion: APP_VERSION, kordocVersion: '로드 실패' };
  }
}

function compareSemver(a, b) {
  const left = a.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export async function checkKordocUpdate() {
  const info = await getRuntimeInfo();
  const current = info.kordocVersion;
  const response = await fetch('https://registry.npmjs.org/kordoc/latest', {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`npm 조회 실패 (${response.status})`);
  const body = await response.json();
  const latest = body.version ?? '';
  if (!latest) throw new Error('최신 버전을 읽지 못했습니다.');
  return {
    current,
    latest,
    updateAvailable: /^\d/.test(current) && compareSemver(latest, current) > 0,
  };
}
