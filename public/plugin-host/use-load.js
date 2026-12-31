/** 공식 화면과 같은 불러오기 훅. */
export function useLoad(loader) {
  const host = window.__alltoolsHost;
  if (!host?.useLoad) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
  return host.useLoad(loader);
}
