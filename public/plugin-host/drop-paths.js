/** 공식 화면과 같은 끌어다 놓기 경로 해석. */
const host = window.__alltoolsHost;
if (!host) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const pathsFromDropEvent = host.pathsFromDropEvent;
export const canResolveDroppedFiles = host.canResolveDroppedFiles;
