import { useEffect, useMemo, useState } from 'react';
import { api, getNative } from '@app/lib/apiClient.js';
import { useDialog } from '@app/context/DialogContext.jsx';
import { useReportJobRunning } from '@app/context/JobActivityContext.jsx';
import { useJobProgressScroll } from '@app/hooks/useJobProgressScroll.js';
import { Section, btnClass, btnPrimaryClass, codeClass, inputClass } from '@app/components/settings/ui.jsx';

const folderBtnClass = `${btnClass} w-[7.75rem] justify-center`;

/** @param {string} inputPath */
function defaultOutputUnderInput(inputPath) {
  const base = String(inputPath).replace(/[/\\]+$/, '');
  const sep = base.includes('\\') ? '\\' : '/';
  return `${base}${sep}output`;
}

/**
 * @param {{ order: number, keyword: string, label?: string }[]} list
 */
function formatSubmitterText(list) {
  return list
    .map((s) => `${s.order}\t${s.keyword}${s.label && s.label !== s.keyword ? `\t${s.label}` : ''}`)
    .join('\n');
}

/**
 * 활동보고서 연번 변경 · 지원건수 수합 · HWP 병합.
 * @param {{ featureId?: string }} props
 */
export default function ReportMergePage({ featureId = 'report-merge' }) {
  const dialog = useDialog();
  const [folder, setFolder] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [fileCount, setFileCount] = useState(0);
  const [files, setFiles] = useState(/** @type {string[]} */ ([]));
  const [doRename, setDoRename] = useState(true);
  const [doExcel, setDoExcel] = useState(true);
  const [doMerge, setDoMerge] = useState(true);
  const [mergeInfo, setMergeInfo] = useState(/** @type {{ available: boolean, detail: string } | null} */ (null));
  const [submitters, setSubmitters] = useState(
    /** @type {{ order: number, keyword: string, label?: string }[]} */ ([]),
  );
  const [submitterText, setSubmitterText] = useState('');
  const [submitterFileName, setSubmitterFileName] = useState('');
  const [submitterDropOver, setSubmitterDropOver] = useState(false);
  const [showSubmitters, setShowSubmitters] = useState(false);
  const [presets, setPresets] = useState(
    /** @type {{ id: string, name: string, count: number, updatedAt: number }[]} */ ([]),
  );
  const [activePresetId, setActivePresetId] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [presetNameInput, setPresetNameInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [logs, setLogs] = useState(/** @type {string[]} */ ([]));
  const [result, setResult] = useState(/** @type {any} */ (null));

  useReportJobRunning(featureId, busy, '나이스 현장지원단 보고서 작성 처리 중');

  const { sectionRef: logSectionRef, logRef } = useJobProgressScroll({
    active: logs.length > 0 || busy,
    followKey: logs.length,
  });

  const appendLog = (msg) => {
    const t = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, `[${t}] ${msg}`]);
  };

  /**
   * @param {{ id: string, name: string, count: number, updatedAt: number }[]} list
   * @param {string | null | undefined} activeId
   */
  const applyPresetMeta = (list, activeId) => {
    setPresets(list ?? []);
    const active = activeId || '';
    setActivePresetId(active);
    setSelectedPresetId(active || list?.[0]?.id || '');
    const activePreset = (list ?? []).find((p) => p.id === active);
    if (activePreset) setPresetNameInput(activePreset.name);
  };

  const loadMeta = async () => {
    try {
      const meta = await api('reportMerge.meta');
      setSubmitters(meta.submitters ?? []);
      setSubmitterText(formatSubmitterText(meta.submitters ?? []));
      setMergeInfo(meta.merge ?? null);
      applyPresetMeta(meta.presets ?? [], meta.activePresetId);
    } catch (err) {
      appendLog(`설정 로드 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  useEffect(() => {
    void loadMeta();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canRun = useMemo(() => folder && (doRename || doExcel || doMerge) && !busy, [folder, doRename, doExcel, doMerge, busy]);

  const pickFolder = async () => {
    try {
      const picked = await api('reportMerge.pickFolder', { purpose: 'input' });
      if (picked?.cancelled || !picked?.path) return;
      setFolder(picked.path);
      const out = defaultOutputUnderInput(picked.path);
      setOutputDir(out);
      setBusy(true);
      const scanned = await api('reportMerge.scan', { folder: picked.path });
      setFiles(scanned.files ?? []);
      setFileCount(scanned.fileCount ?? 0);
      appendLog(`입력 폴더: ${picked.path} · 보고서 ${scanned.fileCount ?? 0}개`);
      appendLog(`출력 폴더(기본): ${out}`);
    } catch (err) {
      void dialog.alert({
        title: '폴더 선택',
        body: err instanceof Error ? err.message : '폴더를 불러오지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const pickOutput = async () => {
    try {
      const picked = await api('reportMerge.pickFolder', { purpose: 'output' });
      if (picked?.cancelled || !picked?.path) return;
      setOutputDir(picked.path);
      appendLog(`출력 폴더: ${picked.path}`);
    } catch (err) {
      void dialog.alert({
        title: '출력 폴더',
        body: err instanceof Error ? err.message : '폴더를 선택하지 못했습니다.',
      });
    }
  };

  const parseSubmitterText = (text) => {
    /** @type {{ order: number, keyword: string, label?: string }[]} */
    const list = [];
    for (const line of String(text).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      let parts = trimmed.split(/[\t,|]/).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) parts = trimmed.split(/\s+/).filter(Boolean);
      if (parts.length < 2) continue;
      const order = Number(parts[0]);
      const keyword = parts[1];
      const label = parts[2] || keyword;
      if (!Number.isInteger(order) || order < 1 || !keyword) continue;
      list.push({ order, keyword, label });
    }
    return list;
  };

  /**
   * @param {{ order: number, keyword: string, label?: string }[]} list
   */
  const persistSubmitters = async (list) => {
    const saved = await api('reportMerge.saveSubmitters', { submitters: list });
    setSubmitters(saved.submitters ?? list);
    return saved.submitters ?? list;
  };

  /**
   * @param {{ text?: string, name?: string, path?: string, submitters?: { order: number, keyword: string, label?: string }[] }} loaded
   */
  const applyLoadedSubmitterTxt = async (loaded) => {
    const list = loaded.submitters?.length ? loaded.submitters : parseSubmitterText(loaded.text || '');
    if (!list.length) {
      void dialog.alert({
        title: '제출자 목록',
        body: 'txt에서 연번·키워드를 읽지 못했습니다. 예: 11\\t홍길동 또는 11 홍길동',
      });
      return;
    }
    const text = loaded.text?.trim()
      ? loaded.text.replace(/^\uFEFF/, '')
      : formatSubmitterText(list);
    setSubmitterText(text);
    setSubmitterFileName(loaded.name || loaded.path || 'submitters.txt');
    try {
      await persistSubmitters(list);
      appendLog(`제출자 가져오기: ${loaded.name || loaded.path || ''} · ${list.length}명`);
    } catch (err) {
      setSubmitters(list);
      void dialog.alert({
        title: '제출자 목록',
        body: err instanceof Error ? err.message : '가져온 목록 저장에 실패했습니다.',
      });
    }
  };

  const pickSubmitterTxt = async () => {
    try {
      const loaded = await api('reportMerge.pickSubmitterTxt');
      if (loaded?.cancelled) return;
      await applyLoadedSubmitterTxt(loaded);
    } catch (err) {
      void dialog.alert({
        title: '가져오기',
        body: err instanceof Error ? err.message : '파일을 불러오지 못했습니다.',
      });
    }
  };

  const refreshPresets = async () => {
    const listed = await api('reportMerge.listPresets');
    applyPresetMeta(listed.presets ?? [], listed.activeId);
  };

  const loadSelectedPreset = async () => {
    if (!selectedPresetId) {
      void dialog.alert({ title: '프리셋', body: '불러올 프리셋을 선택해 주세요.' });
      return;
    }
    try {
      const loaded = await api('reportMerge.loadPreset', { id: selectedPresetId });
      const list = loaded.submitters ?? [];
      setSubmitters(list);
      setSubmitterText(formatSubmitterText(list));
      setSubmitterFileName('');
      setActivePresetId(loaded.preset?.id || selectedPresetId);
      if (loaded.preset?.name) setPresetNameInput(loaded.preset.name);
      await refreshPresets();
      appendLog(`프리셋 불러옴: ${loaded.preset?.name || ''} · ${list.length}명`);
    } catch (err) {
      void dialog.alert({
        title: '프리셋',
        body: err instanceof Error ? err.message : '프리셋을 불러오지 못했습니다.',
      });
    }
  };

  const saveCurrentAsPreset = async () => {
    const name = presetNameInput.trim();
    if (!name) {
      void dialog.alert({ title: '프리셋', body: '프리셋 이름을 입력해 주세요.' });
      return;
    }
    const list = parseSubmitterText(submitterText);
    if (!list.length) {
      void dialog.alert({ title: '프리셋', body: '저장할 제출자 목록이 비어 있습니다.' });
      return;
    }
    try {
      const same = presets.find((p) => p.name === name);
      if (same) {
        const ok = await dialog.confirm({
          title: '프리셋 덮어쓰기',
          body: `"${name}" 프리셋이 이미 있습니다. 덮어쓸까요?`,
        });
        if (!ok) return;
      }
      const saved = await api('reportMerge.savePreset', {
        name,
        submitters: list,
        overwriteId: same?.id || activePresetId || undefined,
      });
      setSubmitters(saved.submitters ?? list);
      setSubmitterText(formatSubmitterText(saved.submitters ?? list));
      setActivePresetId(saved.preset?.id || '');
      setSelectedPresetId(saved.preset?.id || '');
      await refreshPresets();
      appendLog(`프리셋 저장: ${saved.preset?.name || name} · ${(saved.submitters ?? list).length}명`);
    } catch (err) {
      void dialog.alert({
        title: '프리셋',
        body: err instanceof Error ? err.message : '프리셋 저장에 실패했습니다.',
      });
    }
  };

  const deleteSelectedPreset = async () => {
    if (!selectedPresetId) {
      void dialog.alert({ title: '프리셋', body: '삭제할 프리셋을 선택해 주세요.' });
      return;
    }
    const target = presets.find((p) => p.id === selectedPresetId);
    const ok = await dialog.confirm({
      title: '프리셋 삭제',
      body: `"${target?.name || '선택한 프리셋'}"을(를) 삭제할까요?`,
      confirmVariant: 'danger',
    });
    if (!ok) return;
    try {
      const listed = await api('reportMerge.deletePreset', { id: selectedPresetId });
      applyPresetMeta(listed.presets ?? [], listed.activeId);
      appendLog(`프리셋 삭제: ${target?.name || selectedPresetId}`);
    } catch (err) {
      void dialog.alert({
        title: '프리셋',
        body: err instanceof Error ? err.message : '프리셋 삭제에 실패했습니다.',
      });
    }
  };

  const exportSubmitterTxt = async () => {
    try {
      const list = parseSubmitterText(submitterText);
      const text = list.length ? formatSubmitterText(list) : submitterText;
      if (!String(text).trim()) {
        void dialog.alert({ title: '내보내기', body: '내보낼 제출자 목록이 비어 있습니다.' });
        return;
      }
      if (list.length) {
        await persistSubmitters(list);
        setSubmitterText(formatSubmitterText(list));
      }
      const saved = await api('reportMerge.exportSubmitterTxt', { text });
      if (saved?.cancelled) return;
      setSubmitterFileName(saved.name || '');
      appendLog(`제출자 내보내기: ${saved.path || saved.name || ''}`);
    } catch (err) {
      void dialog.alert({
        title: '내보내기',
        body: err instanceof Error ? err.message : '내보내기에 실패했습니다.',
      });
    }
  };

  const persistSubmitterTextOnBlur = async () => {
    const list = parseSubmitterText(submitterText);
    if (!list.length) return;
    try {
      await persistSubmitters(list);
    } catch {
      // 편집 중 자동 저장 실패는 실행 시 다시 파싱하므로 조용히 무시
    }
  };

  /**
   * @param {FileList | null | undefined} fileList
   */
  const takeSubmitterTxtFiles = async (fileList) => {
    const file = fileList?.[0];
    if (!file) return;
    const name = file.name || '';
    if (name && !/\.txt$/i.test(name)) {
      void dialog.alert({ title: '제출자 txt', body: 'txt 파일만 불러올 수 있습니다.' });
      return;
    }
    try {
      const native = getNative();
      const filePath = native?.getPathForFile?.(file) || file.path || '';
      if (filePath) {
        const loaded = await api('reportMerge.loadSubmitterTxt', { path: filePath });
        await applyLoadedSubmitterTxt(loaded);
        return;
      }
      const text = await file.text();
      await applyLoadedSubmitterTxt({ text, name: name || 'submitters.txt' });
    } catch (err) {
      void dialog.alert({
        title: '가져오기',
        body: err instanceof Error ? err.message : '파일을 불러오지 못했습니다.',
      });
    }
  };

  const run = async () => {
    if (!canRun) return;
    if (doMerge && mergeInfo && !mergeInfo.available) {
      const ok = await dialog.confirm({
        title: '한글 병합',
        body: `${mergeInfo.detail}\n\n병합 없이 연번·엑셀만 진행할까요?`,
      });
      if (!ok) return;
    }
    setBusy(true);
    setProgress(0);
    setProgressMessage('시작…');
    setResult(null);
    try {
      const list = showSubmitters ? parseSubmitterText(submitterText) : submitters;
      const started = await api('reportMerge.start', {
        folder,
        outputDir: outputDir || undefined,
        doRename,
        doExcel,
        doMerge: doMerge && !(mergeInfo && !mergeInfo.available),
        submitters: list,
      });
      const jobId = started.jobId;
      let seenLogs = 0;
      /** @type {any} */
      let job = null;
      while (true) {
        job = await api('reportMerge.job', { jobId });
        setProgress(job.progress ?? 0);
        setProgressMessage(job.message || '');
        if (Array.isArray(job.logs) && job.logs.length > seenLogs) {
          const fresh = job.logs.slice(seenLogs);
          seenLogs = job.logs.length;
          const stamp = new Date().toLocaleTimeString();
          setLogs((prev) => [...prev, ...fresh.map((line) => `[${stamp}] ${line}`)]);
        }
        if (job.state === 'done' || job.state === 'error') break;
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
      if (job.state === 'error') {
        throw new Error(job.error || '작업 실패');
      }
      setResult(job.result);
      if (folder) {
        const scanned = await api('reportMerge.scan', { folder });
        setFiles(scanned.files ?? []);
        setFileCount(scanned.fileCount ?? 0);
      }
    } catch (err) {
      appendLog(`오류: ${err instanceof Error ? err.message : String(err)}`);
      void dialog.alert({
        title: '실행',
        body: err instanceof Error ? err.message : '작업에 실패했습니다.',
      });
    } finally {
      setBusy(false);
      setProgressMessage('');
    }
  };

  const statusTone = (status) => {
    if (status === 'ok' || status === '일치') return 'text-emerald-700';
    if (status === 'partial' || status === '부분추출') return 'text-amber-700';
    return 'text-rose-700';
  };

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="mx-auto max-w-4xl space-y-5">
        <header>
          <h1 className="m-0 text-xl font-semibold text-slate-900">나이스 현장지원단 보고서 작성</h1>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            제출 HWP/HWPX를 연번 파일명으로 맞추고, 지원건수를 엑셀로 수합·대조하며, (선택) 하나의 한글로 병합합니다.
            옛 통계표 서식은 열 별칭·합계 대조로 최대한 흡수합니다. 병합은 한글(HWP)만 있으면 되며 Python 등 별도 설치는 필요 없습니다.
          </p>
        </header>

        <Section title="1. 폴더" description="보고서(.hwp / .hwpx)가 있는 폴더를 선택합니다.">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`min-h-10 min-w-0 flex-1 rounded-md border border-dashed px-3 py-2 text-sm break-all ${
                  folder ? 'border-slate-300 bg-white text-slate-800' : 'border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {folder || '보고서 폴더 미선택'}
              </div>
              <button type="button" className={folderBtnClass} disabled={busy} onClick={() => void pickFolder()}>
                입력 폴더 선택
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`min-h-10 min-w-0 flex-1 rounded-md border border-dashed px-3 py-2 text-sm break-all ${
                  outputDir ? 'border-slate-300 bg-white text-slate-800' : 'border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {outputDir || '출력 폴더 미선택'}
              </div>
              <button type="button" className={folderBtnClass} disabled={busy} onClick={() => void pickOutput()}>
                출력 폴더 선택
              </button>
            </div>
            <p className="m-0 text-xs text-slate-400">
              {fileCount ? `감지된 보고서 ${fileCount}개` : '폴더를 선택하면 파일 목록을 표시합니다.'}
              {files.length ? ` · 예: ${files.slice(0, 3).join(', ')}${files.length > 3 ? '…' : ''}` : ''}
            </p>
          </div>
        </Section>

        <Section
          title="2. 작업 옵션"
          description="연번 변경은 제출자 키워드(긴 이름 우선)로 매칭합니다. 동명이인은 전체 이름을 키워드로 넣으세요."
        >
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={doRename} disabled={busy} onChange={(e) => setDoRename(e.target.checked)} />
              연번 파일명 변경 <span className="text-slate-400">(01_이름…)</span>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={doExcel} disabled={busy} onChange={(e) => setDoExcel(e.target.checked)} />
              지원건수 엑셀 수합 · 소계/합계 · 한글 계 대조
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={doMerge}
                disabled={busy}
                onChange={(e) => setDoMerge(e.target.checked)}
              />
              한글 파일 하나로 병합
              <span className="text-xs text-slate-400">
                {mergeInfo
                  ? mergeInfo.available
                    ? '(한글 COM 준비됨)'
                    : '(한글 프로그램 필요)'
                  : ''}
              </span>
            </label>
            {mergeInfo && !mergeInfo.available ? (
              <p className="m-0 text-xs text-amber-700">{mergeInfo.detail}</p>
            ) : null}

            <div className="pt-1">
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => setShowSubmitters((v) => !v)}
              >
                {showSubmitters ? '제출자 목록 닫기' : `제출자 목록 편집 (${submitters.length}명)`}
              </button>
            </div>
            {showSubmitters ? (
              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
                <p className="m-0 text-xs text-slate-500">
                  한 줄에 <code className={codeClass}>연번[TAB]키워드</code> 또는{' '}
                  <code className={codeClass}>연번 키워드</code> (선택: 표시명). 예:{' '}
                  <code className={codeClass}>11&#9;홍길동</code>
                  {submitterFileName ? (
                    <>
                      {' '}
                      · 불러온 파일: <code className={codeClass}>{submitterFileName}</code>
                    </>
                  ) : null}
                  {activePresetId ? (
                    <>
                      {' '}
                      · 활성 프리셋:{' '}
                      <code className={codeClass}>
                        {presets.find((p) => p.id === activePresetId)?.name || activePresetId}
                      </code>
                    </>
                  ) : null}
                </p>

                <div className="space-y-2 rounded-md border border-slate-200 bg-white p-3">
                  <div className="text-xs font-semibold text-slate-700">프리셋</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className={`${inputClass} max-w-full sm:max-w-xs`}
                      disabled={busy || !presets.length}
                      value={selectedPresetId}
                      onChange={(e) => {
                        setSelectedPresetId(e.target.value);
                        const picked = presets.find((p) => p.id === e.target.value);
                        if (picked) setPresetNameInput(picked.name);
                      }}
                    >
                      {!presets.length ? <option value="">저장된 프리셋 없음</option> : null}
                      {presets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.count}명)
                        </option>
                      ))}
                    </select>
                    <button type="button" className={btnClass} disabled={busy || !presets.length} onClick={() => void loadSelectedPreset()}>
                      불러오기
                    </button>
                    <button
                      type="button"
                      className={btnClass}
                      disabled={busy || !presets.length}
                      onClick={() => void deleteSelectedPreset()}
                    >
                      삭제
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={`${inputClass} min-w-[12rem] flex-1`}
                      disabled={busy}
                      value={presetNameInput}
                      onChange={(e) => setPresetNameInput(e.target.value)}
                      placeholder="프리셋 이름 (예: 2026년 10월)"
                    />
                    <button type="button" className={btnPrimaryClass} disabled={busy} onClick={() => void saveCurrentAsPreset()}>
                      프리셋 저장
                    </button>
                  </div>
                </div>

                <div
                  className={`rounded-md border border-dashed p-2 transition ${
                    submitterDropOver
                      ? 'border-app-accent bg-app-accentSoft/40'
                      : 'border-transparent'
                  }`}
                  onDragEnter={(event) => {
                    event.preventDefault();
                    setSubmitterDropOver(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                    setSubmitterDropOver(true);
                  }}
                  onDragLeave={() => setSubmitterDropOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setSubmitterDropOver(false);
                    void takeSubmitterTxtFiles(event.dataTransfer.files);
                  }}
                >
                  <textarea
                    className={`${inputClass} min-h-[10rem] font-mono text-xs`}
                    value={submitterText}
                    disabled={busy}
                    onChange={(e) => setSubmitterText(e.target.value)}
                    onBlur={() => void persistSubmitterTextOnBlur()}
                    spellCheck={false}
                    placeholder={'11\t홍길동\n12\t김철수\n\n또는 txt 파일을 여기에 놓으세요'}
                  />
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    txt 드래그 앤 드롭 · 가져오기/내보내기 · 프리셋으로 저장·불러오기
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnClass} disabled={busy} onClick={() => void pickSubmitterTxt()}>
                    가져오기
                  </button>
                  <button type="button" className={btnClass} disabled={busy} onClick={() => void exportSubmitterTxt()}>
                    내보내기
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </Section>

        <Section title="3. 실행">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimaryClass} disabled={!canRun} onClick={() => void run()}>
              {busy ? '처리 중…' : '실행'}
            </button>
            {result?.excelPath ? (
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void api('reportMerge.reveal', { path: result.excelPath })}
              >
                엑셀 위치 열기
              </button>
            ) : null}
            {result?.mergePath ? (
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void api('reportMerge.reveal', { path: result.mergePath })}
              >
                병합본 위치 열기
              </button>
            ) : null}
          </div>
          {busy || progress > 0 ? (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-slate-500">
                <span>{progressMessage || '진행'}</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-app-accent transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : null}
        </Section>

        {result?.extracts?.length ? (
          <Section title="추출·대조 요약">
            <div className="mb-3 flex flex-wrap gap-3 text-xs text-slate-600">
              {Object.entries(result.counts || {}).map(([k, v]) => (
                <span key={k}>
                  {k}: <strong className={statusTone(k)}>{String(v)}</strong>
                </span>
              ))}
            </div>
            <div className="overflow-auto rounded-md border border-slate-200">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="px-3 py-2">파일</th>
                    <th className="px-3 py-2">학교·성명</th>
                    <th className="px-3 py-2">합/계</th>
                    <th className="px-3 py-2">결과</th>
                  </tr>
                </thead>
                <tbody>
                  {result.extracts.map((row) => (
                    <tr key={row.fileName} className="border-t border-slate-100">
                      <td className="px-3 py-2 text-slate-700">{row.fileName}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {row.school || '-'} · {row.name || '-'}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-700">
                        {row.mappedSum}
                        {row.docTotal != null ? ` / ${row.docTotal}` : ''}
                      </td>
                      <td className={`px-3 py-2 font-medium ${statusTone(row.status)}`}>
                        {row.status}
                        {row.note ? <span className="mt-0.5 block text-xs font-normal text-slate-400">{row.note}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        ) : null}

        <div ref={logSectionRef}>
          <Section title="로그">
            <pre
              ref={logRef}
              className="m-0 max-h-56 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700"
            >
              {logs.length ? logs.join('\n') : '아직 로그가 없습니다.'}
            </pre>
          </Section>
        </div>
      </div>
    </div>
  );
}
