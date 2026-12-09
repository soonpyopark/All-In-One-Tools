/**
 * PDF·이미지 페이지를 렌더 → OCR → 보이지 않는 글자 층으로 붙입니다.
 * 이미지는 먼저 1쪽 PDF 로 만든 뒤 OCR 합니다.
 * Tiny PDF Editor(`pdf_editor/ocr.py`)와 같은 목적(검색 가능한 PDF)입니다.
 * 글자 폭은 감지 상자에 맞추고, Tiny 선택 clamp 용 `tpe:ocr` 상자도 남깁니다.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as mupdf from 'mupdf';
import { PDFDocument } from 'pdf-lib';
import { openPdfDocument } from '../pdf/passwords.js';
import sharp from 'sharp';
import { isOcrImagePath, isOcrInputPath } from '../../shared/ocrInputs.js';
import { resolveOcrModelIds } from '../../shared/ocrLanguages.js';
import { getOcrEngine } from './engine.js';

export const OCR_DPI = 180;
const SKIP_NATIVE_TEXT_CHARS = 20;
/** 이미지→PDF 변환 시 긴 변 최대(pt). */
const IMAGE_PDF_MAX_EDGE = 1600;

/**
 * @param {string} text
 */
function escapePdfLiteral(text) {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * CJK 글자용 UTF-16BE 헥스(BOM 포함).
 * @param {string} text
 */
function utf16beHex(text) {
  let hex = 'FEFF';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code > 0xffff) {
      const v = code - 0x10000;
      const a = 0xd800 + (v >> 10);
      const b = 0xdc00 + (v & 0x3ff);
      hex += a.toString(16).padStart(4, '0') + b.toString(16).padStart(4, '0');
    } else {
      hex += code.toString(16).padStart(4, '0');
    }
  }
  return hex;
}

/**
 * @param {string} text
 */
function needsCjk(text) {
  return /[^\u0000-\u00ff]/.test(text);
}

/** @param {mupdf.PDFPage} page */
function pageTextLength(page) {
  try {
    return (page.toStructuredText().asText() || '').replace(/\s+/g, '').length;
  } catch {
    return 0;
  }
}

/**
 * 이미지 파일을 1쪽 PDF 바이트로 만듭니다. (긴 변 IMAGE_PDF_MAX_EDGE pt)
 * @param {string} imagePath
 */
async function imageToPdfBytes(imagePath) {
  const meta = await sharp(imagePath).rotate().metadata();
  const srcW = Number(meta.width) || 0;
  const srcH = Number(meta.height) || 0;
  if (srcW < 1 || srcH < 1) throw new Error(`이미지 크기를 읽지 못했습니다.\n${imagePath}`);

  const scale = Math.min(1, IMAGE_PDF_MAX_EDGE / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const jpeg = await sharp(imagePath)
    .rotate()
    .resize(width, height, { fit: 'fill' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toBuffer();

  const doc = await PDFDocument.create();
  const embedded = await doc.embedJpg(jpeg);
  const page = doc.addPage([width, height]);
  page.drawImage(embedded, { x: 0, y: 0, width, height });
  return Buffer.from(await doc.save());
}

/** Tiny PDF Editor 와 같은 OCR 감지 상자 표시자 (`pdf_editor.ocr.OCR_ANNOT_TITLE`). */
const OCR_ANNOT_TITLE = 'tpe:ocr';

/**
 * @param {mupdf.Font} font
 * @param {string} text
 * @param {number} size
 */
function measureTextWidth(font, text, size) {
  let advance = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code == null) continue;
    try {
      advance += font.advanceGlyph(font.encodeCharacter(code));
    } catch {
      advance += 0.5;
    }
  }
  return advance * size;
}

/**
 * CJK 대체 글꼴의 advanceGlyph 는 실제 CID 폭보다 좁게 나오는 경우가 많아
 * fullwidth 휴리스틱과 함께 보수적으로 잡습니다.
 * @param {mupdf.Font} font
 * @param {string} text
 * @param {number} size
 */
function estimateTextWidth(font, text, size) {
  const measured = measureTextWidth(font, text, size);
  let heuristic = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (/\s/.test(ch)) heuristic += size * 0.33;
    else if (code > 0xff) heuristic += size;
    else heuristic += size * 0.55;
  }
  return Math.max(measured, heuristic);
}

/**
 * 감지 상자 안에 들어가도록 글자 크기와 가로 스케일(Tz)을 맞춥니다.
 * @param {mupdf.Font} font
 * @param {string} text
 * @param {number} size
 * @param {number} boxWidth
 * @returns {{ size: number, tz: number }}
 */
function fitTextToBox(font, text, size, boxWidth) {
  let next = size;
  const widthLimit = Math.max(1, boxWidth);
  for (let i = 0; i < 4; i += 1) {
    const width = estimateTextWidth(font, text, next);
    if (width <= widthLimit) break;
    next = Math.max(4, next * (widthLimit / Math.max(width, 1)));
  }
  const fitted = estimateTextWidth(font, text, next);
  // Embedded CJK CID fonts often paint wider than Font('ko').advanceGlyph.
  const conservative = fitted * 1.25;
  const tz =
    conservative > widthLimit
      ? Math.max(1, (widthLimit / conservative) * 100)
      : 100;
  return { size: next, tz };
}

/**
 * Tiny 와 같이 감지 상자를 보이지 않는 Square 주석으로 남깁니다.
 * 선택 하이라이트가 글꼴 메트릭이 아니라 이 상자에 맞게 잘립니다.
 * @param {mupdf.PDFPage} page
 * @param {mupdf.Rect} box 렌더링 페이지 기준 좌표 (왼쪽 위 원점)
 */
function markOcrBox(page, box) {
  try {
    const annot = page.createAnnotation('Square');
    // setRect가 페이지 좌표를 PDF 내부 좌표로 변환한다.
    annot.setFlags(mupdf.PDFAnnotation.IS_HIDDEN | mupdf.PDFAnnotation.IS_NO_VIEW);
    annot.setRect(box);
    annot.setBorderWidth(0);
    annot.setOpacity(0);
    annot.setAuthor(OCR_ANNOT_TITLE);
    annot.update();
  } catch {
    // 주석을 못 달아도 글자 층은 유지합니다.
  }
}

/**
 * @param {mupdf.PDFDocument} doc
 * @param {mupdf.PDFPage} page
 * @param {import('./engine.js').OcrLine[]} lines
 * @param {number} zoom
 * @param {mupdf.Point} pixelOrigin 렌더링한 픽스맵의 원점
 */
export function appendInvisibleText(doc, page, lines, zoom, pixelOrigin) {
  if (lines.length === 0) return 0;
  const pageObj = page.getObject();
  let resources = pageObj.get('Resources');
  if (!resources.isDictionary()) {
    resources = doc.newDictionary();
    pageObj.put('Resources', resources);
  }
  let fonts = resources.get('Font');
  if (!fonts.isDictionary()) {
    fonts = doc.newDictionary();
    resources.put('Font', fonts);
  }
  // 측정용과 임베드용 Font 를 분리합니다 (add*Font 가 소유권을 가져갈 수 있음).
  const fontHelv = new mupdf.Font('Helvetica');
  const fontKo = new mupdf.Font('ko');
  if (fonts.get('OCRHelv').isNull()) {
    fonts.put('OCRHelv', doc.addSimpleFont(new mupdf.Font('Helvetica')));
  }
  if (fonts.get('OCRKo').isNull()) {
    fonts.put('OCRKo', doc.addCJKFont(new mupdf.Font('ko'), 'ko'));
  }

  // 내용 스트림의 Tm은 PDF 내부 좌표를 쓰므로 CropBox/Rotate까지 역변환한다.
  const [a, b, c, d, e, f] = mupdf.Matrix.invert(page.getTransform());
  const [pixX, pixY] = pixelOrigin;
  const parts = ['BT', '3 Tr'];
  let written = 0;
  for (const line of lines) {
    const text = (line.text || '').trim();
    if (!text) continue;
    const x0 = (pixX + line.x) / zoom;
    const y0 = (pixY + line.y) / zoom;
    const boxW = line.w / zoom;
    const boxH = line.h / zoom;
    if (![x0, y0, boxW, boxH].every(Number.isFinite) || boxW <= 0 || boxH <= 0) continue;
    const cjk = needsCjk(text);
    const measureFont = cjk ? fontKo : fontHelv;
    const fitted = fitTextToBox(
      measureFont,
      text,
      Math.max(4, Math.min(72, boxH * 0.82)),
      boxW,
    );
    const y1 = y0 + boxH;
    const baseline = y1 - Math.min(boxH * 0.15, 2);
    const textMatrix = [a, b, -c, -d, a * x0 + c * baseline + e, b * x0 + d * baseline + f];
    parts.push(
      `${fitted.tz.toFixed(2)} Tz`,
      `/${cjk ? 'OCRKo' : 'OCRHelv'} ${fitted.size.toFixed(2)} Tf`,
      `${textMatrix.map((value) => value.toFixed(6)).join(' ')} Tm`,
      cjk ? `<${utf16beHex(text)}> Tj` : `(${escapePdfLiteral(text)}) Tj`,
    );
    markOcrBox(page, [x0, y0, x0 + boxW, y1]);
    written += 1;
  }
  if (!written) return 0;
  parts.push('100 Tz', 'ET');
  const buf = new mupdf.Buffer();
  buf.write(`${parts.join('\n')}\n`);
  const stream = doc.addStream(buf, {});

  const contents = pageObj.get('Contents');
  if (contents.isArray()) {
    contents.push(stream);
  } else if (contents.isNull()) {
    pageObj.put('Contents', stream);
  } else {
    const arr = doc.newArray();
    arr.push(contents);
    arr.push(stream);
    pageObj.put('Contents', arr);
  }
  return written;
}

/**
 * @param {{
 *   inputPath: string,
 *   outputDir?: string,
 *   languages?: string[],
 *   skipNativeText?: boolean,
 *   password?: string,
 *   signal?: AbortSignal,
 *   onProgress?: (ratio: number) => void,
 *   onLog?: (line: string) => void,
 * }} options
 */
export async function processPdfOcr(options) {
  const inputPath = path.resolve(String(options.inputPath ?? ''));
  if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isFile()) {
    throw new Error(`파일을 찾을 수 없습니다.\n${inputPath}`);
  }
  if (!isOcrInputPath(inputPath)) {
    throw new Error(`지원하지 않는 형식입니다.\n${inputPath}`);
  }

  const fromImage = isOcrImagePath(inputPath);
  // 이미지는 방금 만든 PDF 라 글자가 없으므로 건너뛰기 검사를 하지 않습니다.
  const skipNativeText = fromImage ? false : options.skipNativeText !== false;
  const modelIds = resolveOcrModelIds(options.languages ?? ['korean', 'english']);
  const preferredDir = String(options.outputDir ?? '').trim();
  const outDir = preferredDir ? path.resolve(preferredDir) : path.dirname(inputPath);
  fs.mkdirSync(outDir, { recursive: true });

  const base = path.basename(inputPath, path.extname(inputPath));
  const outputPath = path.join(outDir, `${base}_ocr.pdf`);

  options.onLog?.('OCR 엔진을 준비합니다…');
  const engine = await getOcrEngine(modelIds, options.onLog);

  let bytes;
  if (fromImage) {
    options.onLog?.('이미지를 PDF 로 변환합니다…');
    bytes = await imageToPdfBytes(inputPath);
  } else {
    bytes = fs.readFileSync(inputPath);
  }

  const pdf = openPdfDocument(bytes, fromImage ? '' : String(options.password ?? ''));

  const pageCount = pdf.countPages();
  const zoom = OCR_DPI / 72;
  let applied = 0;
  let skipped = 0;
  let failed = 0;
  let lines = 0;

  for (let i = 0; i < pageCount; i += 1) {
    if (options.signal?.aborted) throw new Error('작업이 취소되었습니다.');
    options.onProgress?.(i / Math.max(pageCount, 1));
    options.onLog?.(`OCR 중… ${i + 1}/${pageCount}쪽`);

    const page = pdf.loadPage(i);
    if (skipNativeText && pageTextLength(page) >= SKIP_NATIVE_TEXT_CHARS) {
      skipped += 1;
      continue;
    }

    try {
      const pix = page.toPixmap(mupdf.Matrix.scale(zoom, zoom), mupdf.ColorSpace.DeviceRGB, false, true);
      const width = pix.getWidth();
      const height = pix.getHeight();
      const rgb = pix.getPixels();
      const recognized = await engine.recognizePage(rgb, width, height);
      const written = appendInvisibleText(pdf, page, recognized, zoom, [pix.getX(), pix.getY()]);
      if (written > 0) {
        applied += 1;
        lines += written;
      } else {
        failed += 1;
      }
    } catch (err) {
      failed += 1;
      options.onLog?.(
        `${i + 1}쪽 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (options.signal?.aborted) throw new Error('작업이 취소되었습니다.');

  if (applied === 0 && skipped === pageCount) {
    options.onLog?.('이미 글자가 있는 페이지만 있어 OCR 을 건너뛰었습니다.');
  }

  const saved = pdf.saveToBuffer('compress,garbage,pretty');
  fs.writeFileSync(outputPath, saved.asUint8Array());
  options.onProgress?.(1);

  return {
    inputPath,
    outputPath,
    pageCount,
    applied,
    skipped,
    failed,
    lines,
    fromImage,
  };
}
