/** 공식 화면과 같은 창 크기 초기화. */
const host = window.__alltoolsHost;
if (!host?.resetWindowSize) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const resetWindowSize = host.resetWindowSize;
