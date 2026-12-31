/** 공식 화면과 같은 마크다운 변환. */
const host = window.__alltoolsHost;
if (!host?.marked) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const marked = host.marked;
export default host.marked;
