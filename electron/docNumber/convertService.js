/**
 * 공문번호 및 날짜 정리.
 * C/E 기본값 + 열·시트·형식·연도/날짜 정책 옵션. preview(scan)와 apply가 동일 파이프라인.
 */
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { detectHeaderRange, fillMergedCells } from './headerRange.js';

/** 하이픈 뒤 공문번호 (기관-123) */
const NUMBER_PATTERN = /[-－–—]\s*(\d+)(?!\d)/g;
/** 기관열 미사용 시: 날짜에 속하지 않는 단독 숫자 */
const LOOSE_NUMBER_PATTERN = /(?<![0-9])(\d{1,8})(?!\d)/g;

const DATE_PATTERN_SEP =
  /(?<!\d)(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*[.일]?/g;
/** 20261102 */
const DATE_PATTERN_COMPACT = /(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/g;

export const DEFAULT_DOC_NUMBER_OPTIONS = {
  orgColumn: 3,
  docColumn: 5,
  headerRows: 1,
  inheritOrg: true,
  sheets: 'all',
  format: {
    withDate: '{org}-{num}({yyyy}. {m}. {d}.)',
    withoutDate: '{org}-{num}',
    dateOnly: '{yyyy}-{mm}-{dd}',
    multiJoin: '\n',
  },
  yearRule: 'warnIfNotCurrent',
  yearMin: null,
  yearMax: null,
  missingDate: 'warn',
};

/** 기관열 미사용(빈 값) 여부 */
export function isOrgColumnDisabled(col) {
  if (col == null) return true;
  const text = String(col).trim().toLowerCase();
  return text === '' || text === '-' || text === 'none' || text === 'off' || text === '없음';
}

/**
 * @param {unknown} raw
 * @returns {typeof DEFAULT_DOC_NUMBER_OPTIONS}
 */
export function normalizeDocNumberOptions(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fmt = src.format && typeof src.format === 'object' ? src.format : {};
  const base = DEFAULT_DOC_NUMBER_OPTIONS;

  let sheets = base.sheets;
  if (src.sheets === 'all' || src.sheets == null) {
    sheets = 'all';
  } else if (Array.isArray(src.sheets)) {
    sheets = src.sheets.map((s) => String(s).trim()).filter(Boolean);
  }

  const yearRule =
    src.yearRule === 'off' || src.yearRule === 'warnIfOutside' || src.yearRule === 'warnIfNotCurrent'
      ? src.yearRule
      : base.yearRule;

  const missingDate = src.missingDate === 'errorKeep' || src.missingDate === 'warn' ? src.missingDate : base.missingDate;

  const yearMin =
    src.yearMin == null || src.yearMin === ''
      ? null
      : Number.isFinite(Number(src.yearMin))
        ? Number(src.yearMin)
        : null;
  const yearMax =
    src.yearMax == null || src.yearMax === ''
      ? null
      : Number.isFinite(Number(src.yearMax))
        ? Number(src.yearMax)
        : null;

  const orgColumn =
    src.orgColumn === undefined
      ? base.orgColumn
      : isOrgColumnDisabled(src.orgColumn)
        ? ''
        : src.orgColumn;

  return {
    orgColumn,
    docColumn: src.docColumn ?? base.docColumn,
    headerRows: Math.max(0, Math.min(20, Number.parseInt(String(src.headerRows ?? base.headerRows), 10) || 1)),
    inheritOrg: src.inheritOrg !== false,
    sheets,
    format: {
      withDate: String(fmt.withDate ?? base.format.withDate),
      withoutDate: String(fmt.withoutDate ?? base.format.withoutDate),
      dateOnly: String(fmt.dateOnly ?? base.format.dateOnly),
      multiJoin: String(fmt.multiJoin ?? base.format.multiJoin),
    },
    yearRule,
    yearMin,
    yearMax,
    missingDate,
  };
}

/**
 * @param {unknown} col
 * @param {{ optional?: boolean }} [opts]
 * @returns {number | null} 1-based column index (optional이면 null 가능)
 */
export function parseColumn(col, opts = {}) {
  if (opts.optional && isOrgColumnDisabled(col)) return null;
  if (typeof col === 'number' && Number.isFinite(col) && col >= 1) return Math.floor(col);
  const text = String(col ?? '')
    .trim()
    .toUpperCase();
  if (/^\d+$/.test(text)) {
    const n = Number.parseInt(text, 10);
    if (n >= 1) return n;
  }
  if (/^[A-Z]+$/.test(text)) {
    let n = 0;
    for (const ch of text) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
  }
  throw new Error(`열 지정이 올바르지 않습니다: ${col}`);
}

/**
 * @param {number} index 1-based
 */
export function columnLetter(index) {
  let n = index;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {{ start: number, end: number, groups: string[] }[]}
 */
function findAll(text, pattern) {
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  const out = [];
  for (const match of text.matchAll(re)) {
    out.push({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      groups: match.slice(1).map(String),
    });
  }
  return out;
}

/**
 * @param {string} text
 * @returns {{ start: number, end: number, groups: string[] }[]}
 */
function findDates(text) {
  const merged = [...findAll(text, DATE_PATTERN_SEP), ...findAll(text, DATE_PATTERN_COMPACT)];
  merged.sort((a, b) => a.start - b.start || b.end - a.end);
  /** @type {typeof merged} */
  const out = [];
  for (const item of merged) {
    if (out.some((prev) => !(item.end <= prev.start || item.start >= prev.end))) continue;
    const year = Number(item.groups[0]);
    const month = Number(item.groups[1]);
    const day = Number(item.groups[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    out.push(item);
  }
  return out;
}

/**
 * @param {string} template
 * @param {{ org?: string, num?: string, yyyy?: number, m?: number, d?: number }} vars
 * @param {{ dateOnly?: string }} [format]
 */
function applyTemplate(template, vars, format = {}) {
  const org = vars.org ?? '';
  const num = vars.num ?? '';
  let out = String(template);
  if (!org) {
    out = out
      .replaceAll('{org}-', '')
      .replaceAll('-{org}', '')
      .replaceAll('{org}', '');
  } else {
    out = out.replaceAll('{org}', org);
  }
  out = out
    .replaceAll('{num}', num)
    .replaceAll('{yyyy}', vars.yyyy != null ? String(vars.yyyy) : '')
    .replaceAll('{m}', vars.m != null ? String(vars.m) : '')
    .replaceAll('{d}', vars.d != null ? String(vars.d) : '')
    .replaceAll('{mm}', vars.m != null ? String(vars.m).padStart(2, '0') : '')
    .replaceAll('{dd}', vars.d != null ? String(vars.d).padStart(2, '0') : '');

  if (out.includes('{date}') && vars.yyyy != null) {
    const dateOnly = format.dateOnly || DEFAULT_DOC_NUMBER_OPTIONS.format.dateOnly;
    const dateStr = applyTemplate(dateOnly, { yyyy: vars.yyyy, m: vars.m, d: vars.d }, {});
    out = out.replaceAll('{date}', dateStr);
  }
  return out;
}

/**
 * @param {number} year
 * @param {number} month
 * @param {number} day
 */
function isValidYmd(year, month, day) {
  const probe = new Date(year, month - 1, day);
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day;
}

/**
 * @param {number} year
 * @param {ReturnType<typeof normalizeDocNumberOptions>} options
 * @returns {string | null}
 */
function yearWarning(year, options) {
  const thisYear = new Date().getFullYear();
  if (options.yearRule === 'off') return null;
  if (options.yearRule === 'warnIfNotCurrent') {
    return year !== thisYear ? `연도 확인 필요: ${year}` : null;
  }
  if (options.yearRule === 'warnIfOutside') {
    const min = options.yearMin ?? thisYear;
    const max = options.yearMax ?? thisYear;
    if (year < min || year > max) return `연도 범위 밖: ${year} (${min}~${max})`;
  }
  return null;
}

/** withDate에 {num}이 없으면 날짜만 추출 모드 */
function isDateOnlyMode(options) {
  return !String(options?.format?.withDate ?? '').includes('{num}');
}

/**
 * 찾은 날짜들을 dateOnly 형식으로 이어 붙입니다.
 * @param {{ start: number, end: number, groups: string[] }[]} dates
 * @param {ReturnType<typeof normalizeDocNumberOptions>} options
 * @returns {{ text: string, warnings: string[], keptOriginal: boolean } | null}
 *   null = 잘못된 날짜(호출측에서 원본 유지)
 */
function formatDateMatches(dates, options) {
  const warnings = [];
  const parts = [];
  for (const matchedDate of dates) {
    const year = Number(matchedDate.groups[0]);
    const month = Number(matchedDate.groups[1]);
    const day = Number(matchedDate.groups[2]);
    if (!isValidYmd(year, month, day)) {
      return null;
    }
    const yw = yearWarning(year, options);
    if (yw) warnings.push(yw);
    parts.push(
      applyTemplate(options.format.dateOnly, { yyyy: year, m: month, d: day }, options.format),
    );
  }
  return {
    text: parts.join(options.format.multiJoin),
    warnings,
    keptOriginal: false,
  };
}

/**
 * 날짜만 추출·정리.
 * - extract 모드(번호 구성=날짜만): 공문번호 문장에서도 날짜만 뽑고, 없으면 비움.
 * - 그 외: 날짜만 있는 셀만 변환(다른 글자가 있으면 원본 유지).
 * @param {string} source
 * @param {{ start: number, end: number, groups: string[] }[]} dates
 * @param {ReturnType<typeof normalizeDocNumberOptions>} options
 * @param {{ extract?: boolean }} [opts]
 */
function convertDatesOnly(source, dates, options, opts = {}) {
  const extract = opts.extract === true;

  if (!dates.length) {
    if (extract) {
      return { text: '', warnings: ['날짜 없음'], keptOriginal: false };
    }
    return { text: source, warnings: ['공문번호 확인 필요'], keptOriginal: true };
  }

  if (!extract) {
    let rest = source;
    for (const d of [...dates].sort((a, b) => b.start - a.start)) {
      rest = rest.slice(0, d.start) + rest.slice(d.end);
    }
    rest = rest.replace(/[\s()[\]{}.,/·\-－–—년월일]+/g, '');
    if (rest.length > 0) {
      return {
        text: source,
        warnings: ['날짜 외 내용이 있어 날짜만 변환하지 않음'],
        keptOriginal: true,
      };
    }
  }

  const formatted = formatDateMatches(dates, options);
  if (!formatted) {
    return { text: source, warnings: ['잘못된 날짜'], keptOriginal: true };
  }
  return formatted;
}

/**
 * 공문번호 칸에서 하이픈 앞 기관명을 뽑습니다. (기관열 미사용 시)
 * @param {string} source
 * @param {number} numberStart
 * @param {number} segmentStart
 */
function orgFromDocCell(source, numberStart, segmentStart) {
  let before = source.slice(segmentStart, numberStart).trim();
  if (!before) return '';
  const embeddedDates = findDates(before);
  for (const d of [...embeddedDates].sort((a, b) => b.start - a.start)) {
    before = `${before.slice(0, d.start)}${before.slice(d.end)}`.trim();
  }
  before = before.replace(/^[\s·,./()]+|[\s·,./()]+$/g, '').trim();
  const lines = before.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : before;
}

/**
 * @param {unknown} organization
 * @param {unknown} original
 * @param {unknown} [rawOptions]
 * @returns {{ text: string, warnings: string[], keptOriginal: boolean }}
 */
export function convertDocument(organization, original, rawOptions) {
  const options = normalizeDocNumberOptions(rawOptions);
  const useOrgColumn = !isOrgColumnDisabled(options.orgColumn);
  const columnOrg = useOrgColumn ? String(organization ?? '').trim() : '';
  const source = String(original ?? '').trim();
  const dates = findDates(source);

  // 번호 구성=날짜만 → 공문번호 문장·순수 날짜 셀 모두에서 날짜만 뽑아 정리 (없으면 비움)
  if (isDateOnlyMode(options)) {
    return convertDatesOnly(source, dates, options, { extract: true });
  }

  let numbers = findAll(source, NUMBER_PATTERN);
  numbers = numbers.filter((n) => !dates.some((d) => d.start <= n.start && n.start < d.end));

  // 기관열 미사용이고 하이픈 번호가 없으면 단독 숫자도 공문번호로 본다
  if (!numbers.length && !useOrgColumn) {
    numbers = findAll(source, LOOSE_NUMBER_PATTERN).filter(
      (n) => !dates.some((d) => d.start <= n.start && n.start < d.end),
    );
  }

  if (!numbers.length) {
    return convertDatesOnly(source, dates, options);
  }

  if (useOrgColumn && !columnOrg) {
    return { text: source, warnings: ['기관명을 찾을 수 없음'], keptOriginal: true };
  }

  const results = [];
  const warnings = [];
  const usedDates = new Set();

  for (let i = 0; i < numbers.length; i += 1) {
    const number = numbers[i];
    const docNumber = number.groups[0];
    const segmentStart = i === 0 ? 0 : numbers[i - 1].end;
    const org = useOrgColumn
      ? columnOrg
      : orgFromDocCell(source, number.start, segmentStart);
    const endPosition = i + 1 < numbers.length ? numbers[i + 1].start : source.length;
    const matchingDates = dates.filter((d) => number.end <= d.start && d.start < endPosition);

    if (matchingDates.length > 1) {
      return { text: source, warnings: ['날짜 연결 관계 불명확'], keptOriginal: true };
    }

    if (matchingDates.length === 1) {
      const matchedDate = matchingDates[0];
      usedDates.add(matchedDate.start);
      const year = Number(matchedDate.groups[0]);
      const month = Number(matchedDate.groups[1]);
      const day = Number(matchedDate.groups[2]);
      if (!isValidYmd(year, month, day)) {
        return { text: source, warnings: ['잘못된 날짜'], keptOriginal: true };
      }
      const yw = yearWarning(year, options);
      if (yw) warnings.push(yw);
      results.push(
        applyTemplate(
          options.format.withDate,
          { org, num: docNumber, yyyy: year, m: month, d: day },
          options.format,
        ),
      );
    } else if (options.missingDate === 'errorKeep') {
      return {
        text: source,
        warnings: [`공문번호 ${docNumber}: 날짜 없음 (원본 유지)`],
        keptOriginal: true,
      };
    } else {
      warnings.push(`공문번호 ${docNumber}: 날짜 없음`);
      results.push(applyTemplate(options.format.withoutDate, { org, num: docNumber }, options.format));
    }
  }

  if (usedDates.size !== dates.length) {
    return { text: source, warnings: ['날짜 연결 관계 확인 필요'], keptOriginal: true };
  }

  return {
    text: results.join(options.format.multiJoin),
    warnings,
    keptOriginal: false,
  };
}

/**
 * @param {unknown} value
 */
function isBlankOrg(value) {
  if (value == null) return true;
  const text = String(value).trim().toLowerCase();
  return text === '' || text === 'none' || text === 'nan' || text === 'null';
}

/**
 * @param {import('exceljs').Cell} cell
 */
function isFormulaCell(cell) {
  return Boolean(cell.formula || cell.sharedFormula);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part?.text ?? '').join('');
    }
    if ('text' in value && value.text != null) return String(value.text);
    if ('result' in value && value.result != null) return cellText(value.result);
  }
  return String(value);
}

/**
 * @param {string} filePath
 */
function uniqueOutputPaths(filePath) {
  const { dir, name, ext } = path.parse(filePath);
  let outputPath = path.join(dir, `${name}_정리완료${ext}`);
  let logPath = path.join(dir, `${name}_확인필요.txt`);
  let index = 1;
  while (fs.existsSync(outputPath) || fs.existsSync(logPath)) {
    outputPath = path.join(dir, `${name}_정리완료_${index}${ext}`);
    logPath = path.join(dir, `${name}_확인필요_${index}.txt`);
    index += 1;
  }
  return { outputPath, logPath };
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
export function listXlsx(dir) {
  const resolved = path.resolve(String(dir ?? '').trim());
  if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('폴더를 찾을 수 없습니다.');
  }
  return fs
    .readdirSync(resolved)
    .filter((name) => /\.xlsx$/i.test(name) && !name.startsWith('~$') && !/_정리완료(_\d+)?\.xlsx$/i.test(name))
    .map((name) => path.join(resolved, name))
    .sort((a, b) => a.localeCompare(b, 'ko'));
}

/**
 * @param {import('exceljs').Workbook} workbook
 * @param {ReturnType<typeof normalizeDocNumberOptions>} options
 */
function selectedSheets(workbook, options) {
  if (options.sheets === 'all') return workbook.worksheets;
  const wanted = new Set(options.sheets);
  return workbook.worksheets.filter((sheet) => wanted.has(sheet.name));
}

/**
 * @param {string} filePath
 * @param {unknown} [rawOptions]
 */
async function loadWorkbook(filePath) {
  const resolved = path.resolve(String(filePath ?? '').trim());
  if (!resolved || !fs.existsSync(resolved)) {
    throw new Error('엑셀 파일을 찾을 수 없습니다.');
  }
  if (!/\.xlsx$/i.test(resolved)) {
    throw new Error('xlsx 파일만 처리할 수 있습니다.');
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolved);
  return { resolved, workbook };
}

/**
 * ExcelJS 시트의 앞부분을 행 배열·병합 정보로 뽑습니다. (헤더 자동 인식용)
 * @param {import('exceljs').Worksheet} sheet
 * @param {number} [maxRows]
 */
function sheetPreviewGrid(sheet, maxRows = 12) {
  const bottom = Math.max(sheet.actualRowCount || 0, sheet.dimensions?.bottom || 0, 0);
  const right = Math.max(sheet.actualColumnCount || 0, sheet.dimensions?.right || 0, 26);
  const limit = Math.min(Math.max(bottom, 1), maxRows);
  const width = Math.min(Math.max(right, 1), 40);

  /** @type {string[][]} */
  const rawRows = [];
  for (let r = 1; r <= limit; r += 1) {
    /** @type {string[]} */
    const row = [];
    for (let c = 1; c <= width; c += 1) {
      row.push(cellText(sheet.getCell(r, c).value).trim());
    }
    rawRows.push(row);
  }

  /** @type {Array<{ s: { r: number, c: number }, e: { r: number, c: number } }>} */
  const merges = [];
  const mergeMap = sheet._merges && typeof sheet._merges === 'object' ? sheet._merges : {};
  for (const range of Object.values(mergeMap)) {
    const model = range?.model ?? range;
    if (!model) continue;
    const top = Number(model.top);
    const left = Number(model.left);
    const bottomRow = Number(model.bottom ?? model.top);
    const rightCol = Number(model.right ?? model.left);
    if (![top, left, bottomRow, rightCol].every((n) => Number.isFinite(n) && n >= 1)) continue;
    merges.push({
      s: { r: top - 1, c: left - 1 },
      e: { r: bottomRow - 1, c: rightCol - 1 },
    });
  }

  // ExcelJS는 병합 칸 값을 읽기 시 전체에 채워 둠 → 제목 행 판별용 raw는 좌상단만 남긴다
  for (const range of merges) {
    for (let r = range.s.r; r <= range.e.r; r += 1) {
      if (!rawRows[r]) continue;
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        if (r === range.s.r && c === range.s.c) continue;
        rawRows[r][c] = '';
      }
    }
  }

  return { rawRows, merges, filledRows: fillMergedCells(rawRows, merges) };
}

/**
 * @param {string} filePath
 * @param {unknown} [rawOptions]
 */
export async function inspectWorkbook(filePath) {
  const { resolved, workbook } = await loadWorkbook(filePath);

  /** @type {{ orgColumn: number | null, docColumn: number | null, headerRows: number | null, headerStart: number | null, headerEnd: number | null }} */
  const hint = {
    orgColumn: null,
    docColumn: null,
    headerRows: null,
    headerStart: null,
    headerEnd: null,
  };

  const sheets = workbook.worksheets.map((sheet, sheetIndex) => {
    const { rawRows, merges, filledRows } = sheetPreviewGrid(sheet);
    const detected = detectHeaderRange(filledRows, { merges, rawRows });
    const headerEnd = Math.max(1, Number(detected.end) || 1);
    const headerStart = Math.max(1, Math.min(Number(detected.start) || 1, headerEnd));

    if (sheetIndex === 0) {
      hint.headerStart = headerStart;
      hint.headerEnd = headerEnd;
      // 데이터 시작 행 = headerEnd + 1 → 건너뛸 행 수 = headerEnd
      hint.headerRows = headerEnd;
    }

    /** @type {{ column: number, letter: string, text: string }[]} */
    const header = [];
    const labelRow = filledRows[headerEnd - 1] || [];
    for (let col = 1; col <= Math.max(labelRow.length, 26); col += 1) {
      const parts = [];
      for (let r = headerStart; r <= headerEnd; r += 1) {
        const text = String(filledRows[r - 1]?.[col - 1] ?? '').trim();
        if (!text) continue;
        if (parts[parts.length - 1] !== text) parts.push(text);
      }
      const text = parts.join(' ');
      if (text) header.push({ column: col, letter: columnLetter(col), text });
    }

    if (sheetIndex === 0) {
      for (const cell of header) {
        const t = cell.text.replace(/\s+/g, '');
        if (hint.orgColumn == null && /(기관|학교|제출)/.test(t)) hint.orgColumn = cell.column;
        if (hint.docColumn == null && /(공문|문서번호|문서\s*번호|날짜|일자)/.test(t)) {
          hint.docColumn = cell.column;
        }
      }
    }

    const rowCount = Math.max(sheet.actualRowCount || 0, sheet.dimensions?.bottom || 0, 0);
    return {
      name: sheet.name,
      header,
      rowCount,
      headerStart,
      headerEnd,
    };
  });

  return { path: resolved, sheets, hint };
}

/**
 * @typedef {{
 *   sheet: string,
 *   row: number,
 *   org: string,
 *   original: string,
 *   converted: string,
 *   warnings: string[],
 *   inherited: boolean,
 *   willChange: boolean,
 * }} ScanRow
 */

/**
 * @param {import('exceljs').Workbook} workbook
 * @param {ReturnType<typeof normalizeDocNumberOptions>} options
 * @returns {{ rows: ScanRow[], checkedCount: number, changeCount: number, inheritedCount: number, warningCount: number }}
 */
function scanLoadedWorkbook(workbook, options) {
  const orgCol = parseColumn(options.orgColumn, { optional: true });
  const docCol = parseColumn(options.docColumn);
  const useOrg = orgCol != null;
  const startRow = options.headerRows + 1;

  /** @type {ScanRow[]} */
  const rows = [];
  let checkedCount = 0;
  let changeCount = 0;
  let inheritedCount = 0;
  let warningCount = 0;

  for (const sheet of selectedSheets(workbook, options)) {
    /** @type {string | null} */
    let lastOrganization = null;
    const rowCount = Math.max(sheet.actualRowCount || 0, sheet.dimensions?.bottom || 0, 0);

    for (let row = startRow; row <= rowCount; row += 1) {
      const cell = sheet.getCell(row, docCol);
      const original = cell.value;

      let inherited = false;
      /** @type {string | null} */
      let organization = '';

      if (useOrg) {
        organization = sheet.getCell(row, orgCol).value;
        if (!isBlankOrg(organization)) {
          organization = String(organization).trim();
          lastOrganization = organization;
        } else if (options.inheritOrg) {
          organization = lastOrganization;
          inherited = true;
        } else {
          organization = null;
        }
      }

      if (original == null) continue;
      if (isFormulaCell(cell)) continue;

      const originalText = cellText(original);
      if (!originalText.trim()) continue;

      checkedCount += 1;

      const { text: converted, warnings, keptOriginal } = convertDocument(
        organization ?? '',
        originalText,
        options,
      );
      const willChange = !keptOriginal && String(originalText) !== converted;
      if (willChange) {
        changeCount += 1;
        if (inherited) inheritedCount += 1;
      }
      if (warnings.length) warningCount += 1;

      rows.push({
        sheet: sheet.name,
        row,
        org: organization ? String(organization) : '',
        original: originalText,
        converted,
        warnings,
        inherited,
        willChange,
      });
    }
  }

  return { rows, checkedCount, changeCount, inheritedCount, warningCount };
}

/**
 * @param {string} filePath
 * @param {unknown} [rawOptions]
 * @param {{ sampleLimit?: number }} [previewOpts]
 */
export async function scanWorkbook(filePath, rawOptions, previewOpts = {}) {
  const options = normalizeDocNumberOptions(rawOptions);
  const { resolved, workbook } = await loadWorkbook(filePath);
  const scanned = scanLoadedWorkbook(workbook, options);
  const sampleLimit = Math.max(0, Number(previewOpts.sampleLimit) || 200);
  const sample = scanned.rows.filter((r) => r.willChange || r.warnings.length).slice(0, sampleLimit);

  return {
    path: resolved,
    ...scanned,
    sample,
    sampleTruncated: scanned.rows.filter((r) => r.willChange || r.warnings.length).length > sample.length,
  };
}

/**
 * @param {string} filePath
 * @param {unknown} [rawOptions]
 */
export async function applyWorkbook(filePath, rawOptions) {
  const options = normalizeDocNumberOptions(rawOptions);
  const { resolved, workbook } = await loadWorkbook(filePath);
  const docCol = parseColumn(options.docColumn);
  const scanned = scanLoadedWorkbook(workbook, options);

  for (const item of scanned.rows) {
    if (!item.willChange) continue;
    const sheet = workbook.getWorksheet(item.sheet);
    if (!sheet) continue;
    const cell = sheet.getCell(item.row, docCol);
    cell.value = item.converted;
    cell.alignment = {
      ...(cell.alignment || {}),
      wrapText: true,
    };
  }

  const { outputPath, logPath } = uniqueOutputPaths(resolved);
  await workbook.xlsx.writeFile(outputPath);

  const warningList = scanned.rows
    .filter((r) => r.warnings.length)
    .map(
      (r) =>
        `[${r.sheet}!${columnLetter(docCol)}${r.row}]\n기관명: ${r.org || '(없음)'}\n원본: ${r.original}\n변환: ${r.converted}\n사유: ${r.warnings.join(', ')}\n`,
    );

  const logBody = [
    '공문번호 및 날짜 정리 결과',
    '='.repeat(50),
    `검사 셀: ${scanned.checkedCount}개`,
    `수정 셀: ${scanned.changeCount}개`,
    `앞선 기관명 적용 수정: ${scanned.inheritedCount}개`,
    `확인 필요: ${warningList.length}개`,
    '',
    ...warningList.flatMap((warning) => [warning, '-'.repeat(50)]),
    '',
  ].join('\n');

  fs.writeFileSync(logPath, `\ufeff${logBody}`, 'utf8');

  return {
    path: resolved,
    outputPath,
    logPath,
    checkedCount: scanned.checkedCount,
    modifiedCount: scanned.changeCount,
    inheritedCount: scanned.inheritedCount,
    warningCount: warningList.length,
  };
}

/**
 * @param {unknown} plans
 * @param {unknown} [fallbackOptions]
 * @returns {{ path: string, options: ReturnType<typeof normalizeDocNumberOptions> }[]}
 */
function normalizePlans(plans, fallbackOptions) {
  const base = normalizeDocNumberOptions(fallbackOptions);
  const list = Array.isArray(plans) ? plans : [];
  /** @type {{ path: string, options: ReturnType<typeof normalizeDocNumberOptions> }[]} */
  const out = [];
  for (const plan of list) {
    const filePath = String(plan?.path ?? '').trim();
    if (!filePath) continue;
    const override = plan?.options && typeof plan.options === 'object' ? plan.options : {};
    out.push({
      path: filePath,
      options: normalizeDocNumberOptions({
        ...base,
        ...override,
        format: {
          ...base.format,
          ...(override.format && typeof override.format === 'object' ? override.format : {}),
        },
      }),
    });
  }
  return out;
}

/**
 * @param {string[]} paths
 * @param {unknown} [rawOptions]
 * @param {{ sampleLimit?: number, plans?: unknown }} [previewOpts]
 */
export async function previewPaths(paths, rawOptions, previewOpts = {}) {
  const fromPlans = normalizePlans(previewOpts.plans, rawOptions);
  const list =
    fromPlans.length > 0
      ? fromPlans
      : (Array.isArray(paths) ? paths.map(String).filter(Boolean) : []).map((filePath) => ({
          path: filePath,
          options: normalizeDocNumberOptions(rawOptions),
        }));
  if (!list.length) throw new Error('엑셀 파일을 선택해 주세요.');

  const files = [];
  let checkedCount = 0;
  let changeCount = 0;
  let inheritedCount = 0;
  let warningCount = 0;
  /** @type {Array<ScanRow & { file: string }>} */
  const sample = [];
  const sampleLimit = Math.max(0, Number(previewOpts.sampleLimit) || 200);

  for (const plan of list) {
    const result = await scanWorkbook(plan.path, plan.options, { sampleLimit });
    files.push({
      path: result.path,
      checkedCount: result.checkedCount,
      changeCount: result.changeCount,
      inheritedCount: result.inheritedCount,
      warningCount: result.warningCount,
      layout: {
        orgColumn: plan.options.orgColumn,
        docColumn: plan.options.docColumn,
        headerRows: plan.options.headerRows,
      },
    });
    checkedCount += result.checkedCount;
    changeCount += result.changeCount;
    inheritedCount += result.inheritedCount;
    warningCount += result.warningCount;
    for (const row of result.sample) {
      if (sample.length >= sampleLimit) break;
      sample.push({ ...row, file: path.basename(result.path) });
    }
  }

  return {
    files,
    checkedCount,
    changeCount,
    inheritedCount,
    warningCount,
    sample,
    sampleTruncated: sample.length >= sampleLimit,
  };
}

/**
 * @param {string[]} paths
 * @param {unknown} [rawOptions]
 * @param {{ plans?: unknown }} [applyOpts]
 */
export async function applyPaths(paths, rawOptions, applyOpts = {}) {
  const fromPlans = normalizePlans(applyOpts.plans, rawOptions);
  const list =
    fromPlans.length > 0
      ? fromPlans
      : (Array.isArray(paths) ? paths.map(String).filter(Boolean) : []).map((filePath) => ({
          path: filePath,
          options: normalizeDocNumberOptions(rawOptions),
        }));
  if (!list.length) throw new Error('엑셀 파일을 선택해 주세요.');

  const results = [];
  for (const plan of list) {
    const result = await applyWorkbook(plan.path, plan.options);
    results.push({
      ...result,
      layout: {
        orgColumn: plan.options.orgColumn,
        docColumn: plan.options.docColumn,
        headerRows: plan.options.headerRows,
      },
    });
  }
  return {
    results,
    checkedCount: results.reduce((n, r) => n + r.checkedCount, 0),
    modifiedCount: results.reduce((n, r) => n + r.modifiedCount, 0),
    inheritedCount: results.reduce((n, r) => n + r.inheritedCount, 0),
    warningCount: results.reduce((n, r) => n + r.warningCount, 0),
  };
}

/** @deprecated use applyWorkbook */
export async function processExcel(filePath, rawOptions) {
  return applyWorkbook(filePath, rawOptions);
}
