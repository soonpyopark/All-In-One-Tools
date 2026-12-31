/** 공식 화면과 같은 로컬 파일 열기. */
const host = window.__alltoolsHost;
if (!host) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
export const openLocalFile = host.openLocalFile;
export const previewAttachedFile = host.previewAttachedFile;
