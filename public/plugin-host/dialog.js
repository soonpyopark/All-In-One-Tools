/** 공식 화면과 같은 대화상자. */
export function useDialog() {
  const host = window.__alltoolsHost;
  if (!host?.useDialog) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
  return host.useDialog();
}
