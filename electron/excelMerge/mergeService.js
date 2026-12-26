/**
 * 여러 Excel 파일을 하나의 .xlsx 로 병합합니다.
 * sheets / append / same_name / named / join / folder
 * .xlsx 계열은 원본 서식을 유지하고, .xls/.xlsb 는 Excel COM 변환이 되면 서식을 유지합니다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { detectHeaderRange, normalizeHeaderRange } from '../excel/headerRange.js';
import { createLegacyConvertCache } from '../excel/legacyToXlsx.js';
import {
  applyGridBordersIfBare,
  copyCellStyle,
  copyWorksheet,
  listSheetMerges,
  plainCellValue,
} from '../excel/sheetCopy.js';
import {
  formatCellRef,
  parseKeyColumnRange,
} from '../../shared/headerSpan.js';

const require = createRequire(import.meta.url);
const XLSX = require('../excelCompare/xlsx.full.min.cjs');

export const MODE_SHEETS = 'sheets';
export const MODE_APPEND = 'append';
export const MODE_SAME_NAME = 'same_name';
export const MODE_NAMED = 'named';
export const MODE_JOIN = 'join';
export const MODE_FOLDER = 'folder';

export const SHEET_SCOPE_FIRST = 'first';
export const SHEET_SCOPE_ALL = 'all';

export const NAME_FILE = 'file';
export const NAME_SHEET = 'sheet';
export const NAME_FILE_SHEET = 'file_sheet';

export const NAMED_AS_SHEETS = 'sheets';
export const NAMED_AS_APPEND = 'append';

/** 이어 붙일 때 열을 헤더 이름으로 맞춤 (기본) */
export const COLUMN_ALIGN_HEADER = 'header';
/** 이어 붙일 때 열을 왼쪽부터 위치 기준으로 맞춤 */
export const COLUMN_ALIGN_POSITION = 'position';

const OPENXML = new Set(['.xlsx', '.xlsm', '.xltx', '.xltm']);
const LEGACY = new Set(['.xls', '.xlt', '.xlsb']);
export const EXCEL_EXTENSIONS = [...OPENXML, ...LEGACY];

const ALL_MODES = new Set([
  MODE_SHEETS,
  MODE_APPEND,
  MODE_SAME_NAME,
  MODE_NAMED,
  MODE_JOIN,
  MODE_FOLDER,
]);

/**
 * @param {string} filePath
 */
export function isExcelFile(filePath) {
  return EXCEL_EXTENSIONS.includes(path.extname(String(filePath || '')).toLowerCase());
}

/**
 * @param {string} name
 */
export function sanitizeMergeName(name) {
  let base = String(name ?? '').trim() || '병합';
  base = base.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  return base || '병합';
}

/**
 * @param {string[]} paths
 * @param {string} outputDir
 * @param {string} outputName
 */
export function resolveOutputPath(paths, outputDir, outputName) {
  const first = String(paths[0] || '');
  const folder = String(outputDir || '').trim() || path.dirname(first);
  return path.join(folder, `${sanitizeMergeName(outputName)}.xlsx`);
}

/**
 * @param {string} raw
 * @param {Set<string>} used
 */
function uniqueSheetName(raw, used) {
  let base = String(raw ?? '')
    .replace(/[\\/*?:[\]]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) base = 'Sheet';
  base = base.slice(0, 31);
  let name = base;
  let n = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = `_${n}`;
    name = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    n += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

/**
 * @param {string} filePath
 * @param {string} sheetName
 * @param {string} nameMode
 * @param {boolean} multiSheet
 * @param {string} [folderRoot]
 */
function makeSheetTitle(filePath, sheetName, nameMode, multiSheet, folderRoot) {
  const stem = path.parse(filePath).name || '파일';
  const sheet = String(sheetName || 'Sheet').trim() || 'Sheet';
  if (folderRoot) {
    const rel = path.relative(folderRoot, filePath);
    const relStem = path.join(path.dirname(rel), path.parse(rel).name).replace(/\\/g, '/');
    const label = relStem.replace(/^\.\//, '') || stem;
    if (multiSheet || nameMode === NAME_FILE_SHEET) return `${label}_${sheet}`;
    return label;
  }
  if (nameMode === NAME_SHEET) return sheet;
  if (nameMode === NAME_FILE_SHEET || multiSheet) return `${stem}_${sheet}`;
  return stem;
}

/**
 * @param {string[]} paths
 */
function commonParentDir(paths) {
  if (paths.length === 0) return '';
  const dirs = paths.map((p) => path.dirname(path.resolve(p)));
  let common = dirs[0].split(path.sep);
  for (let i = 1; i < dirs.length; i += 1) {
    const parts = dirs[i].split(path.sep);
    let j = 0;
    while (j < common.length && j < parts.length && common[j] === parts[j]) j += 1;
    common = common.slice(0, j);
  }
  if (common.length === 0) return path.parse(dirs[0]).root || dirs[0];
  return common.join(path.sep);
}

function readBook(filePath) {
  const buf = fs.readFileSync(filePath);
  return XLSX.read(buf, { type: 'buffer', cellDates: true, dense: false });
}

/**
 * @typedef {{
 *   rows: unknown[][],
 *   styleRows: Array<Array<import('exceljs').Cell | null>> | null,
 *   sourceSheet: import('exceljs').Worksheet | null,
 * }} StyledSheetData
 */

/**
 * ExcelJS 시트를 값·셀 참조로 읽습니다. 병합 칸은 좌상단 값으로 채웁니다.
 * @param {import('exceljs').Worksheet} sheet
 * @returns {StyledSheetData}
 */
function readExcelJsSheet(sheet) {
  let maxRow = Math.max(sheet.rowCount || 0, sheet.actualRowCount || 0);
  let maxCol = Math.max(sheet.columnCount || 0, sheet.actualColumnCount || 0);
  const merges = listSheetMerges(sheet);
  for (const merge of merges) {
    maxRow = Math.max(maxRow, merge.er);
    maxCol = Math.max(maxCol, merge.ec);
  }

  /** @type {unknown[][]} */
  const rows = [];
  /** @type {Array<Array<import('exceljs').Cell | null>>} */
  const styleRows = [];
  for (let r = 1; r <= maxRow; r += 1) {
    /** @type {unknown[]} */
    const values = [];
    /** @type {Array<import('exceljs').Cell | null>} */
    const cells = [];
    const excelRow = sheet.getRow(r);
    for (let c = 1; c <= maxCol; c += 1) {
      const cell = excelRow.getCell(c);
      cells.push(cell);
      values.push(plainCellValue(cell));
    }
    rows.push(values);
    styleRows.push(cells);
  }

  for (const merge of merges) {
    const master = rows[merge.sr - 1]?.[merge.sc - 1] ?? '';
    const masterCell = styleRows[merge.sr - 1]?.[merge.sc - 1] ?? null;
    for (let r = merge.sr; r <= merge.er; r += 1) {
      for (let c = merge.sc; c <= merge.ec; c += 1) {
        while (rows.length < r) {
          rows.push([]);
          styleRows.push([]);
        }
        while (rows[r - 1].length < c) rows[r - 1].push('');
        while (styleRows[r - 1].length < c) styleRows[r - 1].push(null);
        if (rows[r - 1][c - 1] === '' || rows[r - 1][c - 1] == null) {
          rows[r - 1][c - 1] = master;
        }
        if (!styleRows[r - 1][c - 1]) styleRows[r - 1][c - 1] = masterCell;
      }
    }
  }

  return { rows, styleRows, sourceSheet: sheet };
}

/**
 * 서식 유지가 가능하면 ExcelJS, 아니면 기존 값 읽기.
 * @param {string} filePath
 * @param {{ resolveOpenXml: (p: string) => Promise<string> }} cache
 */
async function loadMergeSource(filePath, cache) {
  const openPath = await cache.resolveOpenXml(filePath);
  const ext = path.extname(openPath).toLowerCase();
  if (OPENXML.has(ext)) {
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(openPath);
      return {
        type: /** @type {const} */ ('exceljs'),
        wb,
        sheetNames: wb.worksheets.map((sheet) => sheet.name),
      };
    } catch {
      // ExcelJS 가 못 읽으면 값 위주로 이어갑니다.
    }
  }
  const wb = readBook(filePath);
  return {
    type: /** @type {const} */ ('sheetjs'),
    wb,
    sheetNames: Array.isArray(wb.SheetNames) ? wb.SheetNames : [],
  };
}

/**
 * @param {Awaited<ReturnType<typeof loadMergeSource>>} source
 * @param {string} sheetName
 * @returns {StyledSheetData}
 */
function readStyledSheet(source, sheetName) {
  if (source.type === 'exceljs') {
    const sheet = source.wb.getWorksheet(sheetName);
    if (!sheet) return { rows: [], styleRows: [], sourceSheet: null };
    return readExcelJsSheet(sheet);
  }
  return { rows: sheetToRows(source.wb, sheetName), styleRows: null, sourceSheet: null };
}

/**
 * 헤더 범위에 맞춰 값·서식 행을 자릅니다. 여러 줄 헤더는 기존처럼 한 줄로 펼칩니다.
 * @param {StyledSheetData} data
 * @param {{ start: number, end: number }} range
 * @returns {StyledSheetData}
 */
function prepareAppendStyled(data, range) {
  const rows = data.rows;
  if (!rows.length) return data;
  const start = Math.max(1, Math.min(range.start, rows.length));
  const end = Math.max(start, Math.min(range.end, rows.length));
  if (start === 1 && end === 1) return data;
  const flat = flattenHeaderBlock(rows.slice(start - 1, end));
  const headerStyles = data.styleRows ? data.styleRows[end - 1] || [] : null;
  return {
    rows: [flat, ...rows.slice(end)],
    styleRows: data.styleRows ? [headerStyles, ...data.styleRows.slice(end)] : null,
    sourceSheet: data.sourceSheet,
  };
}

/**
 * 병합 칸 값을 범위 전체에 채웁니다. (시트JS는 좌상단만 값을 둡니다.)
 * @param {import('xlsx').WorkSheet} sheet
 * @param {unknown[][]} rows
 * @returns {unknown[][]}
 */
function fillMergedCells(sheet, rows) {
  const merges = sheet?.['!merges'];
  if (!Array.isArray(merges) || merges.length === 0) return rows;
  /** @type {unknown[][]} */
  const out = rows.map((row) => (Array.isArray(row) ? [...row] : []));
  for (const range of merges) {
    if (!range?.s || !range?.e) continue;
    const sr = Number(range.s.r) || 0;
    const sc = Number(range.s.c) || 0;
    const er = Number(range.e.r) || sr;
    const ec = Number(range.e.c) || sc;
    while (out.length <= sr) out.push([]);
    while (out[sr].length <= sc) out[sr].push('');
    const value = out[sr][sc] ?? '';
    for (let r = sr; r <= er; r += 1) {
      for (let c = sc; c <= ec; c += 1) {
        while (out.length <= r) out.push([]);
        while (out[r].length <= c) out[r].push('');
        if (out[r][c] === '' || out[r][c] == null) {
          out[r][c] = value;
        }
      }
    }
  }
  return out;
}

/**
 * @param {import('xlsx').WorkBook} wb
 * @param {string} sheetName
 * @returns {unknown[][]}
 */
function sheetToRows(wb, sheetName) {
  const sheet = wb.Sheets[sheetName];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  return fillMergedCells(sheet, Array.isArray(rows) ? rows : []);
}

/**
 * @param {unknown} value
 */
function cellText(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 헤더 블록 빈칸을 위·왼쪽 값으로 채웁니다. (병합 정보가 빠진 경우 보완)
 * @param {unknown[][]} block
 * @returns {unknown[][]}
 */
function fillHeaderBlock(block) {
  const height = block.length;
  if (height === 0) return [];
  let width = 0;
  for (const row of block) {
    width = Math.max(width, Array.isArray(row) ? row.length : 0);
  }
  /** @type {string[][]} */
  const grid = block.map((row) => {
    const list = Array.isArray(row) ? row : [];
    /** @type {string[]} */
    const next = [];
    for (let c = 0; c < width; c += 1) next.push(cellText(list[c]));
    return next;
  });
  for (let c = 0; c < width; c += 1) {
    let carry = '';
    for (let r = 0; r < height; r += 1) {
      if (grid[r][c]) carry = grid[r][c];
      else if (carry) grid[r][c] = carry;
    }
  }
  for (let r = 0; r < height; r += 1) {
    let carry = '';
    for (let c = 0; c < width; c += 1) {
      if (grid[r][c]) carry = grid[r][c];
      else if (carry) grid[r][c] = carry;
    }
  }
  return grid;
}

/**
 * 여러 헤더 행을 열마다 `상위|하위` 한 줄로 펼칩니다.
 * @param {unknown[][]} block
 * @returns {string[]}
 */
function flattenHeaderBlock(block) {
  const filled = fillHeaderBlock(block);
  if (!filled.length) return [];
  const width = filled[0]?.length || 0;
  /** @type {string[]} */
  const keys = [];
  for (let c = 0; c < width; c += 1) {
    /** @type {string[]} */
    const parts = [];
    for (let r = 0; r < filled.length; r += 1) {
      const text = cellText(filled[r][c]);
      if (!text) continue;
      const last = parts[parts.length - 1];
      if (last && last.toLowerCase() === text.toLowerCase()) continue;
      parts.push(text);
    }
    keys.push(parts.join('|'));
  }
  return keys;
}

/**
 * 첫 시트의 헤더 행 범위를 자동으로 고릅니다.
 * @param {string} filePath
 * @returns {{ start: number, end: number, sheetName: string }}
 */
export function detectHeaderFromFile(filePath) {
  const wb = readBook(filePath);
  const sheetName = Array.isArray(wb.SheetNames) ? wb.SheetNames[0] : '';
  if (!sheetName || !wb.Sheets?.[sheetName]) return { start: 1, end: 1, sheetName: '' };
  const sheet = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  const rawRows = Array.isArray(raw) ? raw : [];
  const merges = Array.isArray(sheet['!merges']) ? sheet['!merges'] : [];
  const filled = fillMergedCells(sheet, rawRows);
  const detected = detectHeaderRange(filled, { merges, rawRows });
  return { ...detected, sheetName };
}

/**
 * @param {unknown} raw
 */
export function normalizeHeaderRowCount(raw) {
  const n = Math.floor(Number(raw) || 1);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 20);
}

/**
 * @param {string} text
 * @returns {string[]}
 */
export function parseSheetFilters(text) {
  return String(text ?? '')
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * @param {string[]} sheetNames
 * @param {string[]} filters
 * @returns {string[]}
 */
function matchSheetNames(sheetNames, filters) {
  if (!filters.length) return [];
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const filter of filters) {
    const asIndex = Number(filter);
    if (Number.isInteger(asIndex) && asIndex >= 1 && asIndex <= sheetNames.length) {
      const name = sheetNames[asIndex - 1];
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(name);
      }
      continue;
    }
    const lower = filter.toLowerCase();
    const exact = sheetNames.find((name) => name.toLowerCase() === lower);
    if (exact) {
      const key = exact.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(exact);
      }
      continue;
    }
    // 부분 일치
    for (const name of sheetNames) {
      if (!name.toLowerCase().includes(lower)) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

/**
 * @param {import('exceljs').Worksheet} target
 * @param {unknown[][]} rows
 * @param {number} startRow 1-based
 * @param {{
 *   sourceLabel?: string,
 *   colOffset?: number,
 *   styleRows?: Array<Array<import('exceljs').Cell | null>> | null,
 *   styleRowOffset?: number,
 * }} [opts]
 * @returns {number} next row
 */
function writeRows(target, rows, startRow, opts = {}) {
  let rowNum = startRow;
  const colOffset = Number(opts.colOffset) || 0;
  const styleRows = opts.styleRows;
  const styleRowOffset = Number(opts.styleRowOffset) || 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const list = Array.isArray(rows[rowIndex]) ? rows[rowIndex] : [];
    const excelRow = target.getRow(rowNum);
    let col = 1 + colOffset;
    if (opts.sourceLabel != null) {
      excelRow.getCell(col).value = opts.sourceLabel;
      col += 1;
    }
    const styleRow = styleRows?.[styleRowOffset + rowIndex];
    for (let i = 0; i < list.length; i += 1) {
      const value = list[i];
      const outCell = excelRow.getCell(col + i);
      outCell.value = value === '' ? null : value;
      const sourceCell = styleRow?.[i];
      if (sourceCell) copyCellStyle(sourceCell, outCell);
    }
    excelRow.commit();
    rowNum += 1;
  }
  return rowNum;
}

/**
 * 시트 안 중복 헤더를 이름, 이름_2 형태로 구분합니다.
 * @param {unknown[]} headerRow
 * @returns {string[]}
 */
function normalizeHeaderKeys(headerRow) {
  const list = Array.isArray(headerRow) ? headerRow : [];
  /** @type {string[]} */
  const keys = [];
  const used = new Map();
  const width = list.length;
  for (let i = 0; i < width; i += 1) {
    let base = String(list[i] ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!base) base = `__빈열${i + 1}`;
    const lower = base.toLowerCase();
    const count = (used.get(lower) || 0) + 1;
    used.set(lower, count);
    keys.push(count === 1 ? base : `${base}_${count}`);
  }
  return keys;
}

/**
 * @param {Array<{ rows: unknown[][] }>} chunks
 * @returns {string[]}
 */
function collectHeaderUnion(chunks) {
  /** @type {string[]} */
  const order = [];
  const seen = new Set();
  for (const chunk of chunks) {
    const rows = chunk.rows;
    if (!rows.length) continue;
    for (const key of normalizeHeaderKeys(rows[0] || [])) {
      const lower = key.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      order.push(key);
    }
  }
  return order;
}

/**
 * @param {unknown[]} row
 * @param {string[]} sourceKeys
 * @param {string[]} targetKeys
 * @returns {unknown[]}
 */
function remapRowByHeaders(row, sourceKeys, targetKeys) {
  /** @type {Map<string, number>} */
  const indexByKey = new Map();
  for (let i = 0; i < sourceKeys.length; i += 1) {
    indexByKey.set(sourceKeys[i].toLowerCase(), i);
  }
  const list = Array.isArray(row) ? row : [];
  return targetKeys.map((key) => {
    const idx = indexByKey.get(key.toLowerCase());
    if (idx == null) return '';
    return list[idx] ?? '';
  });
}

/**
 * @param {Array<import('exceljs').Cell | null> | null | undefined} styleRow
 * @param {string[]} sourceKeys
 * @param {string[]} targetKeys
 * @returns {Array<import('exceljs').Cell | null>}
 */
function remapStyleRowByHeaders(styleRow, sourceKeys, targetKeys) {
  /** @type {Map<string, number>} */
  const indexByKey = new Map();
  for (let i = 0; i < sourceKeys.length; i += 1) {
    indexByKey.set(sourceKeys[i].toLowerCase(), i);
  }
  const list = Array.isArray(styleRow) ? styleRow : [];
  return targetKeys.map((key) => {
    const idx = indexByKey.get(key.toLowerCase());
    if (idx == null) return null;
    return list[idx] ?? null;
  });
}

/**
 * @param {import('exceljs').Worksheet} target
 * @param {Array<{
 *   rows: unknown[][],
 *   styleRows?: Array<Array<import('exceljs').Cell | null>> | null,
 *   sourceLabel?: string,
 * }>} chunks
 * @param {{
 *   keepFirstHeader: boolean,
 *   addSourceColumn: boolean,
 *   columnAlign?: string,
 * }} opts
 */
function appendChunks(target, chunks, opts) {
  const alignHeader = opts.columnAlign !== COLUMN_ALIGN_POSITION;
  const usable = chunks.filter((chunk) => Array.isArray(chunk.rows) && chunk.rows.length > 0);

  if (!alignHeader) {
    let nextRow = 1;
    let wroteHeader = false;
    for (const chunk of usable) {
      const rows = chunk.rows;
      let body = rows;
      let styleBody = chunk.styleRows;
      let styleOffset = 0;
      if (opts.keepFirstHeader) {
        if (!wroteHeader) {
          const header = rows[0] || [];
          nextRow = writeRows(target, [header], nextRow, {
            sourceLabel: opts.addSourceColumn ? '출처' : undefined,
            styleRows: chunk.styleRows,
          });
          wroteHeader = true;
          body = rows.slice(1);
          styleBody = chunk.styleRows ? chunk.styleRows.slice(1) : null;
        } else {
          body = rows.slice(1);
          styleBody = chunk.styleRows ? chunk.styleRows.slice(1) : null;
        }
      }
      nextRow = writeRows(target, body, nextRow, {
        sourceLabel: opts.addSourceColumn && chunk.sourceLabel ? chunk.sourceLabel : undefined,
        styleRows: styleBody,
        styleRowOffset: styleOffset,
      });
    }
    return nextRow;
  }

  const columnOrder = collectHeaderUnion(usable);
  let nextRow = 1;
  const firstStyled = usable.find((chunk) => chunk.styleRows);
  if (opts.keepFirstHeader && columnOrder.length > 0) {
    const first = usable[0];
    const sourceKeys = normalizeHeaderKeys(first?.rows?.[0] || []);
    const headerStyles = first?.styleRows?.[0]
      ? remapStyleRowByHeaders(first.styleRows[0], sourceKeys, columnOrder)
      : firstStyled?.styleRows?.[0]
        ? remapStyleRowByHeaders(
            firstStyled.styleRows[0],
            normalizeHeaderKeys(firstStyled.rows[0] || []),
            columnOrder,
          )
        : null;
    nextRow = writeRows(target, [columnOrder], nextRow, {
      sourceLabel: opts.addSourceColumn ? '출처' : undefined,
      styleRows: headerStyles ? [headerStyles] : null,
    });
  }

  for (const chunk of usable) {
    const rows = chunk.rows;
    const sourceKeys = normalizeHeaderKeys(rows[0] || []);
    // 헤더 유지 시 본문만, 아니면 첫 행도 데이터로 쓰되 열 맞춤 키는 첫 행을 사용합니다.
    const dataRows = opts.keepFirstHeader ? rows.slice(1) : rows;
    const dataStyles = chunk.styleRows
      ? opts.keepFirstHeader
        ? chunk.styleRows.slice(1)
        : chunk.styleRows
      : null;
    const remapped = dataRows.map((row) => remapRowByHeaders(row, sourceKeys, columnOrder));
    const remappedStyles = dataStyles
      ? dataStyles.map((styleRow) => remapStyleRowByHeaders(styleRow, sourceKeys, columnOrder))
      : null;
    nextRow = writeRows(target, remapped, nextRow, {
      sourceLabel: opts.addSourceColumn && chunk.sourceLabel ? chunk.sourceLabel : undefined,
      styleRows: remappedStyles,
    });
  }
  return nextRow;
}

/**
 * @param {string[]} paths
 * @param {{
 *   sheetScope: string,
 *   sheetNameMode: string,
 *   folderRoot?: string,
 *   sheetFilter?: string[],
 *   onProgress?: Function,
 * }} cfg
 * @param {import('exceljs').Workbook} outWb
 * @param {Set<string>} usedNames
 */
async function mergeAsSheets(paths, cfg, outWb, usedNames) {
  const total = paths.length;
  for (let i = 0; i < paths.length; i += 1) {
    const filePath = paths[i];
    const base = path.basename(filePath);
    cfg.onProgress?.({ index: i + 1, total, name: base });
    const source = await loadMergeSource(filePath, cfg.cache);
    const names = source.sheetNames;
    if (!names.length) continue;
    let selected =
      cfg.sheetScope === SHEET_SCOPE_ALL ? names : [names[0]];
    if (cfg.sheetFilter?.length) {
      selected = matchSheetNames(names, cfg.sheetFilter);
    }
    const multi = selected.length > 1;
    for (const sheetName of selected) {
      const title = uniqueSheetName(
        makeSheetTitle(
          filePath,
          sheetName,
          cfg.sheetNameMode,
          multi || cfg.sheetScope === SHEET_SCOPE_ALL,
          cfg.folderRoot,
        ),
        usedNames,
      );
      if (source.type === 'exceljs') {
        const sheet = source.wb.getWorksheet(sheetName);
        if (sheet) {
          copyWorksheet(sheet, outWb, title);
          continue;
        }
      }
      const data = readStyledSheet(source, sheetName);
      const target = outWb.addWorksheet(title);
      writeRows(target, data.rows, 1, { styleRows: data.styleRows });
    }
  }
}

/**
 * @param {string[]} paths
 * @param {{
 *   sheetScope: string,
 *   keepFirstHeader: boolean,
 *   addSourceColumn: boolean,
 *   columnAlign?: string,
 *   headerRange?: { start: number, end: number },
 *   sheetFilter?: string[],
 *   onProgress?: Function,
 * }} cfg
 * @param {import('exceljs').Workbook} outWb
 * @param {Set<string>} usedNames
 */
async function mergeAppend(paths, cfg, outWb, usedNames) {
  const target = outWb.addWorksheet(uniqueSheetName('병합', usedNames));
  const headerRange = normalizeHeaderRange(cfg.headerRange?.start, cfg.headerRange?.end);
  /** @type {Array<{ rows: unknown[][], styleRows?: Array<Array<import('exceljs').Cell | null>> | null, sourceLabel?: string }>} */
  const chunks = [];
  const total = paths.length;
  for (let i = 0; i < paths.length; i += 1) {
    const filePath = paths[i];
    const base = path.basename(filePath);
    cfg.onProgress?.({ index: i + 1, total, name: base });
    const source = await loadMergeSource(filePath, cfg.cache);
    const names = source.sheetNames;
    if (!names.length) continue;
    let selected = cfg.sheetScope === SHEET_SCOPE_ALL ? names : [names[0]];
    if (cfg.sheetFilter?.length) {
      selected = matchSheetNames(names, cfg.sheetFilter);
    }
    for (const sheetName of selected) {
      const prepared = prepareAppendStyled(readStyledSheet(source, sheetName), headerRange);
      if (!prepared.rows.length) continue;
      chunks.push({
        rows: prepared.rows,
        styleRows: prepared.styleRows,
        sourceLabel:
          cfg.sheetScope === SHEET_SCOPE_ALL || (cfg.sheetFilter?.length ?? 0) > 0
            ? `${base} / ${sheetName}`
            : base,
      });
    }
  }
  appendChunks(target, chunks, {
    keepFirstHeader: cfg.keepFirstHeader,
    addSourceColumn: cfg.addSourceColumn,
    columnAlign: cfg.columnAlign,
  });
}

/**
 * 같은 시트 이름끼리 아래로 이어 붙입니다.
 * @param {string[]} paths
 * @param {{
 *   keepFirstHeader: boolean,
 *   addSourceColumn: boolean,
 *   columnAlign?: string,
 *   headerRange?: { start: number, end: number },
 *   onProgress?: Function,
 * }} cfg
 * @param {import('exceljs').Workbook} outWb
 * @param {Set<string>} usedNames
 */
async function mergeSameName(paths, cfg, outWb, usedNames) {
  const headerRange = normalizeHeaderRange(cfg.headerRange?.start, cfg.headerRange?.end);
  /** @type {Map<string, { title: string, chunks: Array<{ rows: unknown[][], styleRows?: Array<Array<import('exceljs').Cell | null>> | null, sourceLabel?: string }> }>} */
  const groups = new Map();
  const total = paths.length;
  for (let i = 0; i < paths.length; i += 1) {
    const filePath = paths[i];
    const base = path.basename(filePath);
    cfg.onProgress?.({ index: i + 1, total, name: base });
    const source = await loadMergeSource(filePath, cfg.cache);
    const names = source.sheetNames;
    for (const sheetName of names) {
      const key = sheetName.toLowerCase();
      let group = groups.get(key);
      if (!group) {
        group = { title: sheetName, chunks: [] };
        groups.set(key, group);
      }
      const prepared = prepareAppendStyled(readStyledSheet(source, sheetName), headerRange);
      if (!prepared.rows.length) continue;
      group.chunks.push({ rows: prepared.rows, styleRows: prepared.styleRows, sourceLabel: base });
    }
  }
  for (const group of groups.values()) {
    if (!group.chunks.length) continue;
    const target = outWb.addWorksheet(uniqueSheetName(group.title, usedNames));
    appendChunks(target, group.chunks, {
      keepFirstHeader: cfg.keepFirstHeader,
      addSourceColumn: cfg.addSourceColumn,
      columnAlign: cfg.columnAlign,
    });
  }
}

/**
 * 키 열 범위를 정규화합니다. 시작 칸=헤더, 끝 칸=데이터 마지막(같은 열).
 * @param {unknown} keyFrom
 * @param {unknown} keyTo
 * @param {unknown} [legacyKeyColumn] 예전 키 열 번호(1-based) 호환
 * @returns {{ keyCol: number, headerRow: number, dataEnd: number }}
 */
export function normalizeKeyColumnRange(keyFrom, keyTo, legacyKeyColumn) {
  const parsed = parseKeyColumnRange(String(keyFrom ?? ''), String(keyTo ?? ''));
  if (parsed) return parsed;
  const keyCol = Math.max(1, Math.floor(Number(legacyKeyColumn) || 1));
  return { keyCol, headerRow: 1, dataEnd: 2 };
}

/**
 * 첫 시트 A열(또는 첫 데이터 열) 기준으로 키 범위 A1~A{마지막} 을 제안합니다.
 * @param {string} filePath
 * @returns {{ keyCol: number, headerRow: number, dataEnd: number, from: string, to: string, sheetName: string }}
 */
export function detectKeyRangeFromFile(filePath) {
  const wb = readBook(filePath);
  const sheetName = Array.isArray(wb.SheetNames) ? wb.SheetNames[0] : '';
  if (!sheetName) {
    return { keyCol: 1, headerRow: 1, dataEnd: 2, from: 'A1', to: 'A2', sheetName: '' };
  }
  const rows = sheetToRows(wb, sheetName);
  let lastRow = 0;
  for (let r = 0; r < rows.length; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const hasValue = row.some((cell) => String(cell ?? '').trim() !== '');
    if (hasValue) lastRow = r + 1;
  }
  const headerRow = 1;
  const dataEnd = Math.max(headerRow + 1, lastRow || 2);
  const keyCol = 1;
  return {
    keyCol,
    headerRow,
    dataEnd,
    from: formatCellRef(headerRow, keyCol),
    to: formatCellRef(dataEnd, keyCol),
    sheetName,
  };
}

/**
 * 시트의 사용 행 수 (!ref 기준). 비어 있으면 0.
 * @param {import('xlsx').WorkSheet | undefined} sheet
 */
function sheetUsedRowCount(sheet) {
  if (!sheet) return 0;
  const ref = sheet['!ref'];
  if (!ref || typeof ref !== 'string') return 0;
  try {
    const range = XLSX.utils.decode_range(ref);
    return Math.max(0, range.e.r - range.s.r + 1);
  } catch {
    return 0;
  }
}

/**
 * 시트의 사용 열 수 (!ref 기준). 비어 있으면 0.
 * @param {import('xlsx').WorkSheet | undefined} sheet
 */
function sheetUsedColumnCount(sheet) {
  if (!sheet) return 0;
  const ref = sheet['!ref'];
  if (!ref || typeof ref !== 'string') return 0;
  try {
    const range = XLSX.utils.decode_range(ref);
    return Math.max(0, range.e.c - range.s.c + 1);
  } catch {
    return 0;
  }
}

/**
 * 파일 목록용: 시트 이름·행·열 수 요약.
 * @param {string} filePath
 * @returns {{
 *   path: string,
 *   sheetCount: number,
 *   totalRows: number,
 *   firstSheetRows: number,
 *   firstSheetColumns: number,
 *   sheets: { name: string, rowCount: number, columnCount: number }[],
 * }}
 */
export function inspectExcelFileSheets(filePath) {
  const resolved = path.resolve(String(filePath ?? '').trim());
  if (!resolved || !isExcelFile(resolved) || !fs.existsSync(resolved)) {
    throw new Error('Excel 파일을 확인해 주세요.');
  }
  const wb = readBook(resolved);
  const names = Array.isArray(wb.SheetNames) ? wb.SheetNames : [];
  /** @type {{ name: string, rowCount: number, columnCount: number }[]} */
  const sheets = names.map((name) => {
    const sheet = wb.Sheets?.[name];
    return {
      name: String(name || 'Sheet'),
      rowCount: sheetUsedRowCount(sheet),
      columnCount: sheetUsedColumnCount(sheet),
    };
  });
  const totalRows = sheets.reduce((sum, item) => sum + item.rowCount, 0);
  return {
    path: resolved,
    sheetCount: sheets.length,
    totalRows,
    firstSheetRows: sheets[0]?.rowCount ?? 0,
    firstSheetColumns: sheets[0]?.columnCount ?? 0,
    sheets,
  };
}

/**
 * 첨부 파일·시트별 행/열 수 요약을 .xlsx 로 저장.
 * @param {string[]} paths
 * @param {string} outputPath
 * @returns {Promise<{ outputPath: string, fileCount: number, rowCount: number }>}
 */
export async function exportFileSheetSummary(paths, outputPath) {
  const list = Array.isArray(paths) ? paths.map((item) => path.resolve(String(item ?? '').trim())).filter(Boolean) : [];
  if (list.length < 1) throw new Error('내보낼 Excel 파일을 먼저 추가해 주세요.');
  const dest = path.resolve(String(outputPath ?? '').trim());
  if (!dest) throw new Error('저장 경로를 확인해 주세요.');

  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('파일·시트 요약');
  sheet.columns = [
    { header: '순번', key: 'fileIndex', width: 8 },
    { header: '파일 이름', key: 'fileName', width: 32 },
    { header: '파일 경로', key: 'filePath', width: 56 },
    { header: '시트 수', key: 'sheetCount', width: 10 },
    { header: '시트 번호', key: 'sheetIndex', width: 10 },
    { header: '시트 이름', key: 'sheetName', width: 24 },
    { header: '행 수', key: 'rowCount', width: 10 },
    { header: '열 수', key: 'columnCount', width: 10 },
    { header: '비고', key: 'note', width: 28 },
  ];
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.alignment = { vertical: 'middle' };

  let dataRows = 0;
  for (let i = 0; i < list.length; i += 1) {
    const filePath = list[i];
    const base = path.basename(filePath);
    try {
      const info = inspectExcelFileSheets(filePath);
      const sheets = Array.isArray(info.sheets) ? info.sheets : [];
      if (sheets.length === 0) {
        sheet.addRow({
          fileIndex: i + 1,
          fileName: base,
          filePath,
          sheetCount: 0,
          sheetIndex: '',
          sheetName: '',
          rowCount: '',
          columnCount: '',
          note: '시트 없음',
        });
        dataRows += 1;
        continue;
      }
      for (let s = 0; s < sheets.length; s += 1) {
        const item = sheets[s];
        sheet.addRow({
          fileIndex: i + 1,
          fileName: base,
          filePath,
          sheetCount: info.sheetCount,
          sheetIndex: s + 1,
          sheetName: item.name,
          rowCount: item.rowCount,
          columnCount: item.columnCount,
          note: '',
        });
        dataRows += 1;
      }
    } catch (err) {
      sheet.addRow({
        fileIndex: i + 1,
        fileName: base,
        filePath,
        sheetCount: '',
        sheetIndex: '',
        sheetName: '',
        rowCount: '',
        columnCount: '',
        note: err instanceof Error ? err.message : '읽기 실패',
      });
      dataRows += 1;
    }
  }

  await wb.xlsx.writeFile(dest);
  return { outputPath: dest, fileCount: list.length, rowCount: dataRows };
}

/**
 * 키 열 기준 가로 결합 (첫 파일 기준 왼쪽 조인 + 나머지 키는 아래 추가).
 * 시작 칸=헤더 행, 그 다음~끝 행=데이터. 같은 열이 키.
 * @param {string[]} paths
 * @param {{ keyCol: number, headerRow: number, dataEnd: number, onProgress?: Function }} cfg
 * @param {import('exceljs').Workbook} outWb
 * @param {Set<string>} usedNames
 */
async function mergeJoin(paths, cfg, outWb, usedNames) {
  const keyCol = Math.max(1, Number(cfg.keyCol) || 1);
  const headerRow = Math.max(1, Number(cfg.headerRow) || 1);
  const dataEnd = Math.max(headerRow + 1, Number(cfg.dataEnd) || headerRow + 1);
  const keyIndex = keyCol - 1;
  const total = paths.length;

  /** @type {string[]} */
  const headers = [];
  /** @type {Array<import('exceljs').Cell | null>} */
  const headerStyles = [];
  /** @type {Map<string, unknown[]>} */
  const rowMap = new Map();
  /** @type {Map<string, Array<import('exceljs').Cell | null>>} */
  const styleMap = new Map();
  /** @type {string[]} */
  const keyOrder = [];
  let width = 0;

  for (let i = 0; i < paths.length; i += 1) {
    const filePath = paths[i];
    const base = path.basename(filePath);
    const stem = path.parse(filePath).name || base;
    cfg.onProgress?.({ index: i + 1, total, name: base });
    const source = await loadMergeSource(filePath, cfg.cache);
    const names = source.sheetNames;
    if (!names.length) continue;
    const data = readStyledSheet(source, names[0]);
    const rows = data.rows;
    if (!rows.length) continue;

    const headerSource = Array.isArray(rows[headerRow - 1]) ? rows[headerRow - 1] : [];
    const headerStyleSource = data.styleRows?.[headerRow - 1] || [];
    const header = headerSource.map((cell) => String(cell ?? ''));
    const bodyStart = headerRow; // 0-based index of first data row
    const bodyEndExclusive = Math.min(rows.length, dataEnd); // dataEnd is 1-based inclusive
    /** @type {unknown[][]} */
    const body = [];
    /** @type {Array<Array<import('exceljs').Cell | null>>} */
    const bodyStyles = [];
    for (let r = bodyStart; r < bodyEndExclusive; r += 1) {
      body.push(Array.isArray(rows[r]) ? rows[r] : []);
      bodyStyles.push(data.styleRows?.[r] || []);
    }
    const colCount = Math.max(
      header.length,
      keyCol,
      ...body.map((row) => (Array.isArray(row) ? row.length : 0)),
      1,
    );

    if (i === 0) {
      for (let c = 0; c < colCount; c += 1) {
        headers.push(header[c] || `열${c + 1}`);
        headerStyles.push(headerStyleSource[c] ?? null);
      }
      width = colCount;
      for (let r = 0; r < body.length; r += 1) {
        const list = Array.isArray(body[r]) ? body[r] : [];
        const styles = bodyStyles[r] || [];
        const key = String(list[keyIndex] ?? '').trim();
        if (!key) continue;
        if (!rowMap.has(key)) {
          keyOrder.push(key);
          const cells = Array.from({ length: colCount }, (_, c) => list[c] ?? '');
          const styleCells = Array.from({ length: colCount }, (_, c) => styles[c] ?? null);
          rowMap.set(key, cells);
          styleMap.set(key, styleCells);
        }
      }
      continue;
    }

    const startCol = width;
    for (let c = 0; c < colCount; c += 1) {
      if (c === keyIndex) continue; // 키 열은 중복 생략
      const label = header[c] || `열${c + 1}`;
      headers.push(`${stem}_${label}`);
      headerStyles.push(headerStyleSource[c] ?? null);
      width += 1;
    }

    /** @type {Map<string, { list: unknown[], styles: Array<import('exceljs').Cell | null> }>} */
    const other = new Map();
    for (let r = 0; r < body.length; r += 1) {
      const list = Array.isArray(body[r]) ? body[r] : [];
      const key = String(list[keyIndex] ?? '').trim();
      if (!key) continue;
      other.set(key, { list, styles: bodyStyles[r] || [] });
    }

    for (const key of keyOrder) {
      const baseRow = rowMap.get(key);
      const baseStyles = styleMap.get(key);
      if (!baseRow || !baseStyles) continue;
      while (baseRow.length < startCol) baseRow.push('');
      while (baseStyles.length < startCol) baseStyles.push(null);
      const match = other.get(key);
      for (let c = 0; c < colCount; c += 1) {
        if (c === keyIndex) continue;
        baseRow.push(match ? match.list[c] ?? '' : '');
        baseStyles.push(match ? match.styles[c] ?? null : null);
      }
      other.delete(key);
    }

    // 첫 파일에 없던 키는 아래에 추가
    for (const [key, packed] of other.entries()) {
      keyOrder.push(key);
      /** @type {unknown[]} */
      const cells = Array.from({ length: startCol }, () => '');
      /** @type {Array<import('exceljs').Cell | null>} */
      const styles = Array.from({ length: startCol }, () => null);
      cells[keyIndex] = key;
      styles[keyIndex] = packed.styles[keyIndex] ?? null;
      for (let c = 0; c < colCount; c += 1) {
        if (c === keyIndex) continue;
        cells.push(packed.list[c] ?? '');
        styles.push(packed.styles[c] ?? null);
      }
      rowMap.set(key, cells);
      styleMap.set(key, styles);
    }
  }

  const target = outWb.addWorksheet(uniqueSheetName('조인', usedNames));
  writeRows(target, [headers], 1, { styleRows: [headerStyles] });
  let rowNum = 2;
  for (const key of keyOrder) {
    const cells = rowMap.get(key);
    const styles = styleMap.get(key) || [];
    if (!cells) continue;
    while (cells.length < headers.length) cells.push('');
    while (styles.length < headers.length) styles.push(null);
    writeRows(target, [cells.slice(0, headers.length)], rowNum, {
      styleRows: [styles.slice(0, headers.length)],
    });
    rowNum += 1;
  }
}

/**
 * @param {{
 *   paths: string[],
 *   outputPath: string,
 *   mode?: string,
 *   sheetScope?: string,
 *   sheetNameMode?: string,
 *   keepFirstHeader?: boolean,
 *   addSourceColumn?: boolean,
 *   columnAlign?: string,
 *   headerStart?: number,
 *   headerEnd?: number,
 *   headerRowCount?: number,
 *   sheetFilterText?: string,
 *   namedAction?: string,
 *   keyFrom?: string,
 *   keyTo?: string,
 *   keyColumn?: number,
 *   onProgress?: (info: { index: number, total: number, name: string }) => void,
 * }} options
 */
export async function runExcelMerge(options) {
  const paths = (Array.isArray(options.paths) ? options.paths : [])
    .map((item) => path.resolve(String(item ?? '').trim()))
    .filter(Boolean);
  if (paths.length < 1) {
    throw new Error('병합할 Excel 파일을 추가해 주세요.');
  }
  for (const item of paths) {
    if (!isExcelFile(item)) {
      throw new Error(`Excel 파일이 아닙니다: ${path.basename(item)}`);
    }
    if (!fs.existsSync(item) || !fs.statSync(item).isFile()) {
      throw new Error(`파일을 찾을 수 없습니다: ${path.basename(item)}`);
    }
  }

  const outputPath = path.resolve(String(options.outputPath || '').trim());
  if (!outputPath) throw new Error('저장 경로가 없습니다.');
  if (path.extname(outputPath).toLowerCase() !== '.xlsx') {
    throw new Error('결과 파일은 .xlsx 로만 저장할 수 있습니다.');
  }

  const mode = ALL_MODES.has(String(options.mode)) ? String(options.mode) : MODE_SHEETS;
  const sheetScope = options.sheetScope === SHEET_SCOPE_FIRST ? SHEET_SCOPE_FIRST : SHEET_SCOPE_ALL;
  const sheetNameMode =
    options.sheetNameMode === NAME_SHEET || options.sheetNameMode === NAME_FILE_SHEET
      ? options.sheetNameMode
      : NAME_FILE;
  const keepFirstHeader = options.keepFirstHeader !== false;
  const addSourceColumn = options.addSourceColumn === true;
  const columnAlign =
    options.columnAlign === COLUMN_ALIGN_POSITION ? COLUMN_ALIGN_POSITION : COLUMN_ALIGN_HEADER;
  const headerRange = normalizeHeaderRange(
    options.headerStart ?? 1,
    options.headerEnd ?? options.headerStart ?? options.headerRowCount,
  );
  const sheetFilter = parseSheetFilters(options.sheetFilterText);
  const namedAction =
    options.namedAction === NAMED_AS_APPEND ? NAMED_AS_APPEND : NAMED_AS_SHEETS;
  const keyRange = normalizeKeyColumnRange(options.keyFrom, options.keyTo, options.keyColumn);

  const outWb = new ExcelJS.Workbook();
  outWb.creator = 'All In One Tools';
  const usedNames = new Set();
  const onProgress = options.onProgress;
  const cache = createLegacyConvertCache();

  try {
    if (mode === MODE_SHEETS) {
      await mergeAsSheets(
        paths,
        { sheetScope, sheetNameMode, onProgress, cache },
        outWb,
        usedNames,
      );
    } else if (mode === MODE_APPEND) {
      await mergeAppend(
        paths,
        {
          sheetScope,
          keepFirstHeader,
          addSourceColumn,
          columnAlign,
          headerRange,
          onProgress,
          cache,
        },
        outWb,
        usedNames,
      );
    } else if (mode === MODE_SAME_NAME) {
      await mergeSameName(
        paths,
        { keepFirstHeader, addSourceColumn, columnAlign, headerRange, onProgress, cache },
        outWb,
        usedNames,
      );
    } else if (mode === MODE_NAMED) {
      if (!sheetFilter.length) {
        throw new Error('지정할 시트 이름(또는 번호)을 입력해 주세요.');
      }
      if (namedAction === NAMED_AS_APPEND) {
        await mergeAppend(
          paths,
          {
            sheetScope: SHEET_SCOPE_ALL,
            keepFirstHeader,
            addSourceColumn,
            columnAlign,
            headerRange,
            sheetFilter,
            onProgress,
            cache,
          },
          outWb,
          usedNames,
        );
      } else {
        await mergeAsSheets(
          paths,
          {
            sheetScope: SHEET_SCOPE_ALL,
            sheetNameMode: NAME_FILE_SHEET,
            sheetFilter,
            onProgress,
            cache,
          },
          outWb,
          usedNames,
        );
      }
    } else if (mode === MODE_JOIN) {
      await mergeJoin(
        paths,
        {
          keyCol: keyRange.keyCol,
          headerRow: keyRange.headerRow,
          dataEnd: keyRange.dataEnd,
          onProgress,
          cache,
        },
        outWb,
        usedNames,
      );
    } else if (mode === MODE_FOLDER) {
      const folderRoot = commonParentDir(paths);
      await mergeAsSheets(
        paths,
        {
          sheetScope,
          sheetNameMode: sheetNameMode === NAME_SHEET ? NAME_FILE_SHEET : sheetNameMode,
          folderRoot,
          onProgress,
          cache,
        },
        outWb,
        usedNames,
      );
    }

    if (outWb.worksheets.length === 0) {
      throw new Error('병합할 시트가 없습니다. 시트 이름·필터를 확인해 주세요.');
    }

    for (const sheet of outWb.worksheets) {
      applyGridBordersIfBare(sheet);
    }
  } finally {
    cache.cleanup();
  }

  const outDir = path.dirname(outputPath);
  if (outDir && !fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  if (fs.existsSync(outputPath)) {
    fs.unlinkSync(outputPath);
  }
  await outWb.xlsx.writeFile(outputPath);
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size <= 0) {
    throw new Error('결과 파일이 만들어지지 않았습니다.');
  }
  return { outputPath, sheetCount: outWb.worksheets.length };
}
