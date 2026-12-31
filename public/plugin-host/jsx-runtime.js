/** 사용자 React 플러그인의 JSX 런타임. */
const runtime = window.__alltoolsHost?.jsxRuntime;
if (!runtime) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const Fragment = runtime.Fragment;
export const jsx = runtime.jsx;
export const jsxs = runtime.jsxs;
