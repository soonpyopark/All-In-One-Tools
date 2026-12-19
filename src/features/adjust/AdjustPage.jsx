import { useEffect, useMemo, useState } from 'react';
import InputDropZone from '../../components/common/InputDropZone.jsx';
import { api, getNative } from '../../lib/apiClient.js';
import { previewAttachedFile } from '../../lib/openLocalFile.js';
import { useDialog } from '../../context/DialogContext.jsx';
import { useReportJobRunning } from '../../context/JobActivityContext.jsx';
import { useJobProgressScroll } from '../../hooks/useJobProgressScroll.js';
import { useLoad } from '../../hooks/useLoad.js';
import {
  PITCH_ORIGINAL,
  PITCH_STAGES,
  VOLUME_MAX,
  VOLUME_MIN,
  VOLUME_ORIGINAL,
  VOLUME_STEP,
  pitchStageLabel,
  volumePercentLabel,
} from '../../../shared/pitchVolume.js';
import {
  ADJUST_MODES,
  TRACK_TYPES,
  MR_ENGINES,
  MR_MODEL_TYPES,
  normalizeMrOptions,
} from '../../../shared/mrConstants.js';
import {
  Badge,
  Field,
  LoadError,
  Loading,
  Section,
  ToggleRow,
  btnClass,
  btnDangerClass,
  btnPrimaryClass,
  codeClass,
  inputClass,
} from '../../components/settings/ui.jsx';

const CONVERTER_ID = 'adjust-pitch-volume';

function fileName(filePath) {
  const normalized = String(filePath ?? '').replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || filePath;
}

function progressLabel(job) {
  if (!job) return '';
  if (job.state === 'done') return '완료';
  if (job.state === 'error') return '실패';
  if (job.state === 'cancelled') return '취소됨';
  if (job.state === 'queued') return '대기';
  const pct = Math.round((job.progress || 0) * 100);
  return `${pct}%`;
}

function batchTone(state) {
  if (state === 'done') return 'green';
  if (state === 'error' || state === 'cancelled') return 'red';
  return 'amber';
}

export default function AdjustPage({ featureId } = {}) {
  const dialog = useDialog();
  const native = getNative();
  const { data, loading, error, reload } = useLoad(() => api('convert.listConverters'));
  const {
    data: exportInfo,
    reload: reloadExportInfo,
  } = useLoad(() => api('convert.exportDir'));

  // MR 모드 상태
  const [adjustMode, setAdjustMode] = useState(ADJUST_MODES.PITCH_VOLUME);

  const converter = useMemo(
    () => (data?.converters ?? []).find((c) => c.id === CONVERTER_ID) ?? null,
    [data],
  );
  const mrConverter = useMemo(
    () => (data?.converters ?? []).find((c) => c.id === 'separate-vocals') ?? null,
    [data],
  );

  /** @type {[{ key: string, label: string, path: string }[], Function]} */
  const [inputItems, setInputItems] = useState(/** @type {{ key: string, label: string, path: string }[]} */ ([]));
  const [outputDir, setOutputDir] = useState('');
  const [outputDirTouched, setOutputDirTouched] = useState(false);
  const [pitchStage, setPitchStage] = useState(PITCH_ORIGINAL);
  const [volume, setVolume] = useState(VOLUME_ORIGINAL);
  const [normalizeLoudness, setNormalizeLoudness] = useState(false);
  const [outputFormat, setOutputFormat] = useState(/** @type {'same' | 'mp3'} */ ('same'));
  const [batch, setBatch] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [includeSub, setIncludeSub] = useState(false);

  // MR 옵션
  const [mrEngine, setMrEngine] = useState(MR_ENGINES.BUILTIN);
  const [mrModelType, setMrModelType] = useState(MR_MODEL_TYPES.HTDEMUCS);
  const [mrExportFormat, setMrExportFormat] = useState(/** @type {'wav' | 'mp3' | 'mp4'} */ ('mp4'));
  const [mrBatch, setMrBatch] = useState(/** @type {any} */ (null));

  const inputPaths = useMemo(() => inputItems.map((item) => item.path), [inputItems]);
  const pitchStages = converter?.pitchStages?.length ? converter.pitchStages : PITCH_STAGES;
  const pitchMax = pitchStages.length ? pitchStages[pitchStages.length - 1].stage : 6;
  const pitchInputExts = converter?.inputExts ?? ['.mp4', '.ts', '.mkv', '.mov', '.avi', '.webm', '.m4v', '.mp3'];
  const mrInputExts = mrConverter?.inputExts ?? [
    '.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac',
    '.mp4', '.ts', '.mkv', '.mov', '.avi', '.webm', '.m4v',
  ];
  // MR 탭에서는 영상·음원 모두, 피치/볼륨 탭에서는 기존 목록
  const inputExts = adjustMode === ADJUST_MODES.MR_CREATION ? mrInputExts : pitchInputExts;

  useEffect(() => {
    if (!exportInfo || outputDirTouched) return;
    setOutputDir(exportInfo.exportDir || '');
  }, [exportInfo, outputDirTouched]);

  useEffect(() => {
    if (!converter) return;
    setPitchStage(Number(converter.defaultOptions?.pitchStage ?? PITCH_ORIGINAL));
    setVolume(Number(converter.defaultOptions?.volume ?? VOLUME_ORIGINAL));
    setNormalizeLoudness(Boolean(converter.defaultOptions?.normalizeLoudness));
    setOutputFormat(converter.defaultOptions?.outputFormat === 'mp3' ? 'mp3' : 'same');
  }, [converter?.id]);

  useEffect(() => {
    if (!batch || (batch.state !== 'queued' && batch.state !== 'running')) return undefined;
    const timer = window.setInterval(() => {
      void api('convert.status', { batchId: batch.batchId })
        .then((res) => setBatch(res.batch))
        .catch(() => undefined);
    }, 500);
    return () => window.clearInterval(timer);
  }, [batch?.batchId, batch?.state]);

  // MR 배치 폴링
  useEffect(() => {
    if (!mrBatch || (mrBatch.state !== 'queued' && mrBatch.state !== 'running')) return undefined;
    const timer = window.setInterval(() => {
      void api('convert.status', { batchId: mrBatch.batchId })
        .then((res) => setMrBatch(res.batch))
        .catch(() => undefined);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mrBatch?.batchId, mrBatch?.state]);

  const addPaths = (entries) => {
    setInputItems((prev) => {
      const seen = new Set(prev.map((item) => item.path));
      const next = [...prev];
      for (const entry of entries) {
        if (!entry?.path || seen.has(entry.path)) continue;
        seen.add(entry.path);
        next.push({
          key: entry.path,
          label: entry.label || fileName(entry.path),
          path: entry.path,
        });
      }
      return next;
    });
  };

  const ingestPaths = async (paths) => {
    if (!paths?.length) return;
    try {
      const { files, skipped, truncated } = await api('files.inspect', {
        paths,
        recursive: includeSub,
        exts: inputExts,
      });
      addPaths(files.map((file) => ({ path: file.path, label: file.name })));
      const notes = [];
      if (files.length === 0) notes.push(`추가할 파일이 없습니다. (지원: ${inputExts.join(', ')})`);
      if (skipped > 0) notes.push(`지원하지 않는 항목 ${skipped}개는 제외했습니다.`);
      if (truncated) notes.push('파일이 너무 많아 일부만 가져왔습니다. (최대 20,000개)');
      if (notes.length > 0) void dialog.alert({ title: '조절', body: notes.join('\n') });
    } catch (err) {
      void dialog.alert({
        title: '조절',
        body: err instanceof Error ? err.message : '파일을 읽지 못했습니다.',
      });
    }
  };

  const pickFiles = async () => {
    if (!native?.pickOpenFiles) return;
    const result = await native.pickOpenFiles({
      memoryKey: 'adjustInput',
      title: '영상·음원 선택 (여러 개 가능)',
      multi: true,
      filters: [
        {
          name: 'Media',
          extensions: inputExts.map((ext) => ext.replace(/^\./, '')),
        },
      ],
    });
    if (result?.canceled || !result?.paths?.length) return;
    addPaths(result.paths.map((p) => ({ path: p, label: fileName(p) })));
  };

  const addFolder = async () => {
    if (!native?.pickDirectory) return;
    const picked = await native.pickDirectory({
      memoryKey: 'adjustInput',
      title: '영상·음원이 있는 폴더 선택',
    });
    if (picked?.canceled || !picked?.path) return;
    await ingestPaths([picked.path]);
  };

  const removePath = (target) => {
    setInputItems((prev) => prev.filter((item) => item.path !== target));
  };

  const clearPaths = () => setInputItems([]);

  const pickOutputDir = async () => {
    if (!native?.pickDirectory) return;
    const result = await native.pickDirectory({ memoryKey: 'adjustOutput' });
    if (result?.canceled || !result?.path) return;
    setOutputDir(result.path);
    setOutputDirTouched(true);
    try {
      await api('convert.setExportDir', { exportDir: result.path });
      void reloadExportInfo();
    } catch {
      // keep session path even if save fails
    }
  };

  const resetOutputDir = async () => {
    setOutputDir('');
    setOutputDirTouched(true);
    try {
      await api('convert.setExportDir', { exportDir: '' });
      void reloadExportInfo();
    } catch (err) {
      void dialog.alert({
        title: '조절',
        body: err instanceof Error ? err.message : '기본값으로 되돌리지 못했습니다.',
      });
    }
  };

  const start = async () => {
    if (!converter) return;
    if (inputPaths.length === 0) {
      void dialog.alert({ title: '조절', body: '입력 영상·음원 파일을 선택해 주세요.' });
      return;
    }
    const folder = outputDir.trim();
    setBusy(true);
    try {
      await api('convert.setExportDir', { exportDir: folder });
      const res = await api('convert.start', {
        converterId: CONVERTER_ID,
        inputPaths,
        outputDir: folder,
        options: {
          pitchStage,
          volume,
          normalizeLoudness,
          outputFormat,
        },
      });
      setBatch(res.batch ?? { batchId: res.batchId, jobs: res.jobs, state: 'queued', progress: 0 });
      if (res.batchId) {
        const status = await api('convert.status', { batchId: res.batchId });
        setBatch(status.batch);
      }
      void reloadExportInfo();
    } catch (err) {
      void dialog.alert({
        title: '조절',
        body: err instanceof Error ? err.message : '변환을 시작하지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  /** Stops the whole batch, or just one job when `jobId` is given. */
  const stopJobs = async (jobId) => {
    if (!batch?.batchId) return;
    setStopping(true);
    try {
      const res = await api('convert.cancel', jobId ? { jobId } : { batchId: batch.batchId });
      if (res?.batch) setBatch(res.batch);
    } catch (err) {
      void dialog.alert({
        title: '조절',
        body: err instanceof Error ? err.message : '중지하지 못했습니다.',
      });
    } finally {
      setStopping(false);
    }
  };
  const cancel = () => stopJobs();

  const startMr = async () => {
    if (adjustMode !== ADJUST_MODES.MR_CREATION) return;
    if (inputPaths.length === 0) {
      void dialog.alert({ title: 'MR 제작', body: '입력 음원 파일을 선택해 주세요.' });
      return;
    }
    const folder = outputDir.trim();
    setBusy(true);
    try {
      await api('convert.setExportDir', { exportDir: folder });
      const res = await api('convert.start', {
        converterId: 'separate-vocals',
        inputPaths,
        outputDir: folder,
        options: {
          engine: mrEngine,
          modelType: mrModelType,
          exportFormat: mrExportFormat,
          exportMrToPlayer: true,
          keepTemporary: false,
        },
      });
      setMrBatch(res.batch ?? { batchId: res.batchId, jobs: res.jobs, state: 'queued', progress: 0 });
      if (res.batchId) {
        const status = await api('convert.status', { batchId: res.batchId });
        setMrBatch(status.batch);
      }
      void reloadExportInfo();
    } catch (err) {
      void dialog.alert({
        title: 'MR 제작',
        body: err instanceof Error ? err.message : '음성 분리를 시작하지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const stopMrJobs = async (jobId) => {
    if (!mrBatch?.batchId) return;
    setStopping(true);
    try {
      const res = await api('convert.cancel', jobId ? { jobId } : { batchId: mrBatch.batchId });
      if (res?.batch) setMrBatch(res.batch);
    } catch (err) {
      void dialog.alert({
        title: 'MR 제작',
        body: err instanceof Error ? err.message : '중지하지 못했습니다.',
      });
    } finally {
      setStopping(false);
    }
  };

  const cancelMr = () => stopMrJobs();

  const revealOutput = (outputPath) => {
    if (!outputPath || !native?.showItemInFolder) return;
    void native.showItemInFolder(outputPath);
  };

  const running = batch?.state === 'queued' || batch?.state === 'running';
  const mrRunning = mrBatch?.state === 'queued' || mrBatch?.state === 'running';
  const anyRunning = running || mrRunning;
  
  useReportJobRunning(
    featureId,
    anyRunning,
    running ? '피치·볼륨 조절 중' : mrRunning ? 'MR 제작 중' : '진행 중'
  );
  const progressFollowKey = batch
    ? `${batch.state}:${batch.progress}:${batch.done}:${(batch.jobs ?? [])
        .map((job) => `${job.id}:${job.state}:${job.progress}`)
        .join('|')}`
    : '';
  const { sectionRef: progressSectionRef } = useJobProgressScroll({
    active: Boolean(batch),
    followKey: progressFollowKey,
  });

  if (loading && !data) return <div className="p-6"><Loading /></div>;
  if (error) return <div className="p-6"><LoadError message={error} onRetry={reload} /></div>;
  if (!converter) {
    return (
      <div className="p-6">
        <LoadError message="피치·볼륨 변환기를 찾을 수 없습니다." onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="space-y-5">
        <section>
          <h1 className="m-0 text-xl font-semibold text-slate-900">
            피치, 볼륨 조절 & MR 제작
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {adjustMode === ADJUST_MODES.PITCH_VOLUME
              ? '영상·음원의 피치와 볼륨을 조절합니다. 여러 파일을 한 번에 처리할 수 있습니다. 영상은 비디오를 유지한 채 오디오만 변환합니다.'
              : 'AI 음성 분리를 사용해 보컬을 제거하고 MR(Instrumental)을 생성합니다.'}
          </p>
          <div className="mt-3 flex gap-2 border-b border-slate-200">
            <button
              type="button"
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                adjustMode === ADJUST_MODES.PITCH_VOLUME
                  ? 'border-b-2 border-app-accent text-app-accent'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              onClick={() => setAdjustMode(ADJUST_MODES.PITCH_VOLUME)}
            >
              피치 & 볼륨 조절
            </button>
            <button
              type="button"
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                adjustMode === ADJUST_MODES.MR_CREATION
                  ? 'border-b-2 border-app-accent text-app-accent'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              onClick={() => setAdjustMode(ADJUST_MODES.MR_CREATION)}
            >
              MR 제작
            </button>
          </div>
        </section>

        {adjustMode === ADJUST_MODES.PITCH_VOLUME && (
        <Section title="조절 설정">
          <div className="space-y-4">
            <Field
              group
              label="입력 파일"
              hint={`지원: ${inputExts.join(', ')} · 폴더 추가 시 하위 폴더 ${includeSub ? '포함' : '제외'} · ${inputItems.length}개`}
            >
              <InputDropZone
                disabled={busy || running}
                emptyHint="놓으면 목록에 추가됩니다"
                onUnsupported={() =>
                  void dialog.alert({
                    title: '조절',
                    body: '파일 끌어놓기를 쓰려면 앱을 다시 시작해 주세요. (파일·폴더 추가 버튼은 바로 사용할 수 있습니다)',
                  })
                }
                onPaths={(paths) => void ingestPaths(paths)}
              >
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={btnClass}
                    disabled={busy || running}
                    onClick={() => void pickFiles()}
                  >
                    파일 추가
                  </button>
                  <button
                    type="button"
                    className={btnClass}
                    disabled={busy || running}
                    onClick={() => void addFolder()}
                  >
                    폴더 추가
                  </button>
                  {inputItems.length > 0 ? (
                    <button type="button" className={btnClass} onClick={clearPaths}>
                      목록 비우기
                    </button>
                  ) : null}
                </div>
                <div className="mt-2">
                  <ToggleRow
                    label="폴더 추가 시 하위 폴더 포함"
                    hint="켜면 선택한 폴더 아래의 모든 하위 폴더에서도 파일을 모읍니다. 끌어다 놓기에도 적용됩니다."
                    checked={includeSub}
                    onChange={setIncludeSub}
                    disabled={busy || running}
                  />
                </div>
                {inputItems.length > 0 ? (
                  <ul className="mt-3 max-h-48 space-y-1 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-2 text-sm">
                    {inputItems.map((item) => (
                      <li
                        key={item.key}
                        className="flex items-center gap-2 rounded px-2 py-1 hover:bg-white"
                        title="더블클릭하면 연결된 프로그램으로 엽니다"
                        onDoubleClick={() => previewAttachedFile(item.path, dialog)}
                      >
                        <span className="min-w-0 flex-1 truncate" title={item.path}>
                          {item.label}
                        </span>
                        <button
                          type="button"
                          className="shrink-0 text-xs text-slate-500 hover:text-red-600"
                          onClick={() => removePath(item.path)}
                        >
                          제거
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 m-0 text-xs text-slate-400">
                    영상·음원을 추가하거나, 파일·폴더를 끌어다 놓으세요.
                  </p>
                )}
              </InputDropZone>
            </Field>

            <Field
              label="저장 폴더"
              hint="비워 두면 각 파일이 있는 폴더에 저장합니다. 폴더를 지정하면 모든 결과가 그곳으로 갑니다."
            >
              <div className="flex flex-wrap gap-2">
                <input
                  className={`${inputClass} min-w-[16rem] flex-1`}
                  value={outputDir}
                  placeholder={exportInfo?.defaultLabel || '각 파일이 있는 폴더'}
                  onChange={(event) => {
                    setOutputDir(event.target.value);
                    setOutputDirTouched(true);
                  }}
                />
                <button type="button" className={btnClass} onClick={() => void pickOutputDir()}>
                  폴더 선택
                </button>
                <button type="button" className={btnClass} onClick={() => void resetOutputDir()}>
                  기본값
                </button>
              </div>
            </Field>

            <Field label="피치" hint={pitchStageLabel(pitchStage)}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={btnClass}
                  disabled={pitchStage <= 0}
                  onClick={() => setPitchStage((prev) => Math.max(0, prev - 1))}
                >
                  −
                </button>
                <input
                  className="min-w-0 flex-1 accent-app-accent"
                  type="range"
                  min={0}
                  max={pitchMax}
                  step={1}
                  value={pitchStage}
                  onChange={(event) => setPitchStage(Number(event.target.value))}
                />
                <button
                  type="button"
                  className={btnClass}
                  disabled={pitchStage >= pitchMax}
                  onClick={() => setPitchStage((prev) => Math.min(pitchMax, prev + 1))}
                >
                  +
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {pitchStages.map((stage) => (
                  <button
                    key={stage.stage}
                    type="button"
                    className={`${btnClass} ${
                      pitchStage === stage.stage ? '!bg-app-accent !text-white' : ''
                    }`}
                    onClick={() => setPitchStage(stage.stage)}
                  >
                    {stage.label}
                  </button>
                ))}
              </div>
            </Field>

            <ToggleRow
              label="볼륨 맞추기"
              hint="여러 파일의 체감 음량을 비슷한 크기로 맞춥니다. (라우드니스 정규화)"
              checked={normalizeLoudness}
              onChange={setNormalizeLoudness}
            />

            <Field
              label="볼륨"
              hint={
                normalizeLoudness
                  ? `맞춘 뒤 추가 조절 · ${volumePercentLabel(volume)}`
                  : `원본 대비 · ${volumePercentLabel(volume)}`
              }
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={btnClass}
                  disabled={volume <= VOLUME_MIN}
                  onClick={() => setVolume((prev) => Math.max(VOLUME_MIN, prev - VOLUME_STEP))}
                >
                  −
                </button>
                <input
                  className="min-w-0 flex-1 accent-app-accent"
                  type="range"
                  min={VOLUME_MIN}
                  max={VOLUME_MAX}
                  step={VOLUME_STEP}
                  value={volume}
                  onChange={(event) => setVolume(Number(event.target.value))}
                />
                <button
                  type="button"
                  className={btnClass}
                  disabled={volume >= VOLUME_MAX}
                  onClick={() => setVolume((prev) => Math.min(VOLUME_MAX, prev + VOLUME_STEP))}
                >
                  +
                </button>
              </div>
            </Field>

            <Field label="출력 형식" hint="MP3로 저장하면 영상에서도 음원만 추출합니다.">
              <select
                className={inputClass}
                value={outputFormat}
                onChange={(event) => setOutputFormat(event.target.value === 'mp3' ? 'mp3' : 'same')}
              >
                <option value="same">원본과 같은 형식</option>
                <option value="mp3">MP3 (음원만)</option>
              </select>
            </Field>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimaryClass}
                disabled={busy || running || inputItems.length === 0}
                onClick={() => void start()}
              >
                {running
                  ? '처리 중…'
                  : inputItems.length > 1
                    ? `${inputItems.length}개 시작`
                    : '변환 시작'}
              </button>
              {running ? (
                <button
                  type="button"
                  className={btnDangerClass}
                  disabled={stopping}
                  onClick={() => void cancel()}
                >
                  {stopping ? '중지 중…' : '전체 중지'}
                </button>
              ) : null}
            </div>
          </div>
        </Section>
        )}

        {adjustMode === ADJUST_MODES.MR_CREATION && (
        <Section title="MR 제작 설정">
          <div className="space-y-4">
            <Field
              group
              label="입력 음원 / 영상"
              hint={`지원: ${inputExts.join(', ')} · 영상 입력 시 MR 오디오가 들어간 영상으로 저장됩니다 · ${inputItems.length}개`}
            >
              <InputDropZone
                disabled={busy || mrRunning}
                emptyHint="놓으면 목록에 추가됩니다"
                onUnsupported={() =>
                  void dialog.alert({
                    title: 'MR 제작',
                    body: '파일 끌어놓기를 쓰려면 앱을 다시 시작해 주세요. (파일·폴더 추가 버튼은 바로 사용할 수 있습니다)',
                  })
                }
                onPaths={(paths) => void ingestPaths(paths)}
              >
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={btnClass}
                    disabled={busy || mrRunning}
                    onClick={() => void pickFiles()}
                  >
                    파일 추가
                  </button>
                  <button
                    type="button"
                    className={btnClass}
                    disabled={busy || mrRunning}
                    onClick={() => void addFolder()}
                  >
                    폴더 추가
                  </button>
                  {inputItems.length > 0 ? (
                    <button type="button" className={btnClass} onClick={clearPaths}>
                      목록 비우기
                    </button>
                  ) : null}
                </div>
                <div className="mt-2">
                  <ToggleRow
                    label="폴더 추가 시 하위 폴더 포함"
                    hint="켜면 선택한 폴더 아래의 모든 하위 폴더에서도 파일을 모읍니다."
                    checked={includeSub}
                    onChange={setIncludeSub}
                    disabled={busy || mrRunning}
                  />
                </div>
                {inputItems.length > 0 ? (
                  <ul className="mt-3 max-h-48 space-y-1 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-2 text-sm">
                    {inputItems.map((item) => (
                      <li
                        key={item.key}
                        className="flex items-center gap-2 rounded px-2 py-1 hover:bg-white"
                        title="더블클릭하면 연결된 프로그램으로 엽니다"
                        onDoubleClick={() => previewAttachedFile(item.path, dialog)}
                      >
                        <span className="min-w-0 flex-1 truncate" title={item.path}>
                          {item.label}
                        </span>
                        <button
                          type="button"
                          className="shrink-0 text-xs text-slate-500 hover:text-red-600"
                          onClick={() => removePath(item.path)}
                        >
                          제거
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 m-0 text-xs text-slate-400">
                    음원을 추가하거나, 파일·폴더를 끌어다 놓으세요.
                  </p>
                )}
              </InputDropZone>
            </Field>

            <Field
              label="저장 폴더"
              hint="비워 두면 각 파일이 있는 폴더에 저장합니다. 폴더를 지정하면 모든 결과가 그곳으로 갑니다."
            >
              <div className="flex flex-wrap gap-2">
                <input
                  className={`${inputClass} min-w-[16rem] flex-1`}
                  value={outputDir}
                  placeholder={exportInfo?.defaultLabel || '각 파일이 있는 폴더'}
                  onChange={(event) => {
                    setOutputDir(event.target.value);
                    setOutputDirTouched(true);
                  }}
                />
                <button type="button" className={btnClass} onClick={() => void pickOutputDir()}>
                  폴더 선택
                </button>
                <button type="button" className={btnClass} onClick={() => void resetOutputDir()}>
                  기본값
                </button>
              </div>
            </Field>

            <Field
              label="음성 분리 엔진"
              hint="기본은 앱에 포함된 내장 엔진입니다. Python(pip) 설치가 필요 없습니다."
            >
              <select
                className={inputClass}
                value={mrEngine}
                onChange={(event) => setMrEngine(event.target.value)}
                disabled={busy || mrRunning}
              >
                <option value={MR_ENGINES.BUILTIN}>내장 엔진 (UVR ONNX)</option>
                <option value={MR_ENGINES.AUDIO_SEPARATOR}>Audio Separator (외부 Python)</option>
                <option value={MR_ENGINES.DEMUCS}>Demucs (외부 Python)</option>
              </select>
            </Field>

            {mrEngine !== MR_ENGINES.BUILTIN ? (
              <Field label="모델" hint="외부 Python 엔진용 모델입니다. 고품질일수록 처리 시간이 깁니다.">
                <select
                  className={inputClass}
                  value={mrModelType}
                  onChange={(event) => setMrModelType(event.target.value)}
                  disabled={busy || mrRunning}
                >
                  <option value={MR_MODEL_TYPES.HTDEMUCS}>High-Quality (htdemucs)</option>
                  <option value={MR_MODEL_TYPES.MDX}>MDX-Net</option>
                  <option value={MR_MODEL_TYPES.BASIC}>Fast/Light (basic)</option>
                </select>
              </Field>
            ) : null}

            <Field
              label="출력 형식"
              hint="MP4는 영상 입력일 때 원본 영상에 MR 오디오를 넣어 저장합니다. WAV/MP3는 MR 음원만 저장합니다."
            >
              <select
                className={inputClass}
                value={mrExportFormat}
                onChange={(event) => {
                  const v = event.target.value;
                  setMrExportFormat(v === 'mp3' || v === 'wav' || v === 'mp4' ? v : 'mp4');
                }}
                disabled={busy || mrRunning}
              >
                <option value="mp4">MP4 (영상)</option>
                <option value="wav">WAV (무손실 음원)</option>
                <option value="mp3">MP3 (압축 음원)</option>
              </select>
            </Field>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimaryClass}
                disabled={busy || mrRunning || inputItems.length === 0}
                onClick={() => void startMr()}
              >
                {mrRunning
                  ? '처리 중…'
                  : inputItems.length > 1
                    ? `${inputItems.length}개 시작`
                    : 'MR 제작 시작'}
              </button>
              {mrRunning ? (
                <button
                  type="button"
                  className={btnDangerClass}
                  disabled={stopping}
                  onClick={() => void cancelMr()}
                >
                  {stopping ? '중지 중…' : '전체 중지'}
                </button>
              ) : null}
            </div>
          </div>
        </Section>
        )}

        {batch ? (
          <div ref={progressSectionRef}>
            <Section title="진행 상태">
              <div className="space-y-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={batchTone(batch.state)}>
                    {batch.state === 'done'
                      ? '완료'
                      : batch.state === 'error'
                        ? '일부/전체 실패'
                        : batch.state === 'cancelled'
                          ? '취소됨'
                          : `${Math.round((batch.progress || 0) * 100)}%`}
                  </Badge>
                  <span className="text-slate-500">
                    {batch.done ?? 0}/{batch.total ?? batch.jobs?.length ?? 0} 완료
                    {(batch.failed ?? 0) > 0 ? ` · 실패 ${batch.failed}` : ''}
                    {(batch.cancelled ?? 0) > 0 ? ` · 취소 ${batch.cancelled}` : ''}
                  </span>
                  {running ? (
                    <span className="ml-auto">
                      <button
                        type="button"
                        className={btnDangerClass}
                        disabled={stopping}
                        onClick={() => void cancel()}
                      >
                        {stopping ? '중지 중…' : '전체 중지'}
                      </button>
                    </span>
                  ) : null}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-app-accent transition-[width] duration-300"
                    style={{ width: `${Math.round((batch.progress || 0) * 100)}%` }}
                  />
                </div>

                <ul className="space-y-2">
                  {(batch.jobs ?? []).map((job) => (
                    <li
                      key={job.id}
                      className="rounded-md border border-slate-200 bg-white px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={batchTone(job.state)}>{progressLabel(job)}</Badge>
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-800" title={job.inputPath}>
                          {fileName(job.inputPath)}
                        </span>
                        {job.state === 'queued' || job.state === 'running' ? (
                          <button
                            type="button"
                            className={btnDangerClass}
                            disabled={stopping}
                            onClick={() => void stopJobs(job.id)}
                          >
                            중지
                          </button>
                        ) : null}
                        {job.state === 'done' && native?.showItemInFolder ? (
                          <button
                            type="button"
                            className={btnClass}
                            onClick={() => revealOutput(job.outputPath)}
                          >
                            보기
                          </button>
                        ) : null}
                      </div>
                      {job.state === 'running' || job.state === 'queued' ? (
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-app-accent/80 transition-[width] duration-300"
                            style={{ width: `${Math.round((job.progress || 0) * 100)}%` }}
                          />
                        </div>
                      ) : null}
                      {job.error ? (
                        <p className="mt-1 m-0 text-xs text-red-600 whitespace-pre-wrap">{job.error}</p>
                      ) : job.state === 'done' ? (
                        <p className="mt-1 m-0 break-all text-xs text-slate-500">
                          <code className={codeClass}>{job.outputPath}</code>
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            </Section>
          </div>
        ) : null}

        {mrBatch ? (
          <div ref={progressSectionRef}>
            <Section title="MR 제작 진행 상태">
              <div className="space-y-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={batchTone(mrBatch.state)}>
                    {mrBatch.state === 'done'
                      ? '완료'
                      : mrBatch.state === 'error'
                        ? '일부/전체 실패'
                        : mrBatch.state === 'cancelled'
                          ? '취소됨'
                          : `${Math.round((mrBatch.progress || 0) * 100)}%`}
                  </Badge>
                  <span className="text-slate-500">
                    {mrBatch.done ?? 0}/{mrBatch.total ?? mrBatch.jobs?.length ?? 0} 완료
                    {(mrBatch.failed ?? 0) > 0 ? ` · 실패 ${mrBatch.failed}` : ''}
                    {(mrBatch.cancelled ?? 0) > 0 ? ` · 취소 ${mrBatch.cancelled}` : ''}
                  </span>
                  {mrRunning ? (
                    <span className="ml-auto">
                      <button
                        type="button"
                        className={btnDangerClass}
                        disabled={stopping}
                        onClick={() => void cancelMr()}
                      >
                        {stopping ? '중지 중…' : '전체 중지'}
                      </button>
                    </span>
                  ) : null}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-app-accent transition-[width] duration-300"
                    style={{ width: `${Math.round((mrBatch.progress || 0) * 100)}%` }}
                  />
                </div>

                <ul className="space-y-2">
                  {(mrBatch.jobs ?? []).map((job) => (
                    <li
                      key={job.id}
                      className="rounded-md border border-slate-200 bg-white px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={batchTone(job.state)}>{progressLabel(job)}</Badge>
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-800" title={job.inputPath}>
                          {fileName(job.inputPath)}
                        </span>
                        {job.state === 'queued' || job.state === 'running' ? (
                          <button
                            type="button"
                            className={btnDangerClass}
                            disabled={stopping}
                            onClick={() => void stopMrJobs(job.id)}
                          >
                            중지
                          </button>
                        ) : null}
                        {job.state === 'done' && native?.showItemInFolder ? (
                          <button
                            type="button"
                            className={btnClass}
                            onClick={() => revealOutput(job.outputPath)}
                          >
                            보기
                          </button>
                        ) : null}
                      </div>
                      {job.state === 'running' || job.state === 'queued' ? (
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-app-accent/80 transition-[width] duration-300"
                            style={{ width: `${Math.round((job.progress || 0) * 100)}%` }}
                          />
                        </div>
                      ) : null}
                      {job.error ? (
                        <p className="mt-1 m-0 text-xs text-red-600 whitespace-pre-wrap">{job.error}</p>
                      ) : job.state === 'done' ? (
                        <p className="mt-1 m-0 break-all text-xs text-slate-500">
                          <code className={codeClass}>{job.outputPath}</code>
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            </Section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
