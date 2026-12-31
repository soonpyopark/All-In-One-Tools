import { useMemo, useState } from 'react';
import { api } from '@app/lib/apiClient.js';
import { useDialog } from '@app/context/DialogContext.jsx';
import { useJobProgressScroll } from '@app/hooks/useJobProgressScroll.js';
import { Section, btnClass, btnPrimaryClass, codeClass } from '@app/components/settings/ui.jsx';

/** 입력/출력 폴더 선택 버튼 공통 너비 (가장 긴 ‘출력 폴더 선택’ 기준). */
const folderBtnClass = `${btnClass} w-[7.75rem] justify-center`;

/** @param {string} inputPath */
function defaultOutputUnderInput(inputPath) {
  const base = String(inputPath).replace(/[/\\]+$/, '');
  const sep = base.includes('\\') ? '\\' : '/';
  return `${base}${sep}output`;
}

/**
 * NEIS ID · 권한 점검표 생성.
 * 원본: NEIS ID & Permission Check 프로젝트.
 *
 * @param {{ featureId?: string }} props
 */
export default function NeisPermissionPage() {
  const dialog = useDialog();
  const [inputDir, setInputDir] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [pickedFiles, setPickedFiles] = useState(/** @type {string[]} */ ([]));
  const [pairs, setPairs] = useState(
    /** @type {{ key: string, dept: string, status: string, note: string, userName: string | null, permName: string | null }[]} */ ([]),
  );
  const [fileCount, setFileCount] = useState(0);
  const [logs, setLogs] = useState(/** @type {string[]} */ ([]));
  const [busy, setBusy] = useState(false);
  const [lastOutputs, setLastOutputs] = useState(/** @type {string[]} */ ([]));

  const runnable = useMemo(
    () => pairs.filter((pair) => pair.userName || pair.permName),
    [pairs],
  );
  const completeCount = useMemo(
    () => pairs.filter((pair) => pair.userName && pair.permName).length,
    [pairs],
  );

  /** 로그가 늘면 따라가고, 사용자가 위로 올리면 멈춤 */
  const { sectionRef: logSectionRef, logRef } = useJobProgressScroll({
    active: logs.length > 0,
    followKey: logs.length,
  });

  const appendLog = (msg) => {
    const t = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, `[${t}] ${msg}`]);
  };

  const pickInputDir = async () => {
    try {
      const result = await api('neis.pickFolder', { purpose: 'input' });
      if (result?.cancelled || !result?.path) return;
      setInputDir(result.path);
      const out = defaultOutputUnderInput(result.path);
      setOutputDir(out);
      setPickedFiles([]);
      setBusy(true);
      const scanned = await api('neis.scanDir', { inputDir: result.path });
      setPairs(scanned.pairs ?? []);
      setFileCount(scanned.fileCount ?? 0);
      appendLog(`입력 폴더: ${result.path} · 파일 ${scanned.fileCount ?? 0}개 · 부서 ${scanned.pairs?.length ?? 0}건`);
      appendLog(`출력 폴더(기본): ${out}`);
    } catch (err) {
      void dialog.alert({
        title: '입력 폴더',
        body: err instanceof Error ? err.message : '폴더를 불러오지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const pickFiles = async () => {
    try {
      const result = await api('neis.pickFiles');
      if (result?.cancelled || !result?.paths?.length) return;
      setPickedFiles(result.paths);
      setInputDir('');
      setBusy(true);
      const scanned = await api('neis.scanFiles', { paths: result.paths });
      setPairs(scanned.pairs ?? []);
      setFileCount(scanned.fileCount ?? 0);
      appendLog(`파일 ${scanned.fileCount ?? 0}개 선택 · 부서 ${scanned.pairs?.length ?? 0}건`);
    } catch (err) {
      void dialog.alert({
        title: '파일 선택',
        body: err instanceof Error ? err.message : '파일을 불러오지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const pickOutputDir = async () => {
    try {
      const result = await api('neis.pickFolder', { purpose: 'output' });
      if (result?.cancelled || !result?.path) return;
      setOutputDir(result.path);
      appendLog(`출력 폴더: ${result.path}`);
    } catch (err) {
      void dialog.alert({
        title: '출력 폴더',
        body: err instanceof Error ? err.message : '폴더를 선택하지 못했습니다.',
      });
    }
  };

  const runConvert = async () => {
    if (!runnable.length) return;
    const out = outputDir || inputDir;
    if (!out) {
      void dialog.alert({
        title: '변환',
        body: '출력 폴더를 선택해 주세요. (입력 폴더를 쓴 경우에는 입력 폴더에 저장할 수 있습니다.)',
      });
      return;
    }
    setBusy(true);
    try {
      const result = await api('neis.convert', {
        inputDir: inputDir || undefined,
        paths: inputDir ? undefined : pickedFiles,
        outputDir: out,
      });
      for (const line of result.logs ?? []) appendLog(line);
      setLastOutputs(result.outputs ?? []);
    } catch (err) {
      appendLog(`변환 오류: ${err instanceof Error ? err.message : String(err)}`);
      void dialog.alert({
        title: '변환',
        body: err instanceof Error ? err.message : '변환에 실패했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const clearAll = () => {
    setInputDir('');
    setOutputDir('');
    setPickedFiles([]);
    setPairs([]);
    setFileCount(0);
    setLogs([]);
    setLastOutputs([]);
  };

  const statusClass = (status) => {
    if (status === 'ok') return 'bg-emerald-50 text-emerald-700';
    if (status === 'warn') return 'bg-amber-50 text-amber-700';
    return 'bg-rose-50 text-rose-700';
  };

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="mx-auto max-w-4xl space-y-5">
        <header>
          <h1 className="m-0 text-xl font-semibold text-slate-900">나이스 권한 점검 서식 작성</h1>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            입력 폴더의 <strong>(사용자)</strong> / <strong>(업무그룹, 단위업무별 자료권한)</strong> 엑셀을
            부서별로 짝지어 출력 폴더에 <code className={codeClass}>부서명.xlsx</code>로 저장합니다.
          </p>
        </header>

        <Section
          title="1. 폴더 · 파일 선택"
          description="같은 부서의 사용자·권한 파일은 1개 엑셀로 합쳐집니다."
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`min-h-10 min-w-0 flex-1 rounded-md border border-dashed px-3 py-2 text-sm break-all ${
                  inputDir || pickedFiles.length
                    ? 'border-slate-300 bg-white text-slate-800'
                    : 'border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {inputDir
                  ? inputDir
                  : pickedFiles.length
                    ? `파일 ${pickedFiles.length}개 선택`
                    : '입력 폴더 미선택'}
              </div>
              <button type="button" className={folderBtnClass} disabled={busy} onClick={() => void pickInputDir()}>
                입력 폴더 선택
              </button>
              <button type="button" className={folderBtnClass} disabled={busy} onClick={() => void pickFiles()}>
                파일로 선택
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`min-h-10 min-w-0 flex-1 rounded-md border border-dashed px-3 py-2 text-sm break-all ${
                  outputDir
                    ? 'border-slate-300 bg-white text-slate-800'
                    : 'border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {outputDir || '출력 폴더 미선택'}
              </div>
              <button type="button" className={folderBtnClass} disabled={busy} onClick={() => void pickOutputDir()}>
                출력 폴더 선택
              </button>
            </div>
            <p className="m-0 text-xs leading-relaxed text-slate-400">
              파일명 예: <code className={codeClass}>정보화과(사용자).xlsx</code> +{' '}
              <code className={codeClass}>정보화과(업무그룹, …).xlsx</code> →{' '}
              <code className={codeClass}>정보화과.xlsx</code>
            </p>
          </div>
        </Section>

        <Section title="2. 감지된 부서 쌍">
          <p className="mb-3 text-sm text-slate-500">
            {runnable.length
              ? `엑셀 ${fileCount}개 · 부서 ${runnable.length}건 · 완전 쌍 ${completeCount}건`
              : '폴더/파일을 선택하면 목록이 표시됩니다.'}
          </p>
          <div className="overflow-auto rounded-md border border-slate-200">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-3 py-2">부서명</th>
                  <th className="px-3 py-2">사용자 파일</th>
                  <th className="px-3 py-2">권한 파일</th>
                  <th className="px-3 py-2">상태</th>
                </tr>
              </thead>
              <tbody>
                {runnable.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                      표시할 부서 쌍이 없습니다.
                    </td>
                  </tr>
                ) : (
                  runnable.map((pair) => (
                    <tr key={pair.key} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-medium text-slate-800">{pair.dept}</td>
                      <td className="px-3 py-2 text-slate-600">{pair.userName || '-'}</td>
                      <td className="px-3 py-2 text-slate-600">{pair.permName || '-'}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusClass(pair.status)}`}
                        >
                          {pair.note}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="3. 변환">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btnPrimaryClass}
              disabled={busy || !runnable.length}
              onClick={() => void runConvert()}
            >
              {busy ? '처리 중…' : '변환 실행'}
            </button>
            <button type="button" className={btnClass} disabled={busy} onClick={clearAll}>
              초기화
            </button>
            {lastOutputs[0] ? (
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void api('neis.reveal', { path: lastOutputs[0] })}
              >
                결과 폴더 열기
              </button>
            ) : outputDir || inputDir ? (
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void api('neis.openPath', { path: outputDir || inputDir })}
              >
                출력 폴더 열기
              </button>
            ) : null}
          </div>
        </Section>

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
