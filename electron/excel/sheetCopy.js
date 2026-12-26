/**
 * ExcelJS 시트·셀 서식 복사. 병합·비교에서 원본 스타일을 유지할 때 씁니다.
 */

/**
 * @param {unknown} value
 */
export function deepCloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return undefined;
  }
}

/**
 * 셀 서식을 참조 공유 없이 복사합니다. (ExcelJS 공유 스타일 부작용 방지)
 * @param {import('exceljs').Cell} source
 * @param {import('exceljs').Cell} target
 */
export function copyCellStyle(source, target) {
  if (!source || !target) return;
  if (source.numFmt) target.numFmt = source.numFmt;
  if (source.font) {
    const font = deepCloneJson(source.font);
    if (font) target.font = font;
  }
  if (source.alignment) {
    const alignment = deepCloneJson(source.alignment);
    if (alignment) target.alignment = alignment;
  }
  if (source.border) {
    const border = deepCloneJson(source.border);
    if (border) target.border = border;
  }
  const fill = source.fill;
  if (fill && fill.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
    const cloned = deepCloneJson(fill);
    if (cloned) target.fill = cloned;
  } else if (fill && fill.type === 'gradient') {
    const cloned = deepCloneJson(fill);
    if (cloned) target.fill = cloned;
  }
  if (source.protection) {
    const protection = deepCloneJson(source.protection);
    if (protection) target.protection = protection;
  }
}

/**
 * 이어 붙이기·조인용. 수식은 행 위치가 바뀌므로 계산 결과만 옮깁니다.
 * @param {import('exceljs').Cell | null | undefined} cell
 */
export function plainCellValue(cell) {
  if (!cell) return '';
  const value = cell.value;
  if (value == null) return '';
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value.richText)) {
    return value.richText.map((part) => part?.text ?? '').join('');
  }
  if (value.formula != null || value.sharedFormula != null) {
    return value.result ?? '';
  }
  if (value.text != null) return value.text;
  if (value.error != null) return value.error;
  if (value.hyperlink != null && value.text != null) return value.text;
  return value;
}

/**
 * @param {unknown} border
 */
function borderHasSide(border) {
  if (!border || typeof border !== 'object') return false;
  return Boolean(border.top?.style || border.left?.style || border.bottom?.style || border.right?.style);
}

/**
 * 시트에 원본 테두리가 하나라도 있으면 true.
 * @param {import('exceljs').Worksheet} sheet
 */
export function sheetHasAnyBorder(sheet) {
  let found = false;
  sheet.eachRow({ includeEmpty: true }, (row) => {
    if (found) return;
    row.eachCell({ includeEmpty: true }, (cell) => {
      if (found) return;
      if (borderHasSide(cell.border)) found = true;
    });
  });
  return found;
}

const GRID_BORDER_ARGB = 'FF595959';

/**
 * 사용 범위에 진한 회색 실선 테두리를 넣습니다.
 * @param {import('exceljs').Worksheet} sheet
 */
export function applyGridBorders(sheet) {
  let maxRow = 0;
  let maxCol = 0;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    maxRow = Math.max(maxRow, rowNumber);
    row.eachCell({ includeEmpty: false }, (_cell, colNumber) => {
      maxCol = Math.max(maxCol, colNumber);
    });
  });
  if (maxRow < 1 || maxCol < 1) return;

  for (let r = 1; r <= maxRow; r += 1) {
    const excelRow = sheet.getRow(r);
    for (let c = 1; c <= maxCol; c += 1) {
      const cell = excelRow.getCell(c);
      cell.border = {
        top: { style: 'thin', color: { argb: GRID_BORDER_ARGB } },
        left: { style: 'thin', color: { argb: GRID_BORDER_ARGB } },
        bottom: { style: 'thin', color: { argb: GRID_BORDER_ARGB } },
        right: { style: 'thin', color: { argb: GRID_BORDER_ARGB } },
      };
    }
  }
}

/**
 * 원본 테두리가 없을 때만 기본 격자를 넣습니다.
 * @param {import('exceljs').Worksheet} sheet
 */
export function applyGridBordersIfBare(sheet) {
  if (sheetHasAnyBorder(sheet)) return;
  applyGridBorders(sheet);
}

/**
 * 시트를 값·서식·병합·열 너비·틀 고정까지 복사합니다.
 * @param {import('exceljs').Worksheet} source
 * @param {import('exceljs').Workbook} targetWb
 * @param {string} title
 */
export function copyWorksheet(source, targetWb, title) {
  const target = targetWb.addWorksheet(String(title || 'Sheet').slice(0, 31));

  source.columns?.forEach((col, idx) => {
    if (!col) return;
    const out = target.getColumn(idx + 1);
    if (col.width != null) out.width = col.width;
    if (col.hidden != null) out.hidden = col.hidden;
  });

  source.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const outRow = target.getRow(rowNumber);
    if (row.height != null) outRow.height = row.height;
    if (row.hidden != null) outRow.hidden = row.hidden;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const outCell = outRow.getCell(colNumber);
      outCell.value = cell.value;
      copyCellStyle(cell, outCell);
    });
  });

  if (Array.isArray(source.model?.merges)) {
    for (const merge of source.model.merges) {
      try {
        target.mergeCells(merge);
      } catch {
        // 이미 합쳐진 범위 등은 건너뜁니다.
      }
    }
  }
  if (source.views?.length) target.views = deepCloneJson(source.views) ?? source.views;
  if (source.autoFilter) target.autoFilter = deepCloneJson(source.autoFilter) ?? source.autoFilter;
  return target;
}

/**
 * @param {string} letters
 */
function colFromLetters(letters) {
  let n = 0;
  const text = String(letters || '').toUpperCase();
  for (let i = 0; i < text.length; i += 1) {
    n = n * 26 + (text.charCodeAt(i) - 64);
  }
  return n;
}

/**
 * @param {string} ref
 * @returns {{ r: number, c: number } | null} 1-based
 */
function parseA1(ref) {
  const match = /^([A-Za-z]+)(\d+)$/.exec(String(ref || '').trim());
  if (!match) return null;
  return { c: colFromLetters(match[1]), r: Number(match[2]) };
}

/**
 * ExcelJS 병합 범위 목록. 각 항목은 1-based.
 * @param {import('exceljs').Worksheet} sheet
 * @returns {Array<{ sr: number, sc: number, er: number, ec: number }>}
 */
export function listSheetMerges(sheet) {
  const raw = sheet?.model?.merges;
  if (!Array.isArray(raw)) return [];
  /** @type {Array<{ sr: number, sc: number, er: number, ec: number }>} */
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const [from, to] = item.split(':');
      const start = parseA1(from);
      const end = parseA1(to || from);
      if (!start || !end) continue;
      out.push({
        sr: Math.min(start.r, end.r),
        sc: Math.min(start.c, end.c),
        er: Math.max(start.r, end.r),
        ec: Math.max(start.c, end.c),
      });
      continue;
    }
    if (item?.s && item?.e) {
      out.push({
        sr: (Number(item.s.r) || 0) + 1,
        sc: (Number(item.s.c) || 0) + 1,
        er: (Number(item.e.r) || 0) + 1,
        ec: (Number(item.e.c) || 0) + 1,
      });
    }
  }
  return out;
}
