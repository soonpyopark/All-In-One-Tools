/** 공식 화면과 같은 Tiny PDF Editor 안내. */
const host = window.__alltoolsHost;
if (!host?.TinyPdfEditorLink) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export default host.TinyPdfEditorLink;
