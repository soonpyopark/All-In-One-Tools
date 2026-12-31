/** 공식 화면과 같은 내보내기 완료 안내. */
const host = window.__alltoolsHost;
if (!host) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const splitExportPath = host.splitExportPath;
export const showExportDone = host.showExportDone;
