/**
 * HWPX (ZIP/XML) 에서 문단·표 셀 텍스트 추출.
 */
import fs from 'node:fs';
import JSZip from 'jszip';

/**
 * @param {string} xml
 */
function decodeEntities(xml) {
  return String(xml ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * @param {string} xml
 */
function stripTags(xml) {
  return decodeEntities(String(xml ?? '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * HWPX 표 셀의 주소·병합은 `<tc>` 속성이 아니라 자식 태그다.
 * `<hp:cellAddr colAddr="1" rowAddr="0"/>`
 * `<hp:cellSpan colSpan="6" rowSpan="1"/>`
 *
 * @param {string} tcXml
 * @param {string} [openAttrs]
 */
function readCellGeometry(tcXml, openAttrs = '') {
  const addrAttrs = tcXml.match(/<(?:hp:)?cellAddr\b([^>]*)\/?>/i)?.[1] ?? '';
  const spanAttrs = tcXml.match(/<(?:hp:)?cellSpan\b([^>]*)\/?>/i)?.[1] ?? '';
  const pool = `${addrAttrs} ${spanAttrs} ${openAttrs}`;

  const colFromAddr = pool.match(/colAddr\s*=\s*"(\d+)"/i);
  const rowFromAddr = pool.match(/rowAddr\s*=\s*"(\d+)"/i);
  const colSpan = Number(pool.match(/(?:colSpan|colspan)\s*=\s*"(\d+)"/i)?.[1] ?? 1);
  const rowSpan = Number(pool.match(/(?:rowSpan|rowspan)\s*=\s*"(\d+)"/i)?.[1] ?? 1);

  return {
    colAddr: colFromAddr ? Number(colFromAddr[1]) : null,
    rowAddr: rowFromAddr ? Number(rowFromAddr[1]) : null,
    colspan: Math.max(1, colSpan),
    rowspan: Math.max(1, rowSpan),
  };
}

/**
 * 문단 표시 텍스트. 수식 필드(Command/Formula)는 버리고 `<t>`·LastResult 만 쓴다.
 * @param {string} sectionXml
 * @returns {string[]}
 */
function extractParagraphTexts(sectionXml) {
  /** @type {string[]} */
  const texts = [];
  const paraRe = /<(?:hp:)?p\b[^>]*>([\s\S]*?)<\/(?:hp:)?p>/gi;
  let m;
  while ((m = paraRe.exec(sectionXml))) {
    const para = m[1];
    const tNodes = [...para.matchAll(/<(?:hp:)?t\b[^>]*>([\s\S]*?)<\/(?:hp:)?t>/gi)]
      .map((hit) => stripTags(hit[1]))
      .filter(Boolean);
    if (tNodes.length) {
      texts.push(tNodes.join(''));
      continue;
    }
    const lastResult = para.match(
      /<(?:hp:)?stringParam\b[^>]*name\s*=\s*"LastResult"[^>]*>([\s\S]*?)<\/(?:hp:)?stringParam>/i,
    );
    if (lastResult) {
      const value = stripTags(lastResult[1]);
      if (value) texts.push(value);
      continue;
    }
    // ctrl(수식 필드 등) 제거 후 남은 표시 텍스트
    const cleaned = para.replace(/<(?:hp:)?ctrl\b[\s\S]*?<\/(?:hp:)?ctrl>/gi, '');
    const t = stripTags(cleaned);
    if (t) texts.push(t);
  }
  return texts;
}

/**
 * @param {string} tcXml
 */
function cellText(tcXml) {
  return extractParagraphTexts(tcXml).join(' ').trim();
}

/**
 * @param {string} sectionXml
 * @returns {{ col: number, row: number, colspan: number, rowspan: number, text: string }[][]}
 */
function extractTablesFromSection(sectionXml) {
  /** @type {{ col: number, row: number, colspan: number, rowspan: number, text: string }[][]} */
  const tables = [];
  const tblRe = /<(?:hp:)?tbl\b[^>]*>([\s\S]*?)<\/(?:hp:)?tbl>/gi;
  let tblMatch;
  while ((tblMatch = tblRe.exec(sectionXml))) {
    const tblBody = tblMatch[1];
    /** @type {{ col: number, row: number, colspan: number, rowspan: number, text: string }[]} */
    const cells = [];
    let row = 0;
    const trRe = /<(?:hp:)?tr\b[^>]*>([\s\S]*?)<\/(?:hp:)?tr>/gi;
    let trMatch;
    while ((trMatch = trRe.exec(tblBody))) {
      let col = 0;
      const trBody = trMatch[1];
      const tcRe = /<(?:hp:)?tc\b([^>]*)>([\s\S]*?)<\/(?:hp:)?tc>/gi;
      let tcMatch;
      while ((tcMatch = tcRe.exec(trBody))) {
        const openAttrs = tcMatch[1] || '';
        const body = tcMatch[2] || '';
        const geo = readCellGeometry(body, openAttrs);
        const useCol = geo.colAddr != null ? geo.colAddr : col;
        const useRow = geo.rowAddr != null ? geo.rowAddr : row;
        cells.push({
          col: useCol,
          row: useRow,
          colspan: geo.colspan,
          rowspan: geo.rowspan,
          text: cellText(body),
        });
        col = useCol + geo.colspan;
      }
      row += 1;
    }
    if (cells.length) tables.push(cells);
  }
  return tables;
}

/**
 * @param {string} hwpxPath
 */
export async function loadHwpxDocument(hwpxPath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(hwpxPath));
  const sectionNames = Object.keys(zip.files)
    .filter((name) => /Contents\/section\d+\.xml$/i.test(name.replace(/\\/g, '/')))
    .sort((a, b) => {
      const na = Number(a.match(/section(\d+)/i)?.[1] ?? 0);
      const nb = Number(b.match(/section(\d+)/i)?.[1] ?? 0);
      return na - nb;
    });

  if (!sectionNames.length) throw new Error('HWPX section XML이 없습니다.');

  /** @type {string[]} */
  const paragraphs = [];
  /** @type {{ col: number, row: number, colspan: number, rowspan: number, text: string }[][]} */
  const tables = [];

  for (const name of sectionNames) {
    const xml = await zip.file(name).async('string');
    paragraphs.push(...extractParagraphTexts(xml));
    tables.push(...extractTablesFromSection(xml));
  }

  let school = '';
  let name = '';
  for (const text of paragraphs) {
    const m1 = text.match(/소속학교\s*[:：]\s*(\S+)/);
    const m2 = text.match(/성\s*명\s*[:：]\s*(\S+)/);
    if (m1) school = m1[1];
    if (m2) name = m2[1];
    if (school && name) break;
  }

  return { school, name, tables, paragraphs };
}
