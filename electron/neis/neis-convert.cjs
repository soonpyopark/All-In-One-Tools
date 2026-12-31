/**
 * NEIS 사용자/권한 엑셀 → 점검표 변환 코어
 * 브라우저(index.html)와 Node 검증 스크립트에서 공통 사용
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    var ExcelJSNode = null;
    try {
      ExcelJSNode = require("exceljs");
    } catch (e) {
      try {
        ExcelJSNode = require("./exceljs.min.js");
      } catch (e2) { /* optional */ }
    }
    module.exports = factory(require("./xlsx.full.min.cjs"), ExcelJSNode);
  } else {
    root.NeisConvert = factory(root.XLSX, root.ExcelJS);
  }
})(typeof self !== "undefined" ? self : this, function (XLSX, ExcelJS) {
  "use strict";

  function normText(v) {
    return String(v == null ? "" : v)
      .replace(/\r?\n/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cellStr(sheet, addr) {
    const c = sheet[addr];
    if (!c) return "";
    return normText(c.w != null ? c.w : c.v);
  }

  function sheetMatrix(sheet) {
    const ref = sheet["!ref"];
    if (!ref) return [];
    const range = XLSX.utils.decode_range(ref);
    const rows = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        row.push(cellStr(sheet, addr));
      }
      while (row.length && !row[row.length - 1]) row.pop();
      rows.push(row);
    }
    return rows;
  }

  function findMergeAt(merges, r, c) {
    for (let i = 0; i < merges.length; i++) {
      const m = merges[i];
      if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) return m;
    }
    return null;
  }

  function cellAt(sheet, r, c) {
    return cellStr(sheet, XLSX.utils.encode_cell({ r: r, c: c }));
  }

  /** 병합 셀이면 좌상단 값, 아니면 해당 칸 값 */
  function cellMaster(sheet, merges, r, c) {
    const m = findMergeAt(merges, r, c);
    if (m) return cellAt(sheet, m.s.r, m.s.c);
    return cellAt(sheet, r, c);
  }

  /** 해당 칸이 속한 병합의 세로 행 범위 (없으면 그 행만) */
  function verticalMergeSpan(merges, r, c) {
    const m = findMergeAt(merges, r, c);
    if (m && m.e.r > m.s.r) return { start: m.s.r, end: m.e.r };
    return { start: r, end: r };
  }

  function lastOrgToken(orgLine) {
    const parts = normText(orgLine).split(/\s+/).filter(Boolean);
    if (!parts.length) return "";
    for (let i = parts.length - 1; i >= 0; i--) {
      if (/(과|팀|관|실|센터)$/.test(parts[i])) return parts[i];
    }
    return parts[parts.length - 1];
  }

  function normalizeDeptKey(dept) {
    return normText(dept).replace(/\s+/g, "");
  }

  /**
   * 지원 파일명:
   *  - OOOO과(사용자).xlsx
   *  - OOOO과(업무그룹, 단위업무별 자료권한).xlsx
   *  - 사용자(OOOO과).xlsx
   *  - 권한(OOOO과).xlsx
   */
  function extractDeptFromName(filename) {
    const base = String(filename).replace(/\.(xlsx|xls)$/i, "").trim();

    // 사용자(부서) / 권한(부서) / 업무그룹…(부서)
    let m = base.match(/^(사용자|권한|업무그룹.*)\s*\((.+)\)\s*$/);
    if (m) {
      const inside = normText(m[2]);
      return lastOrgToken(inside) || inside;
    }

    // 부서(사용자) / 부서(업무그룹…) / 부서(권한…)
    m = base.match(/^(.+?)\s*\(\s*(사용자|업무그룹|권한)/);
    if (m) return normText(m[1]);

    return "";
  }

  function extractDeptFromText(text) {
    const t = normText(text);
    let m = t.match(/소속조직명\s*:\s*(.+)$/);
    if (m) return lastOrgToken(m[1]);
    m = t.match(/권한조직\s*:\s*(.+?)(?:\s{2,}|사용자명|$)/);
    if (m) return lastOrgToken(m[1]);
    return "";
  }

  function classifyFile(name) {
    const n = String(name);
    const base = n.replace(/\.(xlsx|xls)$/i, "").trim();

    if (/\(사용자\)/.test(n) || /^사용자\s*\(/.test(base)) return "user";
    if (/업무그룹/.test(n) && /자료권한/.test(n)) return "perm";
    if (/권한보유/.test(n) || /\(업무그룹/.test(n) || /\(권한\)/.test(n)) return "perm";
    if (/^권한\s*\(/.test(base)) return "perm";
    if (/^업무그룹/.test(base)) return "perm";
    return "unknown";
  }

  /** 내용 상단으로 파일 종류·부서명 보조 판별 */
  function peekContentMeta(workbook) {
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = sheetMatrix(sheet).slice(0, 12);
    const text = rows.map((r) => r.join(" ")).join("\n");
    let kind = "unknown";
    if (text.includes("사용자 일람표")) kind = "user";
    else if (text.includes("권한보유대장") || text.includes("단위업무별 자료권한") || text.includes("업무그룹")) {
      kind = "perm";
    }
    let dept = "";
    for (const row of rows) {
      const d = extractDeptFromText(row.join(" "));
      if (d) {
        dept = d;
        break;
      }
    }
    return { kind, dept };
  }

  function headerIndexMap(row) {
    const map = {};
    row.forEach((raw, i) => {
      const key = normText(raw).replace(/\s+/g, "");
      if (!key) return;
      if (!(key in map)) map[key] = i;
    });
    return map;
  }

  function findCol(map, ...aliases) {
    for (const a of aliases) {
      const k = normText(a).replace(/\s+/g, "");
      if (k in map) return map[k];
    }
    return -1;
  }

  /** 인쇄 쪽수 행: "34", "1 / 8", "3","/","8" 등 */
  function isPageFooterVals(vals) {
    const v = vals.map(normText).filter(Boolean);
    if (!v.length) return false;
    const joined = v.join(" ").replace(/\s+/g, " ").trim();
    if (/^\d{1,4}\s*\/\s*\d{1,4}$/.test(joined)) return true;
    if (v.length === 1 && /^\d{1,4}$/.test(v[0])) return true;
    if (v.length <= 4 && v.every(function (x) { return /^[\d\/]+$/.test(x); })) {
      if (v.indexOf("/") >= 0 || v.every(function (x) { return /^\d{1,4}$/.test(x); })) {
        return true;
      }
    }
    return false;
  }

  function isPageFooter(row) {
    return isPageFooterVals(row.filter(Boolean));
  }

  function isPageFooterSheetRow(sheet, r, colStart, colEnd) {
    const vals = [];
    for (var c = colStart; c <= colEnd; c++) {
      var raw = cellAt(sheet, r, c);
      if (raw) vals.push(raw);
    }
    return isPageFooterVals(vals);
  }

  /** 업무그룹/조직명 칸에 쪽수만 들어온 경우 */
  function isPageNumberNoise(text) {
    const t = normText(text);
    if (!t) return false;
    if (/^\d{1,4}$/.test(t)) return true;
    if (/^\d{1,4}\s*\/\s*\d{1,4}$/.test(t)) return true;
    return false;
  }

  function isHeaderLike(row, required) {
    const joined = row.map((x) => normText(x).replace(/\s+/g, "")).join("|");
    return required.every((k) => joined.includes(normText(k).replace(/\s+/g, "")));
  }

  function parseUsers(workbook, fallbackDept) {
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = sheetMatrix(sheet);
    let dept = fallbackDept;
    const users = [];
    let col = null;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const line = row.join(" ");
      if (!dept) {
        const d = extractDeptFromText(line);
        if (d) dept = d;
      }
      if (isHeaderLike(row, ["NO", "사용자ID", "사용자명"])) {
        col = headerIndexMap(row);
        continue;
      }
      if (!col) continue;
      if (isPageFooter(row)) continue;
      if (isHeaderLike(row, ["NO", "사용자ID"])) continue;

      const get = (...aliases) => {
        const idx = findCol(col, ...aliases);
        return idx >= 0 ? normText(row[idx]) : "";
      };

      const userId = get("사용자ID");
      const userName = get("사용자명");
      if (!userId && !userName) continue;

      users.push({
        userId,
        userName,
        userType: get("사용자구분", "사용자\n구분"),
        status: get("재직상태", "재직\n상태"),
        usable: get("사용여부", "사용\n여부"),
        period: get("사용기간"),
      });
    }
    return { dept, users };
  }

  function parsePermissions(workbook, fallbackDept) {
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const merges = sheet["!merges"] || [];
    const ref = sheet["!ref"];
    if (!ref) return { dept: fallbackDept, groups: [], dataPerms: [] };
    const range = XLSX.utils.decode_range(ref);
    const rows = sheetMatrix(sheet);
    const rowOffset = range.s.r; // rows[i] == sheet row (rowOffset + i)

    let dept = fallbackDept;
    const groups = [];
    const dataPerms = [];
    let mode = "";
    let col = null; // relative indices into matrix row
    let absCol = null; // absolute sheet column indices
    let skipUntilSheetRow = -1; // group mode: 단위업무 병합 루프 후 건너뛸 행

    function toAbs(relIdx) {
      if (relIdx < 0) return -1;
      return range.s.c + relIdx;
    }

    function buildAbsCol(relMap) {
      return {
        userName: toAbs(findCol(relMap, "사용자명")),
        userId: toAbs(findCol(relMap, "사용자ID")),
        area: toAbs(findCol(relMap, "업무영역")),
        unit: toAbs(findCol(relMap, "단위업무")),
        group: toAbs(findCol(relMap, "업무그룹")),
        grantedAt: toAbs(findCol(relMap, "부여일자")),
        org: toAbs(findCol(relMap, "조직명")),
        subOrg: toAbs(findCol(relMap, "하위조직권한여부", "하위조직\n권한여부")),
      };
    }

    for (let i = 0; i < rows.length; i++) {
      const sheetRow = rowOffset + i;
      const row = rows[i];
      const first = normText(row[0] || row.find(Boolean) || "");
      const line = row.join(" ");

      if (!dept) {
        const d = extractDeptFromText(line);
        if (d) dept = d;
      }

      if (first === "업무그룹" && row.filter(Boolean).length <= 2) {
        mode = "group";
        col = null;
        absCol = null;
        skipUntilSheetRow = -1;
        continue;
      }
      if (first.includes("단위업무별") && first.includes("자료권한")) {
        mode = "data";
        col = null;
        absCol = null;
        skipUntilSheetRow = -1;
        continue;
      }

      if (mode === "group" && isHeaderLike(row, ["사용자명", "사용자ID", "업무그룹"])) {
        col = headerIndexMap(row);
        absCol = buildAbsCol(col);
        continue;
      }
      if (mode === "data" && isHeaderLike(row, ["사용자명", "사용자ID", "단위업무"])) {
        col = headerIndexMap(row);
        absCol = buildAbsCol(col);
        continue;
      }

      if (!mode || !col || !absCol) continue;
      if (sheetRow <= skipUntilSheetRow) continue;
      if (isPageFooter(row)) continue;
      if (isHeaderLike(row, ["사용자명", "사용자ID"])) continue;

      if (mode === "group") {
        // 단위업무 병합 시작 행에서만 진입 → 병합 행수만큼 루프
        const unitCol = absCol.unit;
        if (unitCol < 0) continue;
        if (isPageFooterSheetRow(sheet, sheetRow, range.s.c, range.e.c)) continue;

        const unitSpan = verticalMergeSpan(merges, sheetRow, unitCol);
        // 병합 중간 행이면, 시작 행에서 이미 처리했거나 단독 처리
        if (unitSpan.start < sheetRow) continue;

        const spanStart = unitSpan.start;
        const spanEnd = unitSpan.end;

        for (let r = spanStart; r <= spanEnd; r++) {
          // 병합 구간 안에 끼어 있는 인쇄 쪽수 행 제외
          if (isPageFooterSheetRow(sheet, r, range.s.c, range.e.c)) continue;

          const userName = cellMaster(sheet, merges, r, absCol.userName);
          const userId = cellMaster(sheet, merges, r, absCol.userId);
          const area = absCol.area >= 0 ? cellMaster(sheet, merges, r, absCol.area) : "";
          const unit = cellMaster(sheet, merges, r, absCol.unit);
          // 업무그룹·부여일자는 행마다 별도 (O7, O8 / Q7, Q8)
          const groupRaw = absCol.group >= 0 ? cellAt(sheet, r, absCol.group) : "";
          const group =
            absCol.group >= 0 ? cellMaster(sheet, merges, r, absCol.group) : "";
          const grantedAt =
            absCol.grantedAt >= 0 ? cellMaster(sheet, merges, r, absCol.grantedAt) : "";

          if (!userId && !userName && !unit && !group) continue;
          if (!group && !grantedAt) continue;
          // 쪽수만 업무그룹/부여일자 칸에 들어간 경우 (예: 34, 42)
          if (isPageNumberNoise(groupRaw) || isPageNumberNoise(group)) continue;
          if (isPageNumberNoise(unit) && isPageNumberNoise(group)) continue;
          // 사용자·단위업무 없이 숫자만 있는 행
          if (!userId && !userName && isPageNumberNoise(group)) continue;

          groups.push({
            userName: userName,
            userId: userId,
            area: area,
            unit: unit,
            group: group,
            grantedAt: grantedAt,
          });
        }

        skipUntilSheetRow = spanEnd;
        continue;
      }

      if (mode === "data") {
        // 동일 사용자에 단위업무가 여러 개 → 단위업무 병합 블록마다 처리
        // 각 단위업무 병합 행수만큼 조직명(·하위조직권한·부여일자)이 행별로 있음
        const unitCol = absCol.unit;
        if (unitCol < 0) continue;
        if (isPageFooterSheetRow(sheet, sheetRow, range.s.c, range.e.c)) continue;

        const unitSpan = verticalMergeSpan(merges, sheetRow, unitCol);
        if (unitSpan.start < sheetRow) continue;

        const spanStart = unitSpan.start;
        const spanEnd = unitSpan.end;

        for (let r = spanStart; r <= spanEnd; r++) {
          if (isPageFooterSheetRow(sheet, r, range.s.c, range.e.c)) continue;

          const userName =
            absCol.userName >= 0 ? cellMaster(sheet, merges, r, absCol.userName) : "";
          const userId =
            absCol.userId >= 0 ? cellMaster(sheet, merges, r, absCol.userId) : "";
          const area =
            absCol.area >= 0 ? cellMaster(sheet, merges, r, absCol.area) : "";
          const unit = cellMaster(sheet, merges, r, absCol.unit);
          const orgRaw = absCol.org >= 0 ? cellAt(sheet, r, absCol.org) : "";
          const org = absCol.org >= 0 ? cellMaster(sheet, merges, r, absCol.org) : "";
          const subOrg =
            absCol.subOrg >= 0 ? cellMaster(sheet, merges, r, absCol.subOrg) : "";
          const grantedAt =
            absCol.grantedAt >= 0 ? cellMaster(sheet, merges, r, absCol.grantedAt) : "";

          if (!org && !subOrg && !grantedAt) continue;
          if (!userId && !userName && !unit) continue;
          if (isPageNumberNoise(orgRaw) || isPageNumberNoise(org)) continue;

          dataPerms.push({
            userName: userName,
            userId: userId,
            area: area,
            unit: unit,
            org: org,
            subOrg: subOrg,
            grantedAt: grantedAt,
          });
        }

        skipUntilSheetRow = spanEnd;
        continue;
      }
    }
    return { dept, groups, dataPerms };
  }

  function colWidths(arr) {
    return arr.map((w) => ({ wch: w }));
  }

  /**
   * 사용자ID 마스킹: honggildong → ho*******ng (앞 2 · 뒤 2 유지, 중간 *)
   * 이미 * 가 있으면 그대로 둠. 짧은 ID는 길이에 맞게 처리.
   */
  function maskUserId(id) {
    const s = normText(id);
    if (!s) return "";
    if (s.includes("*")) return s;
    const len = s.length;
    if (len <= 2) return "*".repeat(len);
    if (len <= 4) {
      return s[0] + "*".repeat(len - 2) + s[len - 1];
    }
    const keepFront = 2;
    const keepBack = 2;
    const mid = len - keepFront - keepBack;
    return s.slice(0, keepFront) + "*".repeat(mid) + s.slice(len - keepBack);
  }

  // sample/output 스타일: 노랑=현황, 주황=점검결과, 맑은고딕 10, 얇은 테두리, 가운데
  var STYLE = {
    yellow: "FFFFFF00",
    orange: "FFFFC000",
    thin: { style: "thin", color: { argb: "FF000000" } },
  };

  function borderAll() {
    return {
      top: STYLE.thin,
      left: STYLE.thin,
      bottom: STYLE.thin,
      right: STYLE.thin,
    };
  }

  function fontBase(bold) {
    return {
      name: "맑은 고딕",
      size: 10,
      bold: !!bold,
      color: { argb: "FF000000" },
    };
  }

  function alignCenter(wrap) {
    return {
      horizontal: "center",
      vertical: "middle",
      wrapText: wrap !== false,
    };
  }

  function styleTitleLeft() {
    return {
      font: fontBase(true),
      fill: { type: "pattern", pattern: "solid", fgColor: { argb: STYLE.yellow } },
      border: borderAll(),
      alignment: alignCenter(true),
    };
  }

  function styleTitleRight() {
    return {
      font: fontBase(true),
      fill: { type: "pattern", pattern: "solid", fgColor: { argb: STYLE.orange } },
      border: borderAll(),
      alignment: alignCenter(true),
    };
  }

  function styleHeaderLeft() {
    return styleTitleLeft();
  }

  function styleHeaderRight() {
    return styleTitleRight();
  }

  function styleData() {
    return {
      font: fontBase(false),
      border: borderAll(),
      alignment: alignCenter(true),
    };
  }

  function styleDataCheck() {
    return {
      font: fontBase(false),
      border: borderAll(),
      alignment: alignCenter(true),
    };
  }

  function setCols(ws, widths) {
    ws.columns = widths.map(function (w) {
      return { width: w };
    });
  }

  function paintRow(ws, rowNumber, values, styles) {
    var row = ws.getRow(rowNumber);
    values.forEach(function (val, i) {
      var cell = row.getCell(i + 1);
      if (val !== null && val !== undefined) {
        cell.value = val === "" ? null : val;
      }
      if (styles && styles[i]) cell.style = styles[i];
    });
    return row;
  }

  /**
   * 1행 제목: 병합 전 마스터 셀에 텍스트를 넣고 병합·스타일 적용
   * (병합 후 병합 범위에 null을 쓰면 제목이 사라짐)
   */
  function paintTitleRow(ws, opts) {
    var leftStart = opts.leftStart; // 1-based
    var leftEnd = opts.leftEnd;
    var rightStart = opts.rightStart;
    var rightEnd = opts.rightEnd;
    var leftText = opts.leftText;
    var rightText = opts.rightText;
    var height = opts.height;
    var row = ws.getRow(1);
    row.height = height;

    var c;
    for (c = leftStart; c <= leftEnd; c++) {
      row.getCell(c).style = styleTitleLeft();
    }
    for (c = rightStart; c <= rightEnd; c++) {
      row.getCell(c).style = styleTitleRight();
    }
    row.getCell(leftStart).value = leftText;
    row.getCell(rightStart).value = rightText;

    ws.mergeCells(1, leftStart, 1, leftEnd);
    ws.mergeCells(1, rightStart, 1, rightEnd);
  }

  function applyFreezeAndFilter(ws, headerRow, lastCol, lastDataRow) {
    // 2행 아래 틀고정 (1~2행 고정)
    ws.views = [
      {
        state: "frozen",
        xSplit: 0,
        ySplit: headerRow,
        topLeftCell: "A" + (headerRow + 1),
        activeCell: "A" + (headerRow + 1),
        showGridLines: true,
      },
    ];
    // 2행 헤더에 필터 (데이터 영역 포함)
    var endRow = Math.max(lastDataRow, headerRow);
    ws.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: endRow, column: lastCol },
    };
  }

  function ensureMinDataRows(count, minRows) {
    return Math.max(count, minRows || 1);
  }

  /** ExcelJS 워크북 생성 (sample/output 스타일) */
  function buildWorkbook(dept, users, groups, dataPerms) {
    if (!ExcelJS) {
      return buildWorkbookSheetJS(dept, users, groups, dataPerms);
    }

    var wb = new ExcelJS.Workbook();
    wb.creator = "NEIS ID & Permission Check";
    wb.created = new Date();

    // --- 사용자계정 ---
    var ws1 = wb.addWorksheet("사용자계정");
    setCols(ws1, [5, 15, 8, 11.5, 11.5, 8, 10, 22, 8, 9, 15.5]);
    paintTitleRow(ws1, {
      leftStart: 1,
      leftEnd: 8,
      rightStart: 9,
      rightEnd: 11,
      leftText: "사용자 계정 등록 현황",
      rightText: "사용자 계정 점검 결과",
      height: 25.5,
    });
    paintRow(
      ws1,
      2,
      ["연번", "관리부서", "사용자명", "사용자ID", "사용자구분", "재직상태", "사용여부", "사용기간", "구분", "사용 여부", "사유 및 변경내역"],
      [
        styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(),
        styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(),
        styleHeaderRight(), styleHeaderRight(), styleHeaderRight(),
      ]
    );
    ws1.getRow(2).height = 27;

    var userRows = ensureMinDataRows(users.length, 1);
    for (var ui = 0; ui < userRows; ui++) {
      var u = users[ui] || {};
      var uvals = [
        ui + 1,
        dept,
        u.userName || "",
        u.userId ? maskUserId(u.userId) : "",
        u.userType || "",
        u.status || "",
        u.usable || "",
        u.period || "",
        "",
        "",
        "",
      ];
      var ustyles = [];
      for (var uc = 0; uc < 8; uc++) ustyles.push(styleData());
      for (var uk = 0; uk < 3; uk++) ustyles.push(styleDataCheck());
      paintRow(ws1, ui + 3, uvals, ustyles);
    }
    applyFreezeAndFilter(ws1, 2, 11, 2 + userRows);

    // --- 업무그룹권한 ---
    var ws2 = wb.addWorksheet("업무그룹권한");
    setCols(ws2, [7.25, 13, 9.5, 12, 12, 14, 44, 11, 9, 18]);
    paintTitleRow(ws2, {
      leftStart: 1,
      leftEnd: 8,
      rightStart: 9,
      rightEnd: 10,
      leftText: "권한부여현황(업무그룹권한)",
      rightText: "권한 점검 결과",
      height: 24,
    });
    paintRow(
      ws2,
      2,
      ["연번", "부서명", "사용자명", "사용자ID", "업무영역", "단위업무", "업무그룹", "부여일자", "구분", "사유 및 변경내역"],
      [
        styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(),
        styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(),
        styleHeaderRight(), styleHeaderRight(),
      ]
    );
    ws2.getRow(2).height = 24;

    var groupRows = ensureMinDataRows(groups.length, 1);
    for (var gi = 0; gi < groupRows; gi++) {
      var g = groups[gi] || {};
      var gvals = [
        gi + 1,
        dept,
        g.userName || "",
        g.userId ? maskUserId(g.userId) : "",
        g.area || "",
        g.unit || "",
        g.group || "",
        g.grantedAt || "",
        "",
        "",
      ];
      var gstyles = [];
      for (var gc = 0; gc < 8; gc++) gstyles.push(styleData());
      gstyles.push(styleDataCheck());
      gstyles.push(styleDataCheck());
      paintRow(ws2, gi + 3, gvals, gstyles);
    }
    applyFreezeAndFilter(ws2, 2, 10, 2 + groupRows);

    // --- 업무그룹 자료권한 ---
    var ws3 = wb.addWorksheet("업무그룹 자료권한");
    setCols(ws3, [7.5, 13, 10.5, 10.5, 8.5, 15, 15, 15, 12, 9, 18]);
    paintTitleRow(ws3, {
      leftStart: 1,
      leftEnd: 9,
      rightStart: 10,
      rightEnd: 11,
      leftText: "권한부여현황(업무그룹 자료권한)",
      rightText: "권한 점검 결과",
      height: 25,
    });
    paintRow(
      ws3,
      2,
      ["연번", "부서명", "사용자명", "사용자ID", "업무영역", "단위업무", "자료권한조직", "하위조직권한여부", "부여일자", "구분", "사유 및 변경내역"],
      [
        styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(),
        styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(), styleHeaderLeft(),
        styleHeaderRight(), styleHeaderRight(),
      ]
    );
    ws3.getRow(2).height = 25;

    var dataRows = ensureMinDataRows(dataPerms.length, 1);
    for (var di = 0; di < dataRows; di++) {
      var d = dataPerms[di] || {};
      var dvals = [
        di + 1,
        dept,
        d.userName || "",
        d.userId ? maskUserId(d.userId) : "",
        d.area || "",
        d.unit || "",
        d.org || "",
        d.subOrg || "",
        d.grantedAt || "",
        "",
        "",
      ];
      var dstyles = [];
      for (var dc = 0; dc < 9; dc++) dstyles.push(styleData());
      dstyles.push(styleDataCheck());
      dstyles.push(styleDataCheck());
      paintRow(ws3, di + 3, dvals, dstyles);
    }
    applyFreezeAndFilter(ws3, 2, 11, 2 + dataRows);

    wb.__neisStyled = true;
    return wb;
  }

  /** ExcelJS 미사용 시 SheetJS 폴백 (스타일 없음) */
  function buildWorkbookSheetJS(dept, users, groups, dataPerms) {
    const wb = XLSX.utils.book_new();
    const userAoA = [
      ["사용자 계정 등록 현황", "", "", "", "", "", "", "", "사용자 계정 점검 결과", "", ""],
      ["연번", "관리부서", "사용자명", "사용자ID", "사용자구분", "재직상태", "사용여부", "사용기간", "구분", "사용 여부", "사유 및 변경내역"],
    ];
    users.forEach(function (u, i) {
      userAoA.push([i + 1, dept, u.userName, maskUserId(u.userId), u.userType, u.status, u.usable, u.period, "", "", ""]);
    });
    if (!users.length) userAoA.push([1, dept, "", "", "", "", "", "", "", "", ""]);

    const groupAoA = [
      ["권한부여현황(업무그룹권한)", "", "", "", "", "", "", "", "권한 점검 결과", ""],
      ["연번", "부서명", "사용자명", "사용자ID", "업무영역", "단위업무", "업무그룹", "부여일자", "구분", "사유 및 변경내역"],
    ];
    groups.forEach(function (g, i) {
      groupAoA.push([i + 1, dept, g.userName, maskUserId(g.userId), g.area, g.unit, g.group, g.grantedAt, "", ""]);
    });
    if (!groups.length) groupAoA.push([1, dept, "", "", "", "", "", "", "", ""]);

    const dataAoA = [
      ["권한부여현황(업무그룹 자료권한)", "", "", "", "", "", "", "", "", "권한 점검 결과", ""],
      ["연번", "부서명", "사용자명", "사용자ID", "업무영역", "단위업무", "자료권한조직", "하위조직권한여부", "부여일자", "구분", "사유 및 변경내역"],
    ];
    dataPerms.forEach(function (d, i) {
      dataAoA.push([i + 1, dept, d.userName, maskUserId(d.userId), d.area, d.unit, d.org, d.subOrg, d.grantedAt, "", ""]);
    });
    if (!dataPerms.length) dataAoA.push([1, dept, "", "", "", "", "", "", "", "", ""]);

    const ws1 = XLSX.utils.aoa_to_sheet(userAoA);
    const ws2 = XLSX.utils.aoa_to_sheet(groupAoA);
    const ws3 = XLSX.utils.aoa_to_sheet(dataAoA);
    ws1["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
      { s: { r: 0, c: 8 }, e: { r: 0, c: 10 } },
    ];
    ws2["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
      { s: { r: 0, c: 8 }, e: { r: 0, c: 9 } },
    ];
    ws3["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
      { s: { r: 0, c: 9 }, e: { r: 0, c: 10 } },
    ];
    ws1["!cols"] = colWidths([6, 12, 12, 14, 12, 10, 10, 28, 8, 10, 24]);
    ws2["!cols"] = colWidths([6, 12, 12, 14, 14, 14, 36, 14, 8, 24]);
    ws3["!cols"] = colWidths([6, 12, 12, 14, 14, 14, 18, 14, 14, 8, 24]);
    XLSX.utils.book_append_sheet(wb, ws1, "사용자계정");
    XLSX.utils.book_append_sheet(wb, ws2, "업무그룹권한");
    XLSX.utils.book_append_sheet(wb, ws3, "업무그룹 자료권한");
    return wb;
  }

  function workbookToArrayBuffer(wb) {
    if (wb && wb.__neisStyled && wb.xlsx && typeof wb.xlsx.writeBuffer === "function") {
      return wb.xlsx.writeBuffer();
    }
    var data = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    return Promise.resolve(data);
  }

  function safeFileName(dept) {
    const name = (dept || "미상").replace(/[\\/:*?"<>|]/g, "_").trim();
    return `${name || "미상"}.xlsx`;
  }

  function readWorkbook(data) {
    if (data instanceof ArrayBuffer) return XLSX.read(data, { type: "array" });
    if (typeof Buffer !== "undefined" && Buffer.isBuffer && Buffer.isBuffer(data)) {
      return XLSX.read(data, { type: "buffer" });
    }
    return XLSX.read(data, { type: "array" });
  }

  function convertPair(userBuffer, permBuffer, deptHint) {
    let users = [];
    let groups = [];
    let dataPerms = [];
    let dept = deptHint || "";

    if (userBuffer) {
      const parsed = parseUsers(readWorkbook(userBuffer), dept);
      users = parsed.users;
      if (parsed.dept) dept = parsed.dept;
    }
    if (permBuffer) {
      const parsed = parsePermissions(readWorkbook(permBuffer), dept);
      groups = parsed.groups;
      dataPerms = parsed.dataPerms;
      if (parsed.dept) dept = parsed.dept;
    }

    const outWb = buildWorkbook(dept || "미상", users, groups, dataPerms);
    return {
      dept: dept || "미상",
      filename: safeFileName(dept || "미상"),
      users,
      groups,
      dataPerms,
      workbook: outWb,
    };
  }

  /**
   * files: [{ name, buffer?, file? }, ...]
   * 같은 부서의 사용자·권한 파일을 반드시 1세트로 묶음 → 출력 1파일
   */
  function pairFiles(files, options) {
    const readWb =
      (options && options.readWorkbook) ||
      function (buf) {
        return readWorkbook(buf);
      };
    const map = new Map();

    function ensure(dept) {
      const label = dept || "미상";
      const key = normalizeDeptKey(label) || "미상";
      if (!map.has(key)) {
        map.set(key, { key, dept: label, user: null, perm: null });
      } else if (label !== "미상") {
        map.get(key).dept = label;
      }
      return map.get(key);
    }

    for (const f of files) {
      let kind = classifyFile(f.name);
      let dept = extractDeptFromName(f.name);

      if ((kind === "unknown" || !dept) && f.buffer) {
        try {
          const peeked = peekContentMeta(readWb(f.buffer));
          if (kind === "unknown" && peeked.kind !== "unknown") kind = peeked.kind;
          if (!dept && peeked.dept) dept = peeked.dept;
        } catch (_) { /* ignore */ }
      }

      if (kind === "unknown") continue;

      const item = ensure(dept || "미상");
      if (kind === "user") item.user = f;
      else if (kind === "perm") item.perm = f;
    }

    const pairs = [];
    for (const item of map.values()) {
      if (!item.user && !item.perm) continue;
      let status = "ok";
      let note = "변환 가능 (1파일로 합침)";
      if (!item.user) {
        status = "warn";
        note = "사용자 파일 없음 — 권한 시트만 작성";
      } else if (!item.perm) {
        status = "warn";
        note = "권한 파일 없음 — 사용자 시트만 작성";
      }
      pairs.push({
        key: item.key,
        dept: item.dept,
        user: item.user,
        perm: item.perm,
        status,
        note,
      });
    }
    pairs.sort((a, b) => a.dept.localeCompare(b.dept, "ko"));
    return pairs;
  }

  function buildPairsFromNames(names) {
    return pairFiles(names.map((name) => ({ name })));
  }

  return {
    XLSX,
    normText,
    extractDeptFromName,
    extractDeptFromText,
    classifyFile,
    peekContentMeta,
    normalizeDeptKey,
    parseUsers,
    parsePermissions,
    maskUserId,
    isPageFooter,
    isPageNumberNoise,
    buildWorkbook,
    buildWorkbookSheetJS,
    workbookToArrayBuffer,
    safeFileName,
    convertPair,
    pairFiles,
    buildPairsFromNames,
    sheetMatrix,
    readWorkbook,
    ExcelJS: ExcelJS || null,
  };
});
