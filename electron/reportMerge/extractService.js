/**
 * 보고서 HWP/HWPX 1건에서 활동현황(지원건수) 추출 (옛 서식 내성).
 */
import path from 'node:path';
import {
  DATA_COLUMNS,
  judgeStatus,
  mapHeaderToCanonical,
  parseCount,
} from './statsSchema.js';
import { extractSchoolAndName, extractTables, loadBodyRecords } from './hwpParse.js';
import { loadHwpxDocument } from './hwpxParse.js';

/**
 * @param {{ col: number, row: number, colspan: number, rowspan: number, text: string }[]} cells
 */
function scoreStatsTable(cells) {
  if (!cells?.length) return -1;
  const texts = cells.map((c) => c.text.replace(/\s+/g, ''));
  let score = 0;
  if (texts.some((t) => t === '구분' || t.includes('구분'))) score += 5;
  if (texts.some((t) => t === '건수' || t.includes('건수'))) score += 5;
  if (texts.some((t) => t.includes('질의') || t.includes('응답'))) score += 3;
  if (texts.some((t) => t.includes('전화'))) score += 2;
  if (texts.some((t) => t.includes('기능점검') || t.includes('기능'))) score += 2;
  if (texts.some((t) => t === '계' || t === '합계' || t.includes('합계'))) score += 2;
  if (texts.some((t) => t.includes('지원'))) score += 1;
  return score;
}

/**
 * @param {{ col: number, row: number, colspan: number, rowspan: number, text: string }[]} cells
 */
function buildHeaderGrid(cells) {
  const nCols = Math.max(...cells.map((c) => c.col + c.colspan), 1);
  const maxRow = Math.max(...cells.map((c) => c.row), 0);
  /** 헤더로 볼 행: 보통 0~1, 옛 서식은 0만 */
  const headerRows = maxRow >= 2 ? [0, 1] : [0];
  const top = Array(nCols).fill('');
  const sub = Array(nCols).fill('');

  for (const cell of cells) {
    if (cell.row === 0) {
      for (let c = cell.col; c < cell.col + cell.colspan && c < nCols; c += 1) top[c] = cell.text;
    } else if (cell.row === 1 && headerRows.includes(1)) {
      for (let c = cell.col; c < cell.col + cell.colspan && c < nCols; c += 1) sub[c] = cell.text;
    }
  }

  /** 건수 행: '건수' 텍스트가 있는 행, 없으면 헤더 다음 첫 데이터 행 */
  let countRow = cells.find((c) => c.col === 0 && /건수/.test(c.text))?.row;
  if (countRow == null) {
    countRow = headerRows.length;
  }

  /** @type {Record<number, string>} */
  const countsByCol = {};
  for (const cell of cells) {
    if (cell.row !== countRow) continue;
    if (cell.col === 0 && /구분|건수/.test(cell.text)) continue;
    const n = parseCount(cell.text);
    if (n != null) countsByCol[cell.col] = cell.text;
  }

  return { nCols, top, sub, countRow, countsByCol, headerRows };
}

/**
 * @param {{ col: number, row: number, colspan: number, rowspan: number, text: string }[]} cells
 */
export function parseStatsTable(cells) {
  const { nCols, top, sub, countsByCol } = buildHeaderGrid(cells);
  /** @type {Record<string, number>} */
  const values = {};
  /** @type {string[]} */
  const unmappedHeaders = [];
  let docTotal = /** @type {number | null} */ (null);

  for (let c = 1; c < nCols; c += 1) {
    const headerLabel = sub[c] ? `${top[c]}_${sub[c]}` : top[c] || `열${c}`;
    const canonical = mapHeaderToCanonical(top[c], sub[c]);
    const raw = countsByCol[c];
    if (raw == null && !canonical) continue;
    const num = parseCount(raw);
    if (canonical === '__TOTAL__') {
      if (num != null) docTotal = num;
      continue;
    }
    if (!canonical) {
      if (raw != null) unmappedHeaders.push(headerLabel || `col${c}`);
      continue;
    }
    if (num != null) values[canonical] = num;
  }

  // 계 칸이 헤더 매핑 실패했을 때: 맨 오른쪽 숫자 열을 계로 추정
  if (docTotal == null) {
    const numericCols = Object.keys(countsByCol)
      .map(Number)
      .sort((a, b) => a - b);
    if (numericCols.length) {
      const lastCol = numericCols[numericCols.length - 1];
      const lastHeader = mapHeaderToCanonical(top[lastCol], sub[lastCol]);
      if (lastHeader === '__TOTAL__' || !lastHeader) {
        const n = parseCount(countsByCol[lastCol]);
        if (n != null) {
          docTotal = n;
          // 잘못 values에 들어갔으면 제거
          if (lastHeader && lastHeader !== '__TOTAL__' && values[lastHeader] === n) {
            // keep
          } else if (!lastHeader) {
            // already not in values
          }
        }
      }
    }
  }

  const present = DATA_COLUMNS.filter((key) => key in values);
  for (const key of DATA_COLUMNS) {
    if (!(key in values)) values[key] = 0;
  }

  // 옛 서식은 열이 덜 있어도, 문서 계와 추출합이 맞으면 ok.
  // 열이 너무 적으면(3개 미만) partial 로 표시.
  const sparseMissing = present.length > 0 && present.length < 3 ? DATA_COLUMNS.filter((k) => !present.includes(k)) : [];
  const judged = judgeStatus(values, docTotal, unmappedHeaders, sparseMissing);

  return {
    values,
    docTotal,
    unmappedHeaders,
    missingColumns: sparseMissing,
    status: judged.status,
    mappedSum: judged.mappedSum,
    note: judged.note,
    presentColumns: present,
  };
}

/**
 * @param {{ col: number, row: number, colspan: number, rowspan: number, text: string }[][]} tables
 */
export function pickBestStatsTable(tables) {
  let best = null;
  let bestScore = 0;
  for (const table of tables) {
    const score = scoreStatsTable(table);
    if (score > bestScore) {
      bestScore = score;
      best = table;
    }
  }
  if (!best || bestScore < 5) return null;
  return best;
}

/**
 * @param {string} filePath
 */
export async function extractReportStats(filePath) {
  const base = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  try {
    /** @type {{ school: string, name: string, tables: any[] }} */
    let doc;
    if (ext === '.hwp') {
      const records = loadBodyRecords(filePath);
      const { school, name } = extractSchoolAndName(records);
      const tables = extractTables(records);
      doc = { school, name, tables };
    } else if (ext === '.hwpx') {
      const loaded = await loadHwpxDocument(filePath);
      doc = { school: loaded.school, name: loaded.name, tables: loaded.tables };
    } else {
      return {
        fileName: base,
        filePath,
        status: /** @type {const} */ ('error'),
        school: '',
        name: '',
        values: Object.fromEntries(DATA_COLUMNS.map((k) => [k, 0])),
        docTotal: null,
        mappedSum: 0,
        note: '지원 확장자는 .hwp / .hwpx 입니다.',
        unmappedHeaders: [],
        presentColumns: [],
      };
    }

    const table = pickBestStatsTable(doc.tables);
    if (!table) {
      return {
        fileName: base,
        filePath,
        status: /** @type {const} */ ('no_table'),
        school: doc.school,
        name: doc.name,
        values: Object.fromEntries(DATA_COLUMNS.map((k) => [k, 0])),
        docTotal: null,
        mappedSum: 0,
        note: '활동현황(지원건수) 표를 찾지 못했습니다. (옛 서식·다른 양식일 수 있음)',
        unmappedHeaders: [],
        presentColumns: [],
      };
    }

    const parsed = parseStatsTable(table);
    return {
      fileName: base,
      filePath,
      status: parsed.status,
      school: doc.school,
      name: doc.name,
      values: parsed.values,
      docTotal: parsed.docTotal,
      mappedSum: parsed.mappedSum,
      note: parsed.note,
      unmappedHeaders: parsed.unmappedHeaders,
      presentColumns: parsed.presentColumns,
    };
  } catch (err) {
    return {
      fileName: base,
      filePath,
      status: /** @type {const} */ ('error'),
      school: '',
      name: '',
      values: Object.fromEntries(DATA_COLUMNS.map((k) => [k, 0])),
      docTotal: null,
      mappedSum: 0,
      note: err instanceof Error ? err.message : String(err),
      unmappedHeaders: [],
      presentColumns: [],
    };
  }
}
