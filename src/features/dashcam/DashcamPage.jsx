import { useEffect, useRef, useState } from 'react';
import { api, getNative } from '../../lib/apiClient.js';
import { useDialog } from '../../context/DialogContext.jsx';
import { useReportJobRunning } from '../../context/JobActivityContext.jsx';
import {
  AUTO_START_DELAY_DEFAULT_SEC,
  AUTO_START_DELAY_MAX_SEC,
  AUTO_START_DELAY_MIN_SEC,
  SEGMENT_DEFAULT_SECONDS,
  SEGMENT_MAX_SECONDS,
  SEGMENT_MIN_SECONDS,
  SEGMENT_STEP_SECONDS,
  STORAGE_DEFAULT_GB,
  STORAGE_MAX_GB,
  STORAGE_MIN_GB,
  clampAutoStartDelaySec,
  clampSegmentSeconds,
  clampStorageGb,
  formatDashcamTimestamp,
} from '../../../shared/dashcamConstants.js';
import {
  Badge,
  Field,
  Section,
  ToggleRow,
  btnClass,
  btnDangerClass,
  btnPrimaryClass,
  codeClass,
  inputClass,
} from '../../components/settings/ui.jsx';

const SEGMENT_MIN_MINUTES = SEGMENT_MIN_SECONDS / 60;
const SEGMENT_MAX_MINUTES = SEGMENT_MAX_SECONDS / 60;
const SEGMENT_STEP_MINUTES = SEGMENT_STEP_SECONDS / 60;
const SEGMENT_DEFAULT_MINUTES = SEGMENT_DEFAULT_SECONDS / 60;

function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatElapsed(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function statusTone(state) {
  if (state === 'recording' || state === 'starting') return 'amber';
  if (state === 'error') return 'red';
  if (state === 'stopping') return 'amber';
  return 'green';
}

function statusLabel(state) {
  if (state === 'recording') return '녹화 중';
  if (state === 'starting') return '시작 중';
  if (state === 'stopping') return '중지 중';
  if (state === 'error') return '오류';
  return '대기';
}

/** 비교용으로 장치 이름 정규화 (USB ID·불필요 기호 제거) */
function normalizeDeviceLabel(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9가-힣]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * FFmpeg dshow 장치명과 브라우저 videoinput 라벨을 맞춘다.
 * @param {string} dshowName
 * @param {MediaDeviceInfo[]} devices
 * @returns {MediaDeviceInfo | null}
 */
function matchBrowserVideoDevice(dshowName, devices) {
  const target = normalizeDeviceLabel(dshowName);
  if (!target) return null;
  const videos = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
  if (videos.length === 0) return null;

  const exact = videos.find((d) => normalizeDeviceLabel(d.label) === target);
  if (exact) return exact;

  const contains = videos.find((d) => {
    const label = normalizeDeviceLabel(d.label);
    return label.includes(target) || target.includes(label);
  });
  if (contains) return contains;

  // 토큰 겹침이 가장 많은 장치 (예: Logi C270 ↔ HD Webcam C270)
  const targetTokens = new Set(target.split(' ').filter((t) => t.length >= 2));
  let best = null;
  let bestScore = 0;
  for (const d of videos) {
    const label = normalizeDeviceLabel(d.label);
    const tokens = label.split(' ').filter((t) => t.length >= 2);
    let score = 0;
    for (const t of tokens) {
      if (targetTokens.has(t)) score += 1;
    }
    // 짧은 공통어(hd, usb 등)만 겹치면 무시
    const meaningful = tokens.filter((t) => !['hd', 'usb', 'video', 'webcam', 'camera', 'cam'].includes(t));
    const meaningfulHits = meaningful.filter((t) => targetTokens.has(t)).length;
    if (meaningfulHits === 0 && score < 2) continue;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return bestScore >= 1 ? best : null;
}

export default function DashcamPage({ featureId } = {}) {
  const dialog = useDialog();
  const native = getNative();
  const videoRef = useRef(/** @type {HTMLVideoElement | null} */ (null));
  const previewStreamRef = useRef(/** @type {MediaStream | null} */ (null));

  const [videoDevices, setVideoDevices] = useState(/** @type {string[]} */ ([]));
  const [audioDevices, setAudioDevices] = useState(/** @type {string[]} */ ([]));
  const [videoDevice, setVideoDevice] = useState('');
  const [audioDevice, setAudioDevice] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [segmentMinutes, setSegmentMinutes] = useState(SEGMENT_DEFAULT_MINUTES);
  const [maxStorageGb, setMaxStorageGb] = useState(STORAGE_DEFAULT_GB);
  const [autoStartOnLaunch, setAutoStartOnLaunch] = useState(false);
  const [autoStartDelaySec, setAutoStartDelaySec] = useState(AUTO_START_DELAY_DEFAULT_SEC);
  const [timestampOverlay, setTimestampOverlay] = useState(true);
  const [clockText, setClockText] = useState(() => formatDashcamTimestamp());
  const [status, setStatus] = useState(/** @type {any} */ (null));
  const [recordings, setRecordings] = useState(/** @type {any[]} */ ([]));
  const [busy, setBusy] = useState(false);
  const [previewOn, setPreviewOn] = useState(false);
  const [loadNote, setLoadNote] = useState('');
  /** 저장된 설정을 읽기 전에는 기본값으로 덮어쓰지 않는다. */
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  const recording =
    status?.state === 'recording' || status?.state === 'starting' || status?.state === 'stopping';
  useReportJobRunning(featureId, recording, 'USB 카메라 녹화 중');

  /**
   * 미리보기 중지. Windows UVC 는 track.stop 직후에도 독점 잠금이 잠깐 남으므로
   * 녹화 직전에는 waitRelease 로 해제 대기를 둔다.
   * @param {{ waitRelease?: boolean }} [opts]
   */
  const stopPreview = async (opts = {}) => {
    const stream = previewStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      previewStreamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setPreviewOn(false);
    if (opts.waitRelease) {
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  const refreshDevices = async () => {
    try {
      const res = await api('dashcam.listDevices');
      setVideoDevices(res.video ?? []);
      setAudioDevices(res.audio ?? []);
      setLoadNote('');
      if (!videoDevice && res.video?.[0]) setVideoDevice(res.video[0]);
      // 오디오는 자동 선택하지 않음 — 다른 PC에서 기본 마이크가 점유 중이면 Device in use 가 난다.
    } catch (err) {
      setLoadNote(err instanceof Error ? err.message : '장치 목록을 읽지 못했습니다.');
    }
  };

  const refreshRecordings = async (dir) => {
    try {
      const res = await api('dashcam.listRecordings', dir ? { outputDir: dir } : {});
      setRecordings(res.files ?? []);
      if (res.outputDir && !outputDir) setOutputDir(res.outputDir);
    } catch {
      // ignore
    }
  };

  const refreshStatus = async () => {
    try {
      const res = await api('dashcam.status');
      setStatus(res.status);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const prefsRes = await api('dashcam.prefs');
        const prefs = prefsRes.prefs ?? {};
        setVideoDevice(prefs.videoDevice || '');
        setAudioDevice(prefs.audioDevice || '');
        setOutputDir(prefs.outputDir || prefsRes.defaultOutputDir || '');
        setSegmentMinutes(
          clampSegmentSeconds(prefs.segmentSeconds ?? SEGMENT_DEFAULT_SECONDS) / 60,
        );
        setMaxStorageGb(clampStorageGb(prefs.maxStorageGb ?? STORAGE_DEFAULT_GB));
        setAutoStartOnLaunch(Boolean(prefs.autoStartOnLaunch));
        setAutoStartDelaySec(
          clampAutoStartDelaySec(prefs.autoStartDelaySec ?? AUTO_START_DELAY_DEFAULT_SEC),
        );
        setTimestampOverlay(prefs.timestampOverlay !== false);
      } catch {
        // ignore
      }
      setPrefsLoaded(true);
      await refreshDevices();
      await refreshStatus();
      try {
        await api('dashcam.recover');
      } catch {
        // ignore
      }
      await refreshRecordings();
    })();
    return () => {
      void stopPreview();
    };
  }, []);

  // 자동 녹화는 저장된 값을 쓰므로, 녹화를 누르지 않아도 바꾼 설정을 바로 저장한다.
  useEffect(() => {
    if (!prefsLoaded) return undefined;
    const timer = window.setTimeout(() => {
      void api('dashcam.setPrefs', {
        videoDevice,
        audioDevice,
        outputDir,
        segmentSeconds: clampSegmentSeconds(segmentMinutes * 60),
        maxStorageGb: clampStorageGb(maxStorageGb),
        autoStartDelaySec: clampAutoStartDelaySec(autoStartDelaySec),
        timestampOverlay,
      }).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    prefsLoaded,
    videoDevice,
    audioDevice,
    outputDir,
    segmentMinutes,
    maxStorageGb,
    autoStartDelaySec,
    timestampOverlay,
  ]);

  useEffect(() => {
    if (!previewOn || !timestampOverlay) return undefined;
    setClockText(formatDashcamTimestamp());
    const timer = window.setInterval(() => setClockText(formatDashcamTimestamp()), 250);
    return () => window.clearInterval(timer);
  }, [previewOn, timestampOverlay]);

  useEffect(() => {
    if (!recording) return undefined;
    void stopPreview();
    const timer = window.setInterval(() => {
      void refreshStatus();
      void refreshRecordings(outputDir);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording, outputDir]);

  const startPreview = async () => {
    if (!videoDevice) {
      void dialog.alert({ title: '미리보기', body: '먼저 비디오 장치를 선택해 주세요.' });
      return;
    }
    await stopPreview();
    try {
      // 라벨을 보려면 한 번 권한 요청이 필요할 수 있음 (기본 카메라로 짧게 열었다 닫음)
      let listed = await navigator.mediaDevices.enumerateDevices();
      if (!listed.some((d) => d.kind === 'videoinput' && d.label)) {
        const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        for (const track of probe.getTracks()) track.stop();
        await new Promise((r) => setTimeout(r, 300));
        listed = await navigator.mediaDevices.enumerateDevices();
      }

      const matched = matchBrowserVideoDevice(videoDevice, listed);
      if (!matched) {
        const names = listed
          .filter((d) => d.kind === 'videoinput' && d.label)
          .map((d) => d.label)
          .join('\n');
        void dialog.alert({
          title: '미리보기',
          body:
            `선택한 장치 「${videoDevice}」에 맞는 미리보기 카메라를 찾지 못했습니다.\n` +
            '녹화(FFmpeg)와 미리보기(브라우저) 장치 이름이 다를 수 있습니다.\n' +
            (names ? `\n브라우저에 보이는 카메라:\n${names}` : ''),
        });
        return;
      }

      // 녹화와 같은 카메라만 연다. video:true 기본값은 캡처보드 등 다른 장치로 갈 수 있다.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: matched.deviceId } },
        audio: false,
      });
      previewStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setPreviewOn(true);
    } catch (err) {
      void dialog.alert({
        title: '미리보기',
        body:
          err instanceof Error
            ? err.message
            : '카메라 미리보기를 시작할 수 없습니다. 권한과 장치 연결을 확인해 주세요.',
      });
    }
  };

  const pickOutputDir = async () => {
    if (!native?.pickDirectory) return;
    const result = await native.pickDirectory({
      memoryKey: 'dashcamOutput',
      title: '녹화 저장 폴더 선택',
    });
    if (result?.canceled || !result?.path) return;
    setOutputDir(result.path);
    try {
      await api('dashcam.setPrefs', { outputDir: result.path });
    } catch {
      // keep UI value
    }
    void refreshRecordings(result.path);
  };

  const start = async () => {
    if (!videoDevice) {
      void dialog.alert({ title: '녹화', body: '비디오 장치를 선택해 주세요.' });
      return;
    }
    setBusy(true);
    // 미리보기가 카메라를 잡고 있으면 FFmpeg 가 Device in use 로 실패한다.
    await stopPreview({ waitRelease: true });
    try {
      const res = await api('dashcam.start', {
        videoDevice,
        audioDevice,
        outputDir,
        segmentSeconds: clampSegmentSeconds(segmentMinutes * 60),
        maxStorageGb: clampStorageGb(maxStorageGb),
        autoStartOnLaunch,
        autoStartDelaySec: clampAutoStartDelaySec(autoStartDelaySec),
        timestampOverlay,
      });
      setStatus(res.status);
      void refreshRecordings(outputDir);
    } catch (err) {
      void refreshStatus();
      void dialog.alert({
        title: '녹화',
        body: err instanceof Error ? err.message : '녹화를 시작하지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      const res = await api('dashcam.stop');
      setStatus(res.status);
      void refreshRecordings(outputDir);
    } catch (err) {
      void dialog.alert({
        title: '녹화',
        body: err instanceof Error ? err.message : '녹화를 중지하지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const reveal = (filePath) => {
    void api('dashcam.reveal', { path: filePath }).catch((err) => {
      void dialog.alert({
        title: '녹화',
        body: err instanceof Error ? err.message : '폴더를 열지 못했습니다.',
      });
    });
  };

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="space-y-5">
        <section>
          <h1 className="m-0 text-xl font-semibold text-slate-900">USB 카메라 녹화</h1>
          <p className="mt-1 text-sm text-slate-500">
            USB 웹캠과 마이크로 블랙박스처럼 구간 분할 녹화합니다. 저장 용량이 한도를 넘으면 오래된
            파일부터 지웁니다. PC가 갑자기 꺼져도 녹화 중이던 구간은 다음 실행 때 MP4로 마무리합니다.
            (Windows 전용) 카메라는 보통 한 프로그램만 쓸 수 있으니, 녹화 전에 Windows 카메라·화상회의·브라우저·미리보기를
            꺼 주세요.
          </p>
        </section>

        <Section title="장치 · 저장">
          <div className="space-y-4">
            {loadNote ? <p className="m-0 text-sm text-red-600">{loadNote}</p> : null}

            <Field label="비디오 장치" hint="FFmpeg DirectShow 장치 목록">
              <div className="flex flex-wrap gap-2">
                <select
                  className={`${inputClass} min-w-[16rem] flex-1`}
                  value={videoDevice}
                  disabled={busy || recording}
                  onChange={(e) => setVideoDevice(e.target.value)}
                >
                  <option value="">선택…</option>
                  {videoDevices.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={btnClass}
                  disabled={busy || recording}
                  onClick={() => void refreshDevices()}
                >
                  장치 새로고침
                </button>
              </div>
            </Field>

            <Field
              label="오디오 장치"
              hint="비우면 영상만 녹화합니다. Device in use 가 나면 「없음」으로 두고 다시 시도해 보세요."
            >
              <select
                className={inputClass}
                value={audioDevice}
                disabled={busy || recording}
                onChange={(e) => setAudioDevice(e.target.value)}
              >
                <option value="">없음 (영상만)</option>
                {audioDevices.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="저장 폴더"
              hint="분할된 녹화 파일이 이 폴더에 쌓입니다. 파일 이름은 rec_20261229_203558.mp4 처럼 그 파일의 녹화 시작 날짜와 시각입니다. 녹화 중에는 같은 이름의 .ts 로 쓰고, 구간이 끝나면 MP4로 바꿉니다."
            >
              <div className="flex flex-wrap gap-2">
                <input
                  className={`${inputClass} min-w-[16rem] flex-1`}
                  value={outputDir}
                  disabled={busy || recording}
                  onChange={(e) => setOutputDir(e.target.value)}
                />
                <button
                  type="button"
                  className={btnClass}
                  disabled={busy || recording}
                  onClick={() => void pickOutputDir()}
                >
                  폴더 선택
                </button>
              </div>
            </Field>

            <Field
              label="분할 시간(분)"
              hint={`${SEGMENT_MIN_MINUTES}~${SEGMENT_MAX_MINUTES}분, ${SEGMENT_STEP_MINUTES}분 단위. 이 시간마다 새 파일로 나눕니다.`}
            >
              <input
                className={`${inputClass} w-40`}
                type="number"
                min={SEGMENT_MIN_MINUTES}
                max={SEGMENT_MAX_MINUTES}
                step={SEGMENT_STEP_MINUTES}
                value={segmentMinutes}
                disabled={busy || recording}
                onChange={(e) => setSegmentMinutes(Number(e.target.value))}
                onBlur={() =>
                  setSegmentMinutes(clampSegmentSeconds(segmentMinutes * 60) / 60)
                }
              />
            </Field>

            <Field
              label="최대 저장 용량(GB)"
              hint={`${STORAGE_MIN_GB}~${STORAGE_MAX_GB} GB. 초과 시 오래된 녹화부터 삭제합니다.`}
            >
              <input
                className={`${inputClass} w-40`}
                type="number"
                min={STORAGE_MIN_GB}
                max={STORAGE_MAX_GB}
                step={0.5}
                value={maxStorageGb}
                disabled={busy || recording}
                onChange={(e) => setMaxStorageGb(Number(e.target.value))}
                onBlur={() => setMaxStorageGb(clampStorageGb(maxStorageGb))}
              />
            </Field>

            <ToggleRow
              label="녹화 화면에 현재 시간 표시"
              hint="영상 우측 하단에 2026.12.28.(mon) 09:03:02 형식으로 시간을 넣어 녹화합니다."
              checked={timestampOverlay}
              disabled={busy || recording}
              onChange={setTimestampOverlay}
            />

            <ToggleRow
              label="앱 시작 시 자동 녹화"
              hint="켜 두면 프로그램을 실행할 때 이 화면의 장치·저장 폴더·분할 시간·용량으로 녹화를 시작합니다(바꾸면 바로 저장). Windows 시작 시 앱 실행은 환경설정에서 따로 켜 주세요."
              checked={autoStartOnLaunch}
              disabled={busy || recording}
              onChange={(checked) => {
                setAutoStartOnLaunch(checked);
                void api('dashcam.setPrefs', {
                  autoStartOnLaunch: checked,
                  autoStartDelaySec: clampAutoStartDelaySec(autoStartDelaySec),
                  videoDevice,
                  audioDevice,
                  outputDir,
                  segmentSeconds: clampSegmentSeconds(segmentMinutes * 60),
                  maxStorageGb: clampStorageGb(maxStorageGb),
                }).catch(() => undefined);
              }}
            />

            {autoStartOnLaunch ? (
              <Field
                label="자동 녹화 지연(초)"
                hint={`${AUTO_START_DELAY_MIN_SEC}~${AUTO_START_DELAY_MAX_SEC}초. USB 장치 인식 대기용입니다.`}
              >
                <input
                  className={`${inputClass} w-40`}
                  type="number"
                  min={AUTO_START_DELAY_MIN_SEC}
                  max={AUTO_START_DELAY_MAX_SEC}
                  step={5}
                  value={autoStartDelaySec}
                  disabled={busy || recording}
                  onChange={(e) => setAutoStartDelaySec(Number(e.target.value))}
                  onBlur={() => {
                    const next = clampAutoStartDelaySec(autoStartDelaySec);
                    setAutoStartDelaySec(next);
                    void api('dashcam.setPrefs', { autoStartDelaySec: next }).catch(() => undefined);
                  }}
                />
              </Field>
            ) : null}
          </div>
        </Section>

        <Section title="미리보기 · 녹화">
          <div className="space-y-4">
            <div className="flex justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-900">
              <div className="relative">
                <video
                  ref={videoRef}
                  className="block h-72 max-w-full bg-black object-contain"
                  muted
                  playsInline
                />
                {previewOn && timestampOverlay ? (
                  <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/40 px-1.5 py-0.5 font-mono text-xs text-white">
                    {clockText}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!previewOn ? (
                <button
                  type="button"
                  className={btnClass}
                  disabled={busy || recording || !videoDevice}
                  onClick={() => void startPreview()}
                >
                  미리보기 시작
                </button>
              ) : (
                <button
                  type="button"
                  className={btnClass}
                  disabled={busy || recording}
                  onClick={() => void stopPreview()}
                >
                  미리보기 중지
                </button>
              )}
              {!recording ? (
                <button
                  type="button"
                  className={btnPrimaryClass}
                  disabled={busy || !videoDevice}
                  onClick={() => void start()}
                >
                  녹화 시작
                </button>
              ) : (
                <button
                  type="button"
                  className={btnDangerClass}
                  disabled={busy || status?.state === 'stopping'}
                  onClick={() => void stop()}
                >
                  {status?.state === 'stopping' ? '중지 중…' : '녹화 중지'}
                </button>
              )}
              {status ? (
                <>
                  <Badge tone={statusTone(status.state)}>{statusLabel(status.state)}</Badge>
                  <span className="text-sm text-slate-500">
                    {formatElapsed(status.elapsedSec)}
                    {status.filesWritten ? ` · 구간 ${status.filesWritten}` : ''}
                  </span>
                </>
              ) : null}
            </div>
            {status?.error ? (
              <p className="m-0 whitespace-pre-wrap text-sm text-red-600">{status.error}</p>
            ) : null}
            {status?.currentFile && recording ? (
              <p className="m-0 break-all text-xs text-slate-500">
                현재 파일: <code className={codeClass}>{status.currentFile}</code>
              </p>
            ) : null}
          </div>
        </Section>

        <Section title="녹화본">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnClass}
                onClick={() => void refreshRecordings(outputDir)}
              >
                목록 새로고침
              </button>
              {outputDir ? (
                <button type="button" className={btnClass} onClick={() => reveal(outputDir)}>
                  폴더 열기
                </button>
              ) : null}
            </div>
            {recordings.length === 0 ? (
              <p className="m-0 text-sm text-slate-400">아직 녹화 파일이 없습니다.</p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-2 text-sm">
                {recordings.map((file) => (
                  <li
                    key={file.path}
                    className="flex items-center gap-2 rounded px-2 py-1 hover:bg-white"
                  >
                    <span className="min-w-0 flex-1 truncate" title={file.path}>
                      {file.name}
                      {file.broken ? ' · 재생 불가' : file.pending ? ' · 변환 대기' : ''}
                    </span>
                    <span className="shrink-0 text-xs text-slate-400">{formatBytes(file.size)}</span>
                    <button
                      type="button"
                      className="shrink-0 text-xs text-slate-500 hover:text-app-accent"
                      onClick={() => reveal(file.path)}
                    >
                      보기
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      </div>
    </div>
  );
}
