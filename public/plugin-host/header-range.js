/** 공식 화면과 같은 엑셀 머리글 범위 입력. */
const host = window.__alltoolsHost;
if (!host?.HeaderRangeInputs) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export default host.HeaderRangeInputs;
