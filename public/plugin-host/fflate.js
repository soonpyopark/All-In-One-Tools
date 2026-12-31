/** 공식 QR 화면과 같은 압축 함수. */
const host = window.__alltoolsHost;
if (!host?.zlibSync || !host?.unzlibSync) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const zlibSync = host.zlibSync;
export const unzlibSync = host.unzlibSync;
