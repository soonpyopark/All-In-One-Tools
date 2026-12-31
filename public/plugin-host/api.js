/** 공식 화면과 같은 본체 API. */
const host = window.__alltoolsHost;
if (!host) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const api = host.api;
export const getNative = host.getNative;
export const ApiRequestError = host.ApiRequestError;
