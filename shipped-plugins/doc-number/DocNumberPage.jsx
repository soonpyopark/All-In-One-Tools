import { useEffect, useMemo, useState } from 'react';
import InputDropZone from '@app/components/common/InputDropZone.jsx';
import { api } from '@app/lib/apiClient.js';
import { useDialog } from '@app/context/DialogContext.jsx';
import { useJobProgressScroll } from '@app/hooks/useJobProgressScroll.js';
import {
  Badge,
  Field,
  Section,
  ToggleRow,
  btnClass,
  btnPrimaryClass,
  codeClass,
  inputClass,
} from '@app/components/settings/ui.jsx';

const TITLE = '공문번호 및 날짜 정리';
const XLSX_EXTS = ['.xlsx'];

const selectClass = `${inputClass} py-2`;

/** 날짜 표기(안쪽). 공문·날짜만 형식에 공통으로 쓰입니다. */
const DATE_STYLES = [
  { id: 'dot', label: '2026. 11. 2.', template: '{yyyy}. {m}. {d}.' },
  { id: 'compact', label: '2026.11.02.', template: '{yyyy}.{mm}.{dd}.' },
  { id: 'iso', label: '2026-11-02', template: '{yyyy}-{mm}-{dd}' },
  { id: 'digits', label: '20261102', template: '{yyyy}{mm}{dd}' },
];

/** 번호·기관·날짜 조합 */
const STRUCTURES = [
  {
    id: 'with-org',
    label: '기관+번호',
    hint: '기관-번호(날짜)',
    withDate: '{org}-{num}({date})',
    withoutDate: '{org}-{num}',
    multiJoin: '\n',
  },
  {
    id: 'date-only',
    label: '날짜만',
    hint: '날짜 추출 · 없으면 비움',
    withDate: '{date}',
    withoutDate: '',
    multiJoin: '\n',
  },
];

const chipClass =
  'rounded-md border px-2.5 py-1.5 text-left text-xs transition disabled:opacity-50';
const chipOnClass = `${chipClass} border-app-accentBorder bg-app-accentSoft text-app-accent`;
const chipOffClass = `${chipClass} border-slate-200 bg-white text-slate-600 hover:border-slate-300`;

/**
 * @param {{
 *   dateStyleId: string,
 *   structureId: string,
 *   dateOnlyParen: boolean,
 * }} ui
 */
function composeFormat(ui) {
  const style = DATE_STYLES.find((s) => s.id === ui.dateStyleId) ?? DATE_STYLES[0];
  const structure = STRUCTURES.find((s) => s.id === ui.structureId) ?? STRUCTURES[0];
  const dateToken =
    structure.id === 'date-only' && ui.dateOnlyParen ? `(${style.template})` : style.template;
  const withDate = structure.withDate.replaceAll('{date}', dateToken);
  const dateOnly = ui.dateOnlyParen ? `(${style.template})` : style.template;
  return {
    withDate,
    withoutDate: structure.withoutDate,
    dateOnly,
    multiJoin: structure.multiJoin,
  };
}

/**
 * 저장된 format 문자열에서 UI 축을 추정합니다.
 * @param {{ withDate?: string, withoutDate?: string, dateOnly?: string, multiJoin?: string }} format
 */
function detectFormatUi(format) {
  const withDate = String(format?.withDate ?? '');
  const withoutDate = String(format?.withoutDate ?? '');
  const dateOnly = String(format?.dateOnly ?? '');

  let dateStyleId = 'dot';
  for (const style of DATE_STYLES) {
    if (
      withDate.includes(style.template) ||
      dateOnly === style.template ||
      dateOnly === `(${style.template})`
    ) {
      dateStyleId = style.id;
      break;
    }
  }

  const dateOnlyParen = dateOnly.startsWith('(') && dateOnly.endsWith(')');
  const hasNum = withDate.includes('{num}');
  const structureId = hasNum ? 'with-org' : 'date-only';

  return { dateStyleId, structureId, dateOnlyParen };
}

/** @param {string} filePath */
function fileName(filePath) {
  return String(filePath).replace(/^.*[/\\]/, '') || filePath;
}

/** @param {string} filePath */
function isSkippedOutput(filePath) {
  const name = fileName(filePath);
  return name.startsWith('~$') || /_정리완료(_\d+)?\.xlsx$/i.test(name);
}

function defaultOptions() {
  return {
    orgColumn: 3,
    docColumn: 5,
    headerRows: 1,
    inheritOrg: true,
    sheets: 'all',
    format: {
      withDate: '{org}-{num}({yyyy}. {m}. {d}.)',
      withoutDate: '{org}-{num}',
      dateOnly: '{yyyy}. {m}. {d}.',
      multiJoin: '\n',
    },
    yearRule: 'warnIfNotCurrent',
    yearMin: new Date().getFullYear() - 1,
    yearMax: new Date().getFullYear(),
    missingDate: 'warn',
  };
}

function orgColumnEnabled(orgColumn) {
  const text = String(orgColumn ?? '')
    .trim()
    .toLowerCase();
  return text !== '' && text !== '-' && text !== 'none' && text !== 'off' && text !== '없음';
}

/**
 * @typedef {{
 *   orgColumn: string | number,
 *   docColumn: string | number,
 *   headerRows: number,
 *   headerStart?: number | null,
 *   headerEnd?: number | null,
 *   sheetNames: string[],
 * }} FileLayout
 */

/** @param {Partial<FileLayout> | null | undefined} layout */
function formatLayoutLine(layout) {
  if (!layout) return '설정 없음';
  const org = orgColumnEnabled(layout.orgColumn) ? String(layout.orgColumn) : '없음';
  const header =
    layout.headerStart != null && layout.headerEnd != null
      ? layout.headerStart === layout.headerEnd
        ? `${layout.headerEnd}행`
        : `${layout.headerStart}~${layout.headerEnd}행`
      : `${layout.headerRows ?? '-'}행`;
  return `기관 ${org} · 공문 ${layout.docColumn ?? '-'} · 헤더 ${header}`;
}

/**
 * @param {string} template
 * @param {{ org?: string, num?: string, yyyy?: number, m?: number, d?: number, date?: string }} vars
 */
function fillTemplate(template, vars) {
  let out = String(template ?? '');
  const org = vars.org ?? '';
  if (!org) {
    out = out.replaceAll('{org}-', '').replaceAll('-{org}', '').replaceAll('{org}', '');
  } else {
    out = out.replaceAll('{org}', org);
  }
  return out
    .replaceAll('{num}', vars.num ?? '')
    .replaceAll('{date}', vars.date ?? '')
    .replaceAll('{yyyy}', vars.yyyy != null ? String(vars.yyyy) : '')
    .replaceAll('{m}', vars.m != null ? String(vars.m) : '')
    .replaceAll('{d}', vars.d != null ? String(vars.d) : '')
    .replaceAll('{mm}', vars.m != null ? String(vars.m).padStart(2, '0') : '')
    .replaceAll('{dd}', vars.d != null ? String(vars.d).padStart(2, '0') : '');
}

/** @param {ReturnType<typeof defaultOptions>} options */
function buildSamples(options) {
  const useOrg = orgColumnEnabled(options.orgColumn);
  const org = useOrg ? '서울초' : '';
  const yyyy = 2026;
  const m = 11;
  const d = 2;
  const date = fillTemplate(options.format.dateOnly, { yyyy, m, d });
  return {
    withDate: fillTemplate(options.format.withDate, { org, num: '123', yyyy, m, d, date }),
    withoutDate: fillTemplate(options.format.withoutDate, { org, num: '123' }),
    dateOnly: date,
  };
}

/**
 * 공문번호 및 날짜 정리 — 파일 → 매핑/형식 → 미리보기 → 실행.
 */
export default function DocNumberPage() {
  const dialog = useDialog();
  const [paths, setPaths] = useState(/** @type {string[]} */ ([]));
  const [selected, setSelected] = useState(/** @type {string | null} */ (null));
  const [includeSub, setIncludeSub] = useState(false);
  const [options, setOptions] = useState(defaultOptions);
  const [fileLayouts, setFileLayouts] = useState(/** @type {Record<string, FileLayout>} */ ({}));
  const [dateStyleId, setDateStyleId] = useState('dot');
  const [structureId, setStructureId] = useState('with-org');
  const [dateOnlyParen, setDateOnlyParen] = useState(false);
  const [sheetNames, setSheetNames] = useState(/** @type {string[]} */ ([]));
  const [selectedSheets, setSelectedSheets] = useState(/** @type {string[]} */ ([]));
  const [allSheets, setAllSheets] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showCustomFormat, setShowCustomFormat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState(/** @type {string[]} */ ([]));
  const [preview, setPreview] = useState(
    /** @type {{ checkedCount: number, changeCount: number, inheritedCount: number, warningCount: number, sample: any[], sampleTruncated: boolean, files: any[] } | null} */ (
      null
    ),
  );
  const [lastResult, setLastResult] = useState(
    /** @type {{ results: any[], checkedCount: number, modifiedCount: number, inheritedCount: number, warningCount: number } | null} */ (
      null
    ),
  );

  const { sectionRef: logSectionRef, logRef } = useJobProgressScroll({
    active: logs.length > 0,
    followKey: logs.length,
  });

  const useOrg = orgColumnEnabled(options.orgColumn);
  const samples = useMemo(() => buildSamples(options), [options]);

  const appendLog = (msg) => {
    const t = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, `[${t}] ${msg}`]);
  };

  const patchOptions = (patch) => {
    setOptions((prev) => ({ ...prev, ...patch }));
    if (
      selected &&
      ('orgColumn' in patch || 'docColumn' in patch || 'headerRows' in patch)
    ) {
      setFileLayouts((prev) => {
        const current = prev[selected] || {
          orgColumn: options.orgColumn,
          docColumn: options.docColumn,
          headerRows: options.headerRows,
          sheetNames,
        };
        return {
          ...prev,
          [selected]: {
            ...current,
            ...('orgColumn' in patch ? { orgColumn: patch.orgColumn } : {}),
            ...('docColumn' in patch ? { docColumn: patch.docColumn } : {}),
            ...('headerRows' in patch ? { headerRows: Number(patch.headerRows) || 0 } : {}),
          },
        };
      });
    }
    setPreview(null);
  };

  /** @param {string} filePath @param {FileLayout} layout */
  const applyLayoutToForm = (filePath, layout) => {
    setOptions((prev) => ({
      ...prev,
      orgColumn: structureId === 'date-only' ? '' : layout.orgColumn,
      docColumn: layout.docColumn,
      headerRows: layout.headerRows,
    }));
    setSheetNames(layout.sheetNames);
    setSelectedSheets(layout.sheetNames);
    setAllSheets(true);
    setSelected(filePath);
  };

  const patchFormat = (patch) => {
    setOptions((prev) => ({ ...prev, format: { ...prev.format, ...patch } }));
    setPreview(null);
  };

  const buildSharedOptions = () => ({
    ...options,
    sheets: allSheets ? 'all' : selectedSheets,
  });

  /**
   * @param {string[]} list
   * @param {Record<string, FileLayout>} layouts
   */
  const buildPlans = (list, layouts) => {
    const shared = buildSharedOptions();
    return list.map((filePath) => {
      const layout = layouts[filePath];
      return {
        path: filePath,
        options: {
          ...shared,
          orgColumn:
            structureId === 'date-only'
              ? ''
              : (layout?.orgColumn ?? shared.orgColumn),
          docColumn: layout?.docColumn ?? shared.docColumn,
          headerRows: layout?.headerRows ?? shared.headerRows,
        },
      };
    });
  };

  /**
   * @param {Array<{ path: string, options: { orgColumn?: unknown, docColumn?: unknown, headerRows?: unknown } }>} plans
   * @param {Record<string, FileLayout>} [layouts]
   */
  const formatPlansSummary = (plans, layouts = fileLayouts) =>
    plans
      .map((plan, index) => {
        const name = fileName(plan.path);
        const cached = layouts[plan.path];
        return `${index + 1}. ${name}\n   ${formatLayoutLine({
          orgColumn: plan.options.orgColumn ?? '',
          docColumn: plan.options.docColumn ?? '',
          headerRows: Number(plan.options.headerRows) || 0,
          headerStart: cached?.headerStart,
          headerEnd: cached?.headerEnd,
          sheetNames: cached?.sheetNames ?? [],
        })}`;
      })
      .join('\n');

  useEffect(() => {
    let cancelled = false;
    api('docNumber.getOptions')
      .then((res) => {
        if (cancelled || !res?.options) return;
        setOptions((prev) => ({
          ...prev,
          ...res.options,
          format: { ...prev.format, ...(res.options.format || {}) },
          yearMin: res.options.yearMin ?? prev.yearMin,
          yearMax: res.options.yearMax ?? prev.yearMax,
        }));
        if (Array.isArray(res.options.sheets)) {
          setAllSheets(false);
          setSelectedSheets(res.options.sheets);
        }
        const detected = detectFormatUi(res.options.format || {});
        setDateStyleId(detected.dateStyleId);
        setStructureId(detected.structureId);
        setDateOnlyParen(detected.dateOnlyParen);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * 한 파일의 열·헤더·시트를 읽고 레이아웃으로 만듭니다.
   * @param {string} filePath
   * @param {{ select?: boolean, fallback?: Partial<ReturnType<typeof defaultOptions>> }} [opts]
   * @returns {Promise<FileLayout | null>}
   */
  const inspectFile = async (filePath, opts = {}) => {
    if (!filePath) return null;
    const fallback = opts.fallback || options;
    try {
      const info = await api('docNumber.inspect', { path: filePath });
      const names = (info.sheets ?? []).map((s) => s.name);
      /** @type {FileLayout} */
      const layout = {
        orgColumn:
          structureId === 'date-only'
            ? ''
            : (info.hint?.orgColumn ?? fallback.orgColumn),
        docColumn: info.hint?.docColumn ?? fallback.docColumn,
        headerRows:
          info.hint?.headerRows != null ? info.hint.headerRows : fallback.headerRows,
        headerStart: info.hint?.headerStart ?? null,
        headerEnd: info.hint?.headerEnd ?? null,
        sheetNames: names,
      };
      setFileLayouts((prev) => ({ ...prev, [filePath]: layout }));
      appendLog(`${fileName(filePath)} · ${formatLayoutLine(layout)}`);
      if (opts.select !== false) applyLayoutToForm(filePath, layout);
      return layout;
    } catch (err) {
      appendLog(
        `${fileName(filePath)} 조회 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  };

  /**
   * 목록의 모든 파일을 다시 읽어 파일별 설정을 갱신합니다.
   * @param {string[]} list
   * @param {{ selectPath?: string | null }} [opts]
   */
  const inspectAllFiles = async (list, opts = {}) => {
    const targets = (Array.isArray(list) ? list : []).filter(Boolean);
    if (!targets.length) return /** @type {Record<string, FileLayout>} */ ({});

    /** @type {Record<string, FileLayout>} */
    const next = {};
    const fallback = options;
    for (const filePath of targets) {
      const layout = await inspectFile(filePath, { select: false, fallback });
      if (layout) next[filePath] = layout;
    }
    setFileLayouts((prev) => ({ ...prev, ...next }));

    const focus =
      opts.selectPath != null
        ? next[opts.selectPath]
          ? opts.selectPath
          : null
        : targets.find((p) => next[p]) || null;
    if (focus && next[focus]) applyLayoutToForm(focus, next[focus]);
    return next;
  };

  const mergePaths = (nextPaths) => {
    const list = (Array.isArray(nextPaths) ? nextPaths : [])
      .map((item) => String(item ?? '').trim())
      .filter(Boolean);
    if (list.length === 0) return;
    setPaths((current) => {
      const seen = new Set(current.map((item) => item.toLowerCase()));
      const merged = [...current];
      for (const item of list) {
        const key = item.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
      return merged;
    });
    setPreview(null);
    setLastResult(null);
  };

  const addPaths = async (rawPaths) => {
    const input = (Array.isArray(rawPaths) ? rawPaths : [])
      .map((item) => String(item ?? '').trim())
      .filter(Boolean);
    if (input.length === 0) return;
    setBusy(true);
    try {
      const { files, skipped, truncated } = await api('files.inspect', {
        paths: input,
        recursive: includeSub,
        exts: XLSX_EXTS,
      });
      const found = (Array.isArray(files) ? files.map((file) => String(file.path || '')).filter(Boolean) : []).filter(
        (p) => !isSkippedOutput(p),
      );
      const existing = new Set(paths.map((item) => item.toLowerCase()));
      const fresh = found.filter((item) => !existing.has(item.toLowerCase()));
      mergePaths(found);
      appendLog(`xlsx ${found.length}개 반영 (목록에 합침)`);
      if (fresh.length) {
        appendLog(`파일별 설정 인식 중… (${fresh.length}개)`);
        await inspectAllFiles(fresh, { selectPath: selected || fresh[0] });
      }
      const notes = [];
      if (found.length === 0) notes.push('추가할 Excel(.xlsx) 파일이 없습니다. (_정리완료·임시 파일 제외)');
      if (skipped > 0) notes.push(`지원하지 않는 항목 ${skipped}개는 제외했습니다.`);
      if (truncated) notes.push('파일이 너무 많아 일부만 가져왔습니다.');
      if (notes.length > 0) void dialog.alert({ title: TITLE, body: notes.join('\n') });
    } catch (err) {
      void dialog.alert({
        title: TITLE,
        body: err instanceof Error ? err.message : '파일을 읽지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const pickFiles = async () => {
    try {
      const result = await api('docNumber.pickFiles');
      if (result?.cancelled || !result?.paths?.length) return;
      await addPaths(result.paths);
    } catch (err) {
      void dialog.alert({
        title: TITLE,
        body: err instanceof Error ? err.message : '파일을 선택하지 못했습니다.',
      });
    }
  };

  const addFolder = async () => {
    try {
      const result = await api('docNumber.pickFolder');
      if (result?.cancelled || !result?.path) return;
      await addPaths([result.path]);
    } catch (err) {
      void dialog.alert({
        title: TITLE,
        body: err instanceof Error ? err.message : '폴더를 선택하지 못했습니다.',
      });
    }
  };

  const removeSelected = () => {
    if (!selected) return;
    const removed = selected;
    setFileLayouts((prev) => {
      const next = { ...prev };
      delete next[removed];
      return next;
    });
    setPaths((current) => {
      const next = current.filter((item) => item !== removed);
      const focus = next[0];
      if (focus && fileLayouts[focus]) applyLayoutToForm(focus, fileLayouts[focus]);
      else if (focus) void inspectFile(focus, { select: true });
      else {
        setSelected(null);
        setSheetNames([]);
        setSelectedSheets([]);
      }
      return next;
    });
    setPreview(null);
    setLastResult(null);
  };

  const clearList = () => {
    setPaths([]);
    setSelected(null);
    setFileLayouts({});
    setSheetNames([]);
    setSelectedSheets([]);
    setAllSheets(true);
    setPreview(null);
    setLastResult(null);
  };

  const clearAll = () => {
    clearList();
    setLogs([]);
  };

  const runPreview = async () => {
    if (!paths.length) {
      void dialog.alert({ title: '미리보기', body: '엑셀 파일을 먼저 선택해 주세요.' });
      return;
    }
    if (!allSheets && !selectedSheets.length) {
      void dialog.alert({ title: '미리보기', body: '처리할 시트를 하나 이상 선택해 주세요.' });
      return;
    }

    setBusy(true);
    try {
      let layouts = fileLayouts;
      const missing = paths.filter((p) => !layouts[p]);
      if (missing.length) {
        appendLog(`설정 없는 파일 인식 중… (${missing.length}개)`);
        const added = await inspectAllFiles(missing, { selectPath: selected || paths[0] });
        layouts = { ...fileLayouts, ...added };
      }

      const plans = buildPlans(paths, layouts);
      setBusy(false);

      const ok = await dialog.confirm({
        title: '파일별 설정 확인',
        body:
          `아래 설정으로 미리보기할까요?\n\n${formatPlansSummary(plans, layouts)}\n\n` +
          `형식·시트 선택은 공통이며, 열·헤더만 파일마다 다릅니다.\n` +
          `목록에서 파일을 고르면 그 파일 설정을 수정할 수 있습니다.`,
        confirmLabel: '미리보기',
      });
      if (!ok) return;

      setBusy(true);
      appendLog('미리보기 실행…');
      const result = await api('docNumber.preview', {
        paths,
        plans,
        options: buildSharedOptions(),
      });
      setPreview(result);
      setLastResult(null);
      appendLog(
        `미리보기: 검사 ${result.checkedCount} · 변경 ${result.changeCount} · 상속 수정 ${result.inheritedCount} · 경고 ${result.warningCount}`,
      );
    } catch (err) {
      appendLog(`미리보기 오류: ${err instanceof Error ? err.message : String(err)}`);
      void dialog.alert({
        title: '미리보기',
        body: err instanceof Error ? err.message : '미리보기에 실패했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const redetectLayouts = async () => {
    if (!paths.length) {
      void dialog.alert({ title: TITLE, body: '엑셀 파일을 먼저 선택해 주세요.' });
      return;
    }
    setBusy(true);
    try {
      appendLog('파일별 열·헤더 다시 인식…');
      await inspectAllFiles(paths, { selectPath: selected || paths[0] });
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const runApply = async () => {
    if (!paths.length) {
      void dialog.alert({ title: '정리', body: '엑셀 파일을 먼저 선택해 주세요.' });
      return;
    }
    if (!preview) {
      void dialog.alert({ title: '정리', body: '먼저 미리보기를 실행해 주세요.' });
      return;
    }

    const plans = buildPlans(paths, fileLayouts);
    const ok = await dialog.confirm({
      title: '정리 실행',
      body:
        `${paths.length}개 파일 · 변경 예정 ${preview.changeCount}셀 · 경고 ${preview.warningCount}건\n\n` +
        `${formatPlansSummary(plans)}\n\n` +
        `원본은 그대로 두고 옆에 _정리완료 / _확인필요 파일을 만듭니다.`,
      confirmLabel: '정리 실행',
    });
    if (!ok) return;

    setBusy(true);
    try {
      appendLog('정리 시작…');
      const result = await api('docNumber.apply', {
        paths,
        plans,
        options: buildSharedOptions(),
      });
      setLastResult(result);
      appendLog(`검사 ${result.checkedCount} · 수정 ${result.modifiedCount} · 확인 필요 ${result.warningCount}`);
      for (const item of result.results ?? []) {
        appendLog(`저장: ${item.outputPath}`);
        appendLog(`확인: ${item.logPath}`);
      }
      void dialog.alert({
        title: '변환 완료',
        body:
          `공문번호 및 날짜 정리가 완료되었습니다.\n\n` +
          `파일 ${result.results?.length ?? 0}개\n` +
          `검사 셀: ${result.checkedCount}개\n` +
          `수정 셀: ${result.modifiedCount}개\n` +
          `확인 필요: ${result.warningCount}개`,
      });
    } catch (err) {
      appendLog(`오류: ${err instanceof Error ? err.message : String(err)}`);
      void dialog.alert({
        title: '오류 발생',
        body: err instanceof Error ? err.message : '정리에 실패했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  /**
   * @param {Partial<{ dateStyleId: string, structureId: string, dateOnlyParen: boolean }>} next
   */
  const applyFormatUi = (next) => {
    const ui = {
      dateStyleId: next.dateStyleId ?? dateStyleId,
      structureId: next.structureId ?? structureId,
      dateOnlyParen: next.dateOnlyParen ?? dateOnlyParen,
    };
    if (next.dateStyleId != null) setDateStyleId(next.dateStyleId);
    if (next.structureId != null) setStructureId(next.structureId);
    if (next.dateOnlyParen != null) setDateOnlyParen(next.dateOnlyParen);

    const composed = composeFormat(ui);
    setOptions((prev) => ({
      ...prev,
      ...(ui.structureId === 'date-only' ? { orgColumn: '' } : {}),
      format: {
        ...prev.format,
        withDate: composed.withDate,
        withoutDate: composed.withoutDate,
        dateOnly: composed.dateOnly,
        multiJoin: composed.multiJoin,
      },
    }));
    if (ui.structureId === 'date-only') {
      setFileLayouts((prev) => {
        /** @type {Record<string, FileLayout>} */
        const next = {};
        for (const [key, layout] of Object.entries(prev)) {
          next[key] = { ...layout, orgColumn: '' };
        }
        return next;
      });
    }
    setPreview(null);
  };

  const toggleSheet = (name) => {
    setSelectedSheets((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
    setAllSheets(false);
    setPreview(null);
  };

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="m-0 text-xl font-semibold text-slate-900">{TITLE}</h1>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              파일 추가 → 열·형식 맞춤 → 미리보기 → 정리. 결과는 원본 옆{' '}
              <code className={codeClass}>_정리완료.xlsx</code> · <code className={codeClass}>_확인필요.txt</code>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone="slate">{paths.length}개 파일</Badge>
            {useOrg ? <Badge>기관열 사용</Badge> : <Badge tone="amber">기관열 미사용</Badge>}
            {preview ? (
              <Badge tone="green">미리보기 완료 · 변경 {preview.changeCount}</Badge>
            ) : (
              <Badge tone="slate">미리보기 전</Badge>
            )}
          </div>
        </header>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <Section
            title="1. 파일"
            description="xlsx만 지원합니다. 목록에 추가되며 _정리완료·임시 파일은 제외됩니다."
            actions={
              paths.length ? (
                <span className="text-xs tabular-nums text-slate-400">{paths.length}개</span>
              ) : null
            }
          >
            <InputDropZone
              disabled={busy}
              hint="파일·폴더를 이 영역으로 끌어다 놓으세요"
              emptyHint="놓으면 목록에 추가됩니다"
              onPaths={(next) => void addPaths(next)}
              onUnsupported={() =>
                void dialog.alert({
                  title: TITLE,
                  body: '파일 끌어놓기를 쓰려면 앱을 다시 시작해 주세요. (파일·폴더 추가 버튼은 바로 사용할 수 있습니다)',
                })
              }
            >
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnPrimaryClass} disabled={busy} onClick={() => void pickFiles()}>
                  파일 추가
                </button>
                <button type="button" className={btnClass} disabled={busy} onClick={() => void addFolder()}>
                  폴더 추가
                </button>
                <button type="button" className={btnClass} disabled={busy || !selected} onClick={removeSelected}>
                  선택 제거
                </button>
                <button type="button" className={btnClass} disabled={busy || !paths.length} onClick={clearList}>
                  목록 비우기
                </button>
              </div>

              <div className="mt-3 rounded-md border border-slate-200 bg-white px-3">
                <ToggleRow
                  label="하위 폴더 포함"
                  hint="폴더 추가·끌어다 놓기 시 하위 폴더의 Excel도 모읍니다."
                  checked={includeSub}
                  disabled={busy}
                  onChange={setIncludeSub}
                />
              </div>

              {paths.length > 0 ? (
                <ul className="mt-3 max-h-80 overflow-auto rounded-lg border border-slate-200 divide-y divide-slate-100 bg-white">
                  {paths.map((item, index) => {
                    const active = selected === item;
                    return (
                      <li key={item} className={active ? 'bg-app-accent/10' : ''}>
                        <button
                          type="button"
                          className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors ${
                            active ? 'text-slate-900' : 'text-slate-700 hover:bg-slate-50'
                          }`}
                          disabled={busy}
                          onClick={() => {
                            const layout = fileLayouts[item];
                            if (layout) applyLayoutToForm(item, layout);
                            else void inspectFile(item, { select: true });
                          }}
                          onDoubleClick={() => {
                            void api('docNumber.openPath', { path: item }).catch((err) => {
                              void dialog.alert({
                                title: TITLE,
                                body: err instanceof Error ? err.message : '파일을 열지 못했습니다.',
                              });
                            });
                          }}
                        >
                          <span className="w-6 shrink-0 text-xs tabular-nums text-slate-400">{index + 1}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium" title={item}>
                              {fileName(item)}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                              {fileLayouts[item]
                                ? formatLayoutLine(fileLayouts[item])
                                : '설정 인식 대기'}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-3 mb-0 rounded-md border border-dashed border-slate-200 bg-white/70 px-3 py-6 text-center text-sm text-slate-500">
                  아직 파일이 없습니다. 위에서 추가하거나 끌어다 놓으세요.
                </p>
              )}
            </InputDropZone>
          </Section>

          <div className="space-y-5">
            <Section
              title="2. 열 · 시트"
              description={
                structureId === 'date-only'
                  ? '날짜만 모드에서는 대상 열에서 날짜만 뽑습니다. 목록에서 고른 파일 기준이며, 미리보기·정리 전에 파일별 설정을 확인합니다.'
                  : '목록에서 고른 파일의 열·헤더입니다. 미리보기·정리 전에 파일별 설정을 확인합니다. 기관열을 비우면 공문 칸의 기관명(하이픈 앞)을 씁니다.'
              }
              actions={
                <button
                  type="button"
                  className={btnClass}
                  disabled={busy || !paths.length}
                  onClick={() => void redetectLayouts()}
                >
                  열·헤더 다시 인식
                </button>
              }
            >
              <div className="grid grid-cols-4 gap-3">
                <Field
                  label="기관열"
                  hint={structureId === 'date-only' ? '날짜만에서는 미사용' : '비우면 미사용'}
                >
                  <input
                    className={inputClass}
                    value={options.orgColumn}
                    placeholder="예: C 또는 3"
                    disabled={busy || structureId === 'date-only'}
                    onChange={(e) => patchOptions({ orgColumn: e.target.value })}
                  />
                </Field>
                <Field
                  label={structureId === 'date-only' ? '대상열' : '공문번호열'}
                  hint={structureId === 'date-only' ? '날짜·공문 칸' : '예: E 또는 5'}
                >
                  <input
                    className={inputClass}
                    value={options.docColumn}
                    placeholder="예: E 또는 5"
                    disabled={busy}
                    onChange={(e) => patchOptions({ docColumn: e.target.value })}
                  />
                </Field>
                <Field label="헤더 행 수" hint="파일에서 자동 인식 · 수정 가능">
                  <input
                    type="number"
                    min={0}
                    max={20}
                    className={inputClass}
                    value={options.headerRows}
                    disabled={busy}
                    onChange={(e) => patchOptions({ headerRows: Number(e.target.value) || 0 })}
                  />
                </Field>
                <div className="flex items-end">
                  <label
                    className={`flex w-full items-center gap-2 rounded-md border border-slate-200 px-3 py-2.5 text-sm ${
                      useOrg && structureId !== 'date-only'
                        ? 'bg-white text-slate-700'
                        : 'bg-slate-50 text-slate-400'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-app-accent"
                      checked={options.inheritOrg}
                      disabled={busy || !useOrg || structureId === 'date-only'}
                      onChange={(e) => patchOptions({ inheritOrg: e.target.checked })}
                    />
                    <span className="leading-snug">빈 기관열은 앞 행 상속</span>
                  </label>
                </div>
              </div>

              <div className="mt-4 border-t border-slate-100 pt-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="m-0 text-xs font-medium text-slate-600">처리할 시트</p>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 rounded border-slate-300 text-app-accent"
                      checked={allSheets}
                      disabled={busy || !sheetNames.length}
                      onChange={(e) => {
                        setAllSheets(e.target.checked);
                        if (e.target.checked) setSelectedSheets(sheetNames);
                        setPreview(null);
                      }}
                    />
                    모든 시트
                  </label>
                </div>
                {sheetNames.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {sheetNames.map((name) => {
                      const on = allSheets || selectedSheets.includes(name);
                      return (
                        <button
                          key={name}
                          type="button"
                          className={on ? chipOnClass : chipOffClass}
                          disabled={busy || allSheets}
                          onClick={() => toggleSheet(name)}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="m-0 text-xs text-slate-400">파일을 추가하면 시트 목록이 나타납니다.</p>
                )}
              </div>
            </Section>

            <Section
              title="3. 출력 형식"
              description="날짜 표기 × 번호 구성. 「날짜만」은 공문 문장·날짜 셀 모두에서 날짜만 정리합니다."
            >
              <p className="mb-2 mt-0 text-xs font-medium text-slate-600">날짜 표기</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {DATE_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    disabled={busy}
                    className={dateStyleId === style.id ? chipOnClass : chipOffClass}
                    onClick={() => applyFormatUi({ dateStyleId: style.id })}
                  >
                    <span className="block font-mono text-[11px] font-semibold">{style.label}</span>
                  </button>
                ))}
              </div>

              <p className="mb-2 mt-4 text-xs font-medium text-slate-600">번호 구성</p>
              <div className="grid grid-cols-2 gap-2">
                {STRUCTURES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busy}
                    className={structureId === item.id ? chipOnClass : chipOffClass}
                    onClick={() => applyFormatUi({ structureId: item.id })}
                  >
                    <span className="block font-semibold">{item.label}</span>
                    <span className="mt-0.5 block text-[10px] opacity-80">{item.hint}</span>
                  </button>
                ))}
              </div>

              <div className="mt-3 rounded-md border border-slate-200 bg-white px-3">
                <ToggleRow
                  label="날짜만 있을 때 괄호"
                  hint={
                    structureId === 'date-only'
                      ? '켜면 날짜 결과에 괄호를 붙입니다.'
                      : `켜면 날짜만 셀이 (${DATE_STYLES.find((s) => s.id === dateStyleId)?.label ?? ''}) 형태가 됩니다. 기관+번호는 공문 옆 날짜에 괄호가 기본입니다.`
                  }
                  checked={dateOnlyParen}
                  disabled={busy}
                  onChange={(checked) => applyFormatUi({ dateOnlyParen: checked })}
                />
              </div>

              <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-600">
                <p className="m-0 font-medium text-slate-700">예시</p>
                {structureId === 'date-only' ? (
                  <>
                    <p className="mt-1.5 mb-0">
                      <span className="text-slate-400">공문 문장 · </span>
                      <span className="font-mono break-all text-slate-500">
                        서울초-123(2026.11.02.)
                      </span>
                      <span className="text-slate-400"> → </span>
                      <span className="font-mono break-all text-slate-800">{samples.dateOnly}</span>
                    </p>
                    <p className="mt-1 mb-0">
                      <span className="text-slate-400">날짜 셀 · </span>
                      <span className="font-mono break-all text-slate-500">2026-11-02</span>
                      <span className="text-slate-400"> → </span>
                      <span className="font-mono break-all text-slate-800">{samples.dateOnly}</span>
                    </p>
                    <p className="mt-1 mb-0">
                      <span className="text-slate-400">날짜 없음 · </span>
                      <span className="font-mono break-all text-slate-500">서울초-123</span>
                      <span className="text-slate-400"> → </span>
                      <span className="font-mono break-all text-slate-800">(비움)</span>
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-1.5 mb-0">
                      <span className="text-slate-400">공문+날짜 · </span>
                      <span className="font-mono break-all text-slate-800">{samples.withDate}</span>
                    </p>
                    <p className="mt-1 mb-0">
                      <span className="text-slate-400">공문만 · </span>
                      <span className="font-mono break-all">{samples.withoutDate}</span>
                    </p>
                    <p className="mt-1 mb-0">
                      <span className="text-slate-400">날짜만 셀 · </span>
                      <span className="font-mono break-all">{samples.dateOnly}</span>
                    </p>
                  </>
                )}
              </div>

              <div className="mt-4 flex flex-col gap-0 border-t border-slate-100 pt-3">
                <div className="border-b border-slate-100">
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 py-2.5 text-left text-xs font-medium text-slate-600 hover:text-slate-900"
                    onClick={() => setShowCustomFormat((v) => !v)}
                    aria-expanded={showCustomFormat}
                  >
                    <span className="w-3 shrink-0 text-slate-400" aria-hidden="true">
                      {showCustomFormat ? '▾' : '▸'}
                    </span>
                    <span>템플릿 직접 편집</span>
                  </button>
                  {showCustomFormat ? (
                    <div className="grid gap-3 pb-3">
                      <Field label="날짜 있음" hint="토큰: {org} {num} {date} {yyyy} {m} {d} {mm} {dd}">
                        <input
                          className={`${inputClass} font-mono text-[13px]`}
                          value={options.format.withDate}
                          disabled={busy}
                          onChange={(e) => patchFormat({ withDate: e.target.value })}
                        />
                      </Field>
                      <Field label="날짜 없음">
                        <input
                          className={`${inputClass} font-mono text-[13px]`}
                          value={options.format.withoutDate}
                          disabled={busy}
                          onChange={(e) => patchFormat({ withoutDate: e.target.value })}
                        />
                      </Field>
                      <Field label="날짜만">
                        <input
                          className={`${inputClass} font-mono text-[13px]`}
                          value={options.format.dateOnly}
                          disabled={busy}
                          onChange={(e) => patchFormat({ dateOnly: e.target.value })}
                        />
                      </Field>
                      <Field label="복수 구분" hint={`줄바꿈은 \\n`}>
                        <input
                          className={`${inputClass} font-mono`}
                          value={options.format.multiJoin === '\n' ? '\\n' : options.format.multiJoin}
                          disabled={busy}
                          onChange={(e) => {
                            const raw = e.target.value;
                            patchFormat({ multiJoin: raw === '\\n' ? '\n' : raw });
                          }}
                        />
                      </Field>
                    </div>
                  ) : null}
                </div>

                <div>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 py-2.5 text-left text-xs font-medium text-slate-600 hover:text-slate-900"
                    onClick={() => setShowAdvanced((v) => !v)}
                    aria-expanded={showAdvanced}
                  >
                    <span className="w-3 shrink-0 text-slate-400" aria-hidden="true">
                      {showAdvanced ? '▾' : '▸'}
                    </span>
                    <span>경고 규칙 (연도·날짜 없음)</span>
                  </button>
                  {showAdvanced ? (
                    <div className="grid gap-3 pb-1 sm:grid-cols-2">
                      <Field label="연도 규칙">
                        <select
                          className={selectClass}
                          value={options.yearRule}
                          disabled={busy}
                          onChange={(e) => patchOptions({ yearRule: e.target.value })}
                        >
                          <option value="warnIfNotCurrent">올해가 아니면 경고</option>
                          <option value="warnIfOutside">범위 밖이면 경고</option>
                          <option value="off">연도 경고 없음</option>
                        </select>
                      </Field>
                      <Field
                        label="날짜 없음"
                        hint={structureId === 'date-only' ? '날짜만 모드에서는 항상 비움' : undefined}
                      >
                        <select
                          className={selectClass}
                          value={structureId === 'date-only' ? 'blank' : options.missingDate}
                          disabled={busy || structureId === 'date-only'}
                          onChange={(e) => patchOptions({ missingDate: e.target.value })}
                        >
                          {structureId === 'date-only' ? (
                            <option value="blank">비움 + 경고</option>
                          ) : (
                            <>
                              <option value="warn">번호만 변환 + 경고</option>
                              <option value="errorKeep">원본 유지 + 경고</option>
                            </>
                          )}
                        </select>
                      </Field>
                      <Field label="연도 최소">
                        <input
                          type="number"
                          className={inputClass}
                          value={options.yearMin ?? ''}
                          disabled={busy || options.yearRule !== 'warnIfOutside'}
                          onChange={(e) => patchOptions({ yearMin: Number(e.target.value) || null })}
                        />
                      </Field>
                      <Field label="연도 최대">
                        <input
                          type="number"
                          className={inputClass}
                          value={options.yearMax ?? ''}
                          disabled={busy || options.yearRule !== 'warnIfOutside'}
                          onChange={(e) => patchOptions({ yearMax: Number(e.target.value) || null })}
                        />
                      </Field>
                    </div>
                  ) : null}
                </div>
              </div>
            </Section>
          </div>
        </div>

        <Section
          title="4. 미리보기 · 결과"
          description="미리보기로 변경·경고를 확인한 뒤 정리 실행하세요."
          actions={
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimaryClass}
                disabled={busy || !paths.length}
                onClick={() => void runPreview()}
              >
                {busy ? '처리 중…' : '미리보기'}
              </button>
              <button type="button" className={btnClass} disabled={busy || !preview} onClick={() => void runApply()}>
                정리 실행
              </button>
              <button type="button" className={btnClass} disabled={busy} onClick={clearAll}>
                초기화
              </button>
            </div>
          }
        >
          {preview ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Badge tone="slate">검사 {preview.checkedCount}</Badge>
                <Badge tone="green">변경 {preview.changeCount}</Badge>
                <Badge tone="slate">상속 수정 {preview.inheritedCount}</Badge>
                <Badge tone={preview.warningCount ? 'amber' : 'slate'}>경고 {preview.warningCount}</Badge>
                {preview.sampleTruncated ? <Badge tone="amber">표는 일부만 표시</Badge> : null}
              </div>

              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[40rem] border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">파일</th>
                      <th className="px-3 py-2 font-semibold">시트</th>
                      <th className="px-3 py-2 font-semibold">행</th>
                      {useOrg ? <th className="px-3 py-2 font-semibold">기관</th> : null}
                      <th className="px-3 py-2 font-semibold">원본</th>
                      <th className="px-3 py-2 font-semibold">변환</th>
                      <th className="px-3 py-2 font-semibold">사유</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(preview.sample ?? []).length === 0 ? (
                      <tr>
                        <td
                          colSpan={useOrg ? 7 : 6}
                          className="px-3 py-8 text-center text-slate-400"
                        >
                          변경·경고 항목이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      preview.sample.map((row, idx) => (
                        <tr
                          key={`${row.file}-${row.sheet}-${row.row}-${idx}`}
                          className="border-t border-slate-100 align-top odd:bg-white even:bg-slate-50/40"
                        >
                          <td className="px-3 py-2 text-slate-500">{row.file}</td>
                          <td className="px-3 py-2">{row.sheet}</td>
                          <td className="px-3 py-2 tabular-nums">{row.row}</td>
                          {useOrg ? <td className="px-3 py-2">{row.org || '-'}</td> : null}
                          <td className="max-w-[14rem] whitespace-pre-wrap break-all px-3 py-2 text-slate-600">
                            {row.original}
                          </td>
                          <td
                            className={`max-w-[14rem] whitespace-pre-wrap break-all px-3 py-2 ${
                              row.willChange ? 'font-medium text-emerald-700' : 'text-slate-600'
                            }`}
                          >
                            {row.converted}
                          </td>
                          <td className="max-w-[11rem] whitespace-pre-wrap px-3 py-2 text-amber-700">
                            {(row.warnings ?? []).join(', ') || (row.willChange ? '변경' : '')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
              옵션을 맞춘 뒤 <strong className="font-medium text-slate-700">미리보기</strong>를 실행하면
              변경 목록이 여기에 표시되고, 정리 실행이 활성화됩니다.
            </div>
          )}

          {lastResult?.results?.length ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <Badge tone="green">저장 완료 · {lastResult.results.length}파일</Badge>
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void api('docNumber.reveal', { path: lastResult.results[0].outputPath })}
              >
                결과 파일 위치
              </button>
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void api('docNumber.openPath', { path: lastResult.results[0].logPath })}
              >
                확인 목록 열기
              </button>
            </div>
          ) : null}
        </Section>

        <div ref={logSectionRef}>
          <Section title="로그">
            <pre
              ref={logRef}
              className="m-0 max-h-44 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700"
            >
              {logs.length ? logs.join('\n') : '아직 로그가 없습니다.'}
            </pre>
          </Section>
        </div>
      </div>
    </div>
  );
}
