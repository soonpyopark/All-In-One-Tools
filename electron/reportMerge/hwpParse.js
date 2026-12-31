/**
 * HWP 5.x BodyText 레코드 파서 (ole/cfb + zlib).
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as CFB from 'cfb';

export const TAG_PARA_TEXT = 67;
export const TAG_LIST_HEADER = 72;
export const TAG_TABLE = 77;

/**
 * @param {Buffer} streamBytes
 * @returns {{ tag: number, level: number, payload: Buffer }[]}
 */
export function readRecords(streamBytes) {
  /** @type {{ tag: number, level: number, payload: Buffer }[]} */
  const records = [];
  let pos = 0;
  const total = streamBytes.length;
  while (pos + 4 <= total) {
    const header = streamBytes.readUInt32LE(pos);
    const tag = header & 0x3ff;
    const level = (header >> 10) & 0x3ff;
    let size = (header >> 20) & 0xfff;
    pos += 4;
    if (size === 0xfff) {
      if (pos + 4 > total) break;
      size = streamBytes.readUInt32LE(pos);
      pos += 4;
    }
    if (pos + size > total) break;
    records.push({ tag, level, payload: streamBytes.subarray(pos, pos + size) });
    pos += size;
  }
  return records;
}

/**
 * @param {Buffer} payload
 */
export function decodeParaText(payload) {
  const longControls = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
  const count = Math.floor(payload.length / 2);
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < count) {
    const code = payload.readUInt16LE(i * 2);
    if (longControls.has(code)) {
      i += 8;
    } else if (code < 32) {
      i += 1;
    } else {
      out.push(String.fromCharCode(code));
      i += 1;
    }
  }
  return out.join('').trim();
}

/**
 * @param {string} hwpPath
 * @returns {{ tag: number, level: number, payload: Buffer }[]}
 */
export function loadBodyRecords(hwpPath) {
  const file = CFB.read(fs.readFileSync(hwpPath), { type: 'buffer' });
  const headerEntry = CFB.find(file, 'FileHeader');
  if (!headerEntry?.content) throw new Error('HWP FileHeader를 읽을 수 없습니다.');
  const headerBuf = Buffer.from(headerEntry.content);
  const compressed = (headerBuf[36] & 1) === 1;

  const sectionPaths = (file.FullPaths || [])
    .filter((p) => /BodyText\/Section\d+/i.test(String(p).replace(/\\/g, '/')))
    .sort((a, b) => {
      const na = Number(String(a).match(/Section(\d+)/i)?.[1] ?? 0);
      const nb = Number(String(b).match(/Section(\d+)/i)?.[1] ?? 0);
      return na - nb;
    });

  if (!sectionPaths.length) throw new Error('HWP BodyText 섹션이 없습니다.');

  /** @type {{ tag: number, level: number, payload: Buffer }[]} */
  const records = [];
  for (const fullPath of sectionPaths) {
    const shortName = String(fullPath).replace(/^.*BodyText\//i, 'BodyText/').replace(/\\/g, '/');
    const entry = CFB.find(file, shortName) || CFB.find(file, fullPath);
    if (!entry?.content) continue;
    let data = Buffer.from(entry.content);
    if (compressed) {
      try {
        data = zlib.inflateRawSync(data);
      } catch {
        data = zlib.inflateSync(data);
      }
    }
    records.push(...readRecords(data));
  }
  return records;
}

/**
 * @param {{ tag: number, level: number, payload: Buffer }[]} records
 */
export function extractSchoolAndName(records) {
  let school = '';
  let name = '';
  for (const { tag, payload } of records) {
    if (tag !== TAG_PARA_TEXT) continue;
    const text = decodeParaText(payload);
    const m1 = text.match(/소속학교\s*[:：]\s*(\S+)/);
    const m2 = text.match(/성\s*명\s*[:：]\s*(\S+)/);
    if (m1) school = m1[1];
    if (m2) name = m2[1];
    if (school && name) break;
  }
  return { school, name };
}

/**
 * 셀 = { col, row, colspan, rowspan, text }
 * @param {{ tag: number, level: number, payload: Buffer }[]} records
 */
export function extractTables(records) {
  /** @type {{ col: number, row: number, colspan: number, rowspan: number, text: string }[][]} */
  const tables = [];
  /** @type {{ col: number, row: number, colspan: number, rowspan: number, text: string }[] | null} */
  let cells = null;
  /** @type {{ col: number, row: number, colspan: number, rowspan: number, texts: string[] } | null} */
  let cell = null;
  let cellLevel = 0;

  const closeCell = () => {
    if (!cell || !cells) return;
    cells.push({
      col: cell.col,
      row: cell.row,
      colspan: cell.colspan,
      rowspan: cell.rowspan,
      text: cell.texts.filter(Boolean).join(' ').trim(),
    });
    cell = null;
  };

  for (const { tag, level, payload } of records) {
    if (tag === TAG_TABLE) {
      closeCell();
      if (cells?.length) tables.push(cells);
      cells = [];
    } else if (tag === TAG_LIST_HEADER && cells && payload.length >= 16) {
      closeCell();
      const col = payload.readUInt16LE(8);
      const row = payload.readUInt16LE(10);
      const colspan = payload.readUInt16LE(12);
      const rowspan = payload.readUInt16LE(14);
      cell = { col, row, colspan, rowspan, texts: [] };
      cellLevel = level;
    } else if (tag === TAG_PARA_TEXT && cell) {
      if (level > cellLevel) {
        cell.texts.push(decodeParaText(payload));
      } else {
        closeCell();
        if (cells?.length) tables.push(cells);
        cells = null;
      }
    }
  }
  closeCell();
  if (cells?.length) tables.push(cells);
  return tables;
}
