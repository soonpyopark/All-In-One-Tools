/** 공식 화면과 같은 작업 진행 표시. */
export function useReportJobRunning(featureId, running, label) {
  const host = window.__alltoolsHost;
  if (!host?.useReportJobRunning) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
  return host.useReportJobRunning(featureId, running, label);
}

export function useJobActivity() {
  const host = window.__alltoolsHost;
  if (!host?.useJobActivity) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
  return host.useJobActivity();
}
