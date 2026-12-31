/** 공식 화면과 같은 끌어다 놓기 영역. */
const InputDropZone = window.__alltoolsHost?.InputDropZone;
if (!InputDropZone) throw new Error('플러그인 호스트가 준비되지 않았습니다.');
export default InputDropZone;
