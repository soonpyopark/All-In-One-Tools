/** 공식 화면과 같은 작업 로그 스크롤. */
export function useJobProgressScroll(options) {
  const host = window.__alltoolsHost;
  if (!host?.useJobProgressScroll) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
  return host.useJobProgressScroll(options);
}
