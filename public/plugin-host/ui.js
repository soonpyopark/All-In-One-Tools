/** 공식 화면과 같은 UI 부품. */
const ui = window.__alltoolsHost?.ui;
if (!ui) throw new Error('플러그인 호스트가 준비되지 않았습니다.');

export const inputClass = ui.inputClass;
export const btnClass = ui.btnClass;
export const inputSmClass = ui.inputSmClass;
export const btnSmClass = ui.btnSmClass;
export const btnPrimaryClass = ui.btnPrimaryClass;
export const btnDangerClass = ui.btnDangerClass;
export const codeClass = ui.codeClass;
export const Section = ui.Section;
export const ToggleRow = ui.ToggleRow;
export const Field = ui.Field;
export const Badge = ui.Badge;
export const Loading = ui.Loading;
export const LoadError = ui.LoadError;
