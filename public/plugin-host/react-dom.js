/** 사용자 React 플러그인이 앱의 ReactDOM 을 쓰게 한다. */
const ReactDOM = window.__alltoolsHost?.ReactDOM;
if (!ReactDOM) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export default ReactDOM;
export const createPortal = ReactDOM.createPortal;
export const flushSync = ReactDOM.flushSync;
