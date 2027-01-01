const fields = {
  기관: 'a', 부서: 'd', 담당: 'g', 직위: 't', 담당자: 'n', 전화: 'p', 전화번호: 'p', 업무: 'w',
};

function normalize(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function phoneMatches(phone, term) {
  const numbers = String(phone ?? '').match(/\+?\d[\d()\s-]*/g) ?? [];
  return numbers.some(number => {
    const digits = number.replace(/\D/g, '');
    const parts = number.match(/\d+/g) ?? [];
    const local = parts.length >= 3 ? parts.slice(-2).join('') : digits.replace(/^0(?:[2-6]\d|2)/, '');
    // 예: 053-231-0674 → 지역번호 없는 2310674, 내선 별칭 10674.
    const extension = local.length === 7 ? local.slice(2) : '';
    return digits.includes(term) || extension === term;
  });
}

export function makeMatcher(expression) {
  const clauses = [[]];
  for (const [token] of expression.matchAll(/\||(?:[^\s|" ]+)?"[^"]*"|[^\s|]+/g)) {
    if (token === '|') {
      clauses.push([]);
      continue;
    }
    const exclude = token.startsWith('-') && token.length > 1;
    const body = exclude ? token.slice(1) : token;
    const colon = body.indexOf(':');
    const prefix = body.slice(0, colon);
    const field = colon > 0 && Object.hasOwn(fields, prefix) ? fields[prefix] : '';
    const value = normalize((field ? body.slice(colon + 1) : body).replace(/^"|"$/g, ''));
    if (!value) continue;
    const number = /^[+\d\s()-]+$/.test(value) ? value.replace(/\D/g, '') : '';
    clauses.at(-1).push(contact => {
      const found = number && (!field || field === 'p')
        ? phoneMatches(contact.p, number)
        : (field ? [field] : Object.values(fields)).some(key => normalize(contact[key]).includes(value));
      return found !== exclude;
    });
  }
  const active = clauses.filter(clause => clause.length);
  return contact => !active.length || active.some(clause => clause.every(test => test(contact)));
}

export function workLines(value) {
  return String(value ?? '')
    .replace(/\r/g, '')
    .replace(/[ \t]+(?=[◦○●•▪▫ㅇ]\s*)/g, '\n')
    .replace(/[ \t]+(?=[oO](?:\s|[가-힣]))/g, '\n')
    .replace(/[ \t]+(?=[-–—](?:\s|[가-힣]))/g, '\n')
    .replace(/[ \t]+(?=\d+[.)]\s+)/g, '\n')
    .split('\n').map(line => line.trim()).filter(Boolean);
}
