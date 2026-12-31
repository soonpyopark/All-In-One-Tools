/**
 * 활동현황(지원건수) 표준 열 · 옛 서식 별칭.
 */

/** 질의ㆍ응답 6칸 (엑셀 소계1) */
export const QA_COLUMNS = [
  '질의ㆍ응답_전화',
  '질의ㆍ응답_문자',
  '질의ㆍ응답_메일',
  '질의ㆍ응답_메신저',
  '질의ㆍ응답_원격',
  '질의ㆍ응답_기타',
];

/** 기타 지원 4칸 (엑셀 소계2) */
export const SUPPORT_COLUMNS = ['기능점검', '학교 방문지원', '연수지원', '기타'];

/** 엑셀에 쓰는 수치 열 순서 (소계·합계·계 제외) */
export const DATA_COLUMNS = [...QA_COLUMNS, ...SUPPORT_COLUMNS];

/**
 * 헤더 정규화 후 → 표준 열 이름.
 * 긴 별칭을 먼저 매칭하도록 길순 정렬해 사용한다.
 * @type {Record<string, string>}
 */
export const HEADER_ALIASES = {
  // 질의ㆍ응답
  질의응답_전화: '질의ㆍ응답_전화',
  '질의응답 전화': '질의ㆍ응답_전화',
  '질의·응답_전화': '질의ㆍ응답_전화',
  '질의ㆍ응답_전화': '질의ㆍ응답_전화',
  전화: '질의ㆍ응답_전화',
  질의응답_문자: '질의ㆍ응답_문자',
  '질의ㆍ응답_문자': '질의ㆍ응답_문자',
  문자: '질의ㆍ응답_문자',
  SMS: '질의ㆍ응답_문자',
  질의응답_메일: '질의ㆍ응답_메일',
  '질의ㆍ응답_메일': '질의ㆍ응답_메일',
  메일: '질의ㆍ응답_메일',
  이메일: '질의ㆍ응답_메일',
  e메일: '질의ㆍ응답_메일',
  질의응답_메신저: '질의ㆍ응답_메신저',
  '질의ㆍ응답_메신저': '질의ㆍ응답_메신저',
  메신저: '질의ㆍ응답_메신저',
  톡: '질의ㆍ응답_메신저',
  카톡: '질의ㆍ응답_메신저',
  질의응답_원격: '질의ㆍ응답_원격',
  '질의ㆍ응답_원격': '질의ㆍ응답_원격',
  원격: '질의ㆍ응답_원격',
  원격지원: '질의ㆍ응답_원격',
  질의응답_기타: '질의ㆍ응답_기타',
  '질의ㆍ응답_기타': '질의ㆍ응답_기타',
  // 단독 '기타' 는 문맥(상위 헤더)으로 구분

  기능점검: '기능점검',
  기능_점검: '기능점검',
  '기능 점검': '기능점검',

  '학교 방문지원': '학교 방문지원',
  학교방문지원: '학교 방문지원',
  방문지원: '학교 방문지원',
  학교방문: '학교 방문지원',
  방문: '학교 방문지원',

  연수지원: '연수지원',
  연수: '연수지원',
  '연수 지원': '연수지원',

  // 합계 칸
  계: '__TOTAL__',
  합계: '__TOTAL__',
  총계: '__TOTAL__',
  합: '__TOTAL__',
};

/**
 * @param {string} text
 */
export function normalizeHeaderKey(text) {
  return String(text ?? '')
    .replace(/\s+/g, '')
    .replace(/[･·・]/g, 'ㆍ')
    .replace(/[_‐‑‒–—―]/g, '_')
    .trim();
}

/**
 * @param {string} top  상위(병합) 헤더
 * @param {string} sub  하위 헤더
 * @returns {string | null} 표준 열 또는 '__TOTAL__' 또는 null
 */
export function mapHeaderToCanonical(top, sub) {
  const t = normalizeHeaderKey(top);
  const s = normalizeHeaderKey(sub);
  const combined = s ? `${t}_${s}` : t;

  const tryKeys = [combined, s, t].filter(Boolean);
  for (const key of tryKeys) {
    if (HEADER_ALIASES[key]) return HEADER_ALIASES[key];
  }

  // 질의ㆍ응답 그룹 아래 '기타'
  if ((t.includes('질의') && t.includes('응답')) || t === '질의응답') {
    if (s === '기타' || combined.endsWith('_기타')) return '질의ㆍ응답_기타';
    if (s === '전화') return '질의ㆍ응답_전화';
    if (s === '문자') return '질의ㆍ응답_문자';
    if (s === '메일' || s === '이메일') return '질의ㆍ응답_메일';
    if (s === '메신저' || s === '톡') return '질의ㆍ응답_메신저';
    if (s === '원격') return '질의ㆍ응답_원격';
  }

  // 상위가 비어 있고 하위/단독이 '기타' → 지원 기타
  if (s === '기타' || t === '기타' || t === '기타지원') return '기타';

  // 퍼지: 포함 매칭 (옛 서식)
  const blob = combined.toLowerCase();
  if (blob.includes('전화')) return '질의ㆍ응답_전화';
  if (blob.includes('문자') || blob.includes('sms')) return '질의ㆍ응답_문자';
  if (blob.includes('메일') || blob.includes('email')) return '질의ㆍ응답_메일';
  if (blob.includes('메신저') || blob.includes('톡')) return '질의ㆍ응답_메신저';
  if (blob.includes('원격')) return '질의ㆍ응답_원격';
  if (blob.includes('기능') && blob.includes('점검')) return '기능점검';
  if (blob.includes('방문')) return '학교 방문지원';
  if (blob.includes('연수')) return '연수지원';
  if (blob === '계' || blob === '합계' || blob === '총계') return '__TOTAL__';

  return null;
}

/**
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseCount(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  const text = String(raw).replace(/,/g, '').replace(/\s+/g, '').trim();
  if (!text || text === '-' || text === '—') return 0;
  if (!/^-?\d+$/.test(text)) return null;
  return Number(text);
}

/** @typedef {'ok' | 'partial' | 'mismatch' | 'no_table' | 'error'} ExtractStatus */

/**
 * @param {Record<string, number>} values canonical → count
 * @param {number | null} docTotal 한글 표의 계
 * @param {string[]} unmappedHeaders
 * @param {string[]} missingColumns
 */
export function judgeStatus(values, docTotal, unmappedHeaders, missingColumns) {
  const mappedSum = DATA_COLUMNS.reduce((sum, key) => sum + (values[key] ?? 0), 0);
  const hasAny = DATA_COLUMNS.some((key) => key in values);
  if (!hasAny) return { status: /** @type {ExtractStatus} */ ('no_table'), mappedSum, note: '지원건수 표를 찾지 못했습니다.' };

  let status = /** @type {ExtractStatus} */ ('ok');
  /** @type {string[]} */
  const notes = [];

  if (missingColumns.length) {
    status = 'partial';
    notes.push(`미인식·누락 열: ${missingColumns.join(', ')}`);
  }
  if (unmappedHeaders.length) {
    status = status === 'ok' ? 'partial' : status;
    notes.push(`매핑 안 된 헤더: ${unmappedHeaders.join(', ')}`);
  }
  if (docTotal != null && mappedSum !== docTotal) {
    status = 'mismatch';
    notes.push(`추출합 ${mappedSum} ≠ 문서 계 ${docTotal}`);
  } else if (docTotal == null) {
    status = status === 'ok' ? 'partial' : status;
    notes.push('문서 계(합계) 칸을 찾지 못해 대조를 건너뜁니다.');
  }

  return { status, mappedSum, note: notes.join(' / ') || '' };
}
