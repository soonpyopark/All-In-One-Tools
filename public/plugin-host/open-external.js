/** 공식 화면과 같은 외부 주소 열기. */
const openExternalUrl = window.__alltoolsHost?.openExternalUrl;
if (!openExternalUrl) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
export { openExternalUrl };
