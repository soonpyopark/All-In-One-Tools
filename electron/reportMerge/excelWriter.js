/**
 * 지원건수 통합 엑셀 작성 (소계·합계 수식 + 한글 계 대조).
 */
import ExcelJS from 'exceljs';
import { DATA_COLUMNS, QA_COLUMNS, SUPPORT_COLUMNS } from './statsSchema.js';

const STATUS_LABEL = {
  ok: '일치',
  partial: '부분추출',
  mismatch: '불일치',
  no_table: '표없음',
  error: '오류',
};

/**
 * @param {{
 *   rows: Array<{
 *     fileName: string,
 *     school: string,
 *     name: string,
 *     values: Record<string, number>,
 *     docTotal: number | null,
 *     mappedSum: number,
 *     status: string,
 *     note: string,
 *   }>,
 *   outputPath: string,
 * }} opts
 */
export async function writeStatsWorkbook({ rows, outputPath }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'All Tools for Work';
  const ws = wb.addWorksheet('지원건수', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const headers = [
    '파일명',
    '소속학교',
    '성명',
    ...QA_COLUMNS,
    '소계',
    ...SUPPORT_COLUMNS,
    '소계',
    '합계',
    '계',
    '대조결과',
    '비고',
  ];
  ws.addRow(headers);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true };
  headerRow.alignment = { vertical: 'middle', wrapText: true };

  const qaStart = 4; // D
  const qaEnd = 3 + QA_COLUMNS.length; // I
  const sub1Col = qaEnd + 1; // J
  const supportStart = sub1Col + 1; // K
  const supportEnd = supportStart + SUPPORT_COLUMNS.length - 1; // N
  const sub2Col = supportEnd + 1; // O
  const sumCol = sub2Col + 1; // P
  const docCol = sumCol + 1; // Q
  const cmpCol = docCol + 1; // R
  const noteCol = cmpCol + 1; // S

  const colLetter = (n) => ws.getColumn(n).letter;

  rows.forEach((row, idx) => {
    const r = idx + 2;
    const line = [
      row.fileName,
      row.school || '',
      row.name || '',
      ...QA_COLUMNS.map((k) => row.values[k] ?? 0),
      null,
      ...SUPPORT_COLUMNS.map((k) => row.values[k] ?? 0),
      null,
      null,
      row.docTotal ?? '',
      STATUS_LABEL[row.status] || row.status,
      row.note || '',
    ];
    ws.addRow(line);
    const excelRow = ws.getRow(r);
    excelRow.getCell(sub1Col).value = {
      formula: `SUM(${colLetter(qaStart)}${r}:${colLetter(qaEnd)}${r})`,
    };
    excelRow.getCell(sub2Col).value = {
      formula: `SUM(${colLetter(supportStart)}${r}:${colLetter(supportEnd)}${r})`,
    };
    excelRow.getCell(sumCol).value = {
      formula: `SUM(${colLetter(sub1Col)}${r},${colLetter(sub2Col)}${r})`,
    };

    // 대조: 계가 숫자일 때만 합계와 비교
    if (row.docTotal != null && Number.isFinite(row.docTotal)) {
      excelRow.getCell(cmpCol).value = {
        formula: `IF(${colLetter(sumCol)}${r}=${colLetter(docCol)}${r},"일치","불일치")`,
      };
    }

    if (row.status === 'mismatch' || row.status === 'error' || row.status === 'no_table') {
      excelRow.getCell(cmpCol).font = { color: { argb: 'FFB91C1C' }, bold: true };
    } else if (row.status === 'partial') {
      excelRow.getCell(cmpCol).font = { color: { argb: 'FFB45309' } };
    } else {
      excelRow.getCell(cmpCol).font = { color: { argb: 'FF047857' } };
    }
  });

  if (rows.length) {
    const first = 2;
    const last = rows.length + 1;
    const totalRow = ws.addRow([]);
    const tr = rows.length + 2;
    totalRow.getCell(3).value = '합계';
    totalRow.getCell(3).font = { bold: true };
    for (let c = qaStart; c <= sumCol; c += 1) {
      totalRow.getCell(c).value = {
        formula: `SUM(${colLetter(c)}${first}:${colLetter(c)}${last})`,
      };
    }
    totalRow.getCell(docCol).value = {
      formula: `SUM(${colLetter(docCol)}${first}:${colLetter(docCol)}${last})`,
    };
    totalRow.font = { bold: true };
    void tr;
  }

  ws.getColumn(1).width = 48;
  ws.getColumn(2).width = 22;
  ws.getColumn(3).width = 10;
  for (let c = 4; c <= noteCol; c += 1) {
    ws.getColumn(c).width = c >= noteCol ? 36 : c >= cmpCol ? 12 : 11;
  }

  await wb.xlsx.writeFile(outputPath);
  return {
    outputPath,
    rowCount: rows.length,
    columns: DATA_COLUMNS.length,
  };
}
