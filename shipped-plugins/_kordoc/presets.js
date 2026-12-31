export const FORMAT_CHIPS = [
  'HWP 3.x',
  'HWP 5.x',
  'HWPX',
  'HWPML',
  'PDF',
  'XLS / XLSX',
  'DOCX',
  'PNG / JPG',
];

export const PRESETS = [
  { id: '개조식', label: '개조식 보고서', desc: '표지·목차·장헤더·쪽번호', cover: true, toc: true, pageNumbers: true, endMark: false, approval: '담당,팀장,과장' },
  { id: '보고서', label: '보고서', desc: '□ ○ - 항목부호', cover: false, toc: false, pageNumbers: true, endMark: false, approval: '담당,팀장,과장' },
  { id: '기안문', label: '기안문', desc: '별지 제1호 두문·결문', cover: false, toc: false, pageNumbers: false, endMark: true, approval: '기안,검토,결재' },
  { id: '계획서', label: '계획서', desc: '계획안 실측 여백', cover: false, toc: false, pageNumbers: true, endMark: false, approval: '담당,팀장,과장' },
  { id: '통지', label: '통지 / 안내', desc: '공고·알림 문체', cover: false, toc: false, pageNumbers: false, endMark: false, approval: '' },
  { id: '회의록', label: '회의록', desc: '줄간격 130%', cover: false, toc: false, pageNumbers: true, endMark: false, approval: '' },
  { id: '보도자료', label: '보도자료', desc: '머리박스·담당 표', cover: false, toc: false, pageNumbers: false, endMark: false, approval: '' },
];

export const SAMPLE_BY_PRESET = {
  개조식: `# 2026년 주요업무 추진계획

## 추진배경
- 현장 민원 처리 시간을 단축하고 문서 유통을 표준화한다
- 한글·PDF·엑셀이 섞인 접수 문서를 한 흐름으로 관리한다

## 추진계획
1. 수신 문서를 포맷과 무관하게 마크다운으로 변환
2. 신구대조로 개정 전후를 표로 정리
3. 양식 누름틀을 채워 기안문을 즉시 시행

| 구분 | 내용 | 시기 |
| --- | --- | --- |
| 1단계 | 변환·일괄 처리 정착 | 1분기 |
| 2단계 | 공문서 생성·검수 | 2분기 |
| 3단계 | 마스킹·날인 자동화 | 3분기 |

<right>출처: 내부 업무계획</right>
`,
  보고서: `# 문서 자동화 도입 검토보고

## 검토 개요
- 수신 문서의 포맷이 HWP·PDF·엑셀로 혼재한다
- 수기 재작성에 따른 오탈자와 지연이 반복된다

## 검토 의견
1. 변환·대조·양식 채우기를 한 흐름으로 묶는다
2. 생성 결과는 표기법 검수 후 시행한다
`,
  기안문: `# 문서 처리 체계 개선 계획 수립

수신 부서의 문서 접수부터 시행까지 소요 시간이 길어 업무 부담이 누적되고 있음.

이에 한글·PDF·스프레드시트 문서를 하나의 흐름으로 처리하는 체계를 마련하고자 함.

1. 수신 문서를 즉시 변환하여 공유한다
2. 신구대조로 개정 사항을 명확히 한다
3. 표준 기안문 서식으로 시행한다
`,
  계획서: `# 2026년 문서 업무 효율화 계획

## 목표
- 접수부터 시행까지 처리 시간을 단축한다
- 서식 오류와 재작성 횟수를 줄인다

## 추진 일정
1. 1분기: 변환·일괄 처리 정착
2. 2분기: 공문서 생성·검수
3. 3분기: 마스킹·날인 자동화
`,
  통지: `# 문서 접수 창구 운영 안내

다음 달부터 수신 문서는 변환 후 공유 폴더에 올립니다.

1. 대상: 부서 접수 문서 전부
2. 형식: HWP, HWPX, PDF, 엑셀
3. 문의: 문서담당
`,
  회의록: `# 문서 업무 개선 실무회의

- 일시: 2026. 9. 2. 14:00
- 장소: 상황실
- 안건: 변환·생성·검수 역할 분담

1. 변환은 수신 당일 처리한다
2. 생성본은 검수 후 시행한다
3. 다음 회의는 2주 뒤 개최한다
`,
  보도자료: `# 문서 처리 자동화 체계 도입

우리 기관은 한글·PDF·엑셀로 흩어진 문서를 한 흐름으로 처리하는 체계를 도입한다.

주요 내용
1. 수신 문서를 즉시 마크다운으로 변환
2. 신구대조와 양식 채우기 지원
3. 공문서 생성·검수까지 한 화면에서 처리
`,
};

export const SAMPLE_MARKDOWN = SAMPLE_BY_PRESET.개조식;
