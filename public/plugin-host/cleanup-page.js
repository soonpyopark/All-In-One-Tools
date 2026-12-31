/** PDF 중복페이지 정리가 쓰는 본체 정리 화면. */
const host = window.__alltoolsHost;
if (!host?.CleanupPage) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export default host.CleanupPage;
