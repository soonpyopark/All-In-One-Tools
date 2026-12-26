/**
 * 엑셀 병합이 원본 글꼴·배경·테두리·병합을 유지하는지 확인합니다.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { runExcelMerge } from '../electron/excelMerge/mergeService.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alltools-excel-merge-'));

/**
 * @param {string} filePath
 * @param {{ title: string, fill: string, fontColor: string }} opts
 */
async function writeStyledBook(filePath, opts) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('매출');
  sheet.getColumn(1).width = 18;
  sheet.getColumn(2).width = 12;
  sheet.mergeCells('A1:B1');
  const title = sheet.getCell('A1');
  title.value = opts.title;
  title.font = { name: '맑은 고딕', size: 14, bold: true, color: { argb: opts.fontColor } };
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
  title.alignment = { horizontal: 'center' };
  title.border = {
    top: { style: 'medium', color: { argb: 'FF000000' } },
    left: { style: 'medium', color: { argb: 'FF000000' } },
    bottom: { style: 'medium', color: { argb: 'FF000000' } },
    right: { style: 'medium', color: { argb: 'FF000000' } },
  };

  sheet.getCell('A2').value = '이름';
  sheet.getCell('B2').value = '금액';
  sheet.getCell('A2').font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('B2').font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
  sheet.getCell('B2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
  sheet.getCell('A2').border = {
    top: { style: 'thin', color: { argb: 'FF1F4E79' } },
    left: { style: 'thin', color: { argb: 'FF1F4E79' } },
    bottom: { style: 'thin', color: { argb: 'FF1F4E79' } },
    right: { style: 'thin', color: { argb: 'FF1F4E79' } },
  };
  sheet.getCell('B2').border = sheet.getCell('A2').border;

  sheet.getCell('A3').value = '홍길동';
  sheet.getCell('B3').value = 1200;
  sheet.getCell('B3').numFmt = '#,##0';
  sheet.getCell('A3').font = { color: { argb: 'FFC00000' } };
  sheet.getCell('A3').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
  sheet.getCell('A3').border = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };
  sheet.getCell('B3').border = sheet.getCell('A3').border;
  await wb.xlsx.writeFile(filePath);
}

const fileA = path.join(tmp, 'a.xlsx');
const fileB = path.join(tmp, 'b.xlsx');
await writeStyledBook(fileA, { title: 'A지점', fill: 'FFD9EAD3', fontColor: 'FF006600' });
await writeStyledBook(fileB, { title: 'B지점', fill: 'FFD0E2F3', fontColor: 'FF003366' });

const sheetsOut = path.join(tmp, 'sheets.xlsx');
await runExcelMerge({
  paths: [fileA, fileB],
  outputPath: sheetsOut,
  mode: 'sheets',
  sheetScope: 'all',
  sheetNameMode: 'file',
});

const sheetsWb = new ExcelJS.Workbook();
await sheetsWb.xlsx.readFile(sheetsOut);
assert.equal(sheetsWb.worksheets.length, 2);
const copied = sheetsWb.worksheets[0];
assert.equal(copied.getCell('A1').value, 'A지점');
assert.equal(copied.getCell('A1').font?.bold, true);
assert.equal(copied.getCell('A1').font?.color?.argb, 'FF006600');
assert.equal(copied.getCell('A1').fill?.fgColor?.argb, 'FFD9EAD3');
assert.equal(copied.getCell('A1').border?.top?.style, 'medium');
assert.equal(copied.getCell('A3').font?.color?.argb, 'FFC00000');
assert.equal(copied.getCell('A3').fill?.fgColor?.argb, 'FFFFF2CC');
assert.equal(copied.getCell('B3').numFmt, '#,##0');
assert.ok(copied.model.merges?.includes('A1:B1'));
assert.equal(copied.getColumn(1).width, 18);
assert.equal(sheetsWb.worksheets[1].getCell('A1').fill?.fgColor?.argb, 'FFD0E2F3');
assert.equal(sheetsWb.worksheets[1].getCell('A1').font?.color?.argb, 'FF003366');

const appendOut = path.join(tmp, 'append.xlsx');
await runExcelMerge({
  paths: [fileA, fileB],
  outputPath: appendOut,
  mode: 'append',
  sheetScope: 'first',
  keepFirstHeader: true,
  columnAlign: 'position',
  headerStart: 2,
  headerEnd: 2,
});

const appendWb = new ExcelJS.Workbook();
await appendWb.xlsx.readFile(appendOut);
const appended = appendWb.worksheets[0];
assert.equal(appended.getCell('A1').value, '이름');
assert.equal(appended.getCell('A1').font?.color?.argb, 'FFFFFFFF');
assert.equal(appended.getCell('A1').fill?.fgColor?.argb, 'FF1F4E79');
assert.equal(appended.getCell('A2').value, '홍길동');
assert.equal(appended.getCell('A2').font?.color?.argb, 'FFC00000');
assert.equal(appended.getCell('A2').fill?.fgColor?.argb, 'FFFFF2CC');
assert.equal(appended.getCell('A3').value, '홍길동');
assert.equal(appended.getCell('A3').font?.color?.argb, 'FFC00000');
assert.equal(appended.getCell('B2').numFmt, '#,##0');
assert.notEqual(appended.getCell('A2').border?.top?.color?.argb, 'FF595959');

const headerAlignOut = path.join(tmp, 'append-header.xlsx');
await runExcelMerge({
  paths: [fileA, fileB],
  outputPath: headerAlignOut,
  mode: 'append',
  sheetScope: 'first',
  keepFirstHeader: true,
  columnAlign: 'header',
  headerStart: 2,
  headerEnd: 2,
});
const headerAlignWb = new ExcelJS.Workbook();
await headerAlignWb.xlsx.readFile(headerAlignOut);
assert.equal(headerAlignWb.worksheets[0].getCell('A2').fill?.fgColor?.argb, 'FFFFF2CC');
assert.equal(headerAlignWb.worksheets[0].getCell('A1').fill?.fgColor?.argb, 'FF1F4E79');

const joinOut = path.join(tmp, 'join.xlsx');
await runExcelMerge({
  paths: [fileA, fileB],
  outputPath: joinOut,
  mode: 'join',
  keyFrom: 'A2',
  keyTo: 'A3',
});

const joinWb = new ExcelJS.Workbook();
await joinWb.xlsx.readFile(joinOut);
const joined = joinWb.worksheets[0];
assert.equal(joined.getCell('A1').value, '이름');
assert.equal(joined.getCell('A1').fill?.fgColor?.argb, 'FF1F4E79');
assert.equal(joined.getCell('A2').font?.color?.argb, 'FFC00000');
assert.equal(joined.getCell('B2').numFmt, '#,##0');

const plainPath = path.join(tmp, 'plain.xlsx');
const plainWb = new ExcelJS.Workbook();
const plainSheet = plainWb.addWorksheet('Sheet1');
plainSheet.getCell('A1').value = '이름';
plainSheet.getCell('A2').value = '값';
await plainWb.xlsx.writeFile(plainPath);
const plainOut = path.join(tmp, 'plain-merged.xlsx');
await runExcelMerge({
  paths: [plainPath],
  outputPath: plainOut,
  mode: 'sheets',
  sheetScope: 'first',
});
const plainMerged = new ExcelJS.Workbook();
await plainMerged.xlsx.readFile(plainOut);
assert.equal(plainMerged.worksheets[0].getCell('A1').border?.top?.color?.argb, 'FF595959');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('excel-merge-style.test.mjs: ok');
