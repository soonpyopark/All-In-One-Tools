/** 공식 화면과 같은 PDF 암호 입력. */
const host = window.__alltoolsHost;
if (!host?.collectPdfPasswords) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const collectPdfPasswords = host.collectPdfPasswords;
