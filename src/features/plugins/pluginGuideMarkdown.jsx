/**
 * 개발 안내 md 를 화면 블록으로 나눈다.
 * 외부 마크다운 라이브러리 없이 안내 문서에 쓰는 문법만 처리한다.
 */

/** @param {string} text */
function inlineParts(text) {
  const parts = [];
  const source = String(text ?? '');
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match = re.exec(source);
  while (match) {
    if (match.index > last) parts.push({ type: 'text', value: source.slice(last, match.index) });
    const token = match[0];
    if (token.startsWith('**')) parts.push({ type: 'strong', value: token.slice(2, -2) });
    else parts.push({ type: 'code', value: token.slice(1, -1) });
    last = match.index + token.length;
    match = re.exec(source);
  }
  if (last < source.length) parts.push({ type: 'text', value: source.slice(last) });
  return parts;
}

/** @param {string} text */
export function parseGuideMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  /** @type {Array<Record<string, unknown>>} */
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const body = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) {
        body.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, value: body.join('\n') });
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, value: heading[2] });
      i += 1;
      continue;
    }
    if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      const ordered = /^\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\d+\.\s+/.test(lines[i]) : /^[-*]\s+/.test(lines[i]))) {
        items.push(lines[i].replace(ordered ? /^\d+\.\s+/ : /^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', items });
      continue;
    }
    const para = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^[-*]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i])
    ) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'p', value: para.join(' ') });
  }
  return blocks;
}

function Inline({ text }) {
  return inlineParts(text).map((part, index) => {
    if (part.type === 'strong') {
      return (
        <strong key={index} className="font-semibold text-slate-900">
          {part.value}
        </strong>
      );
    }
    if (part.type === 'code') {
      return (
        <code key={index} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[12px] text-slate-800">
          {part.value}
        </code>
      );
    }
    return <span key={index}>{part.value}</span>;
  });
}

/** @param {{ text: string }} props */
export default function PluginGuideMarkdown({ text }) {
  const blocks = parseGuideMarkdown(text);
  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-700">
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          const Tag = block.level === 1 ? 'h1' : block.level === 2 ? 'h2' : 'h3';
          const size = block.level === 1 ? 'text-xl' : block.level === 2 ? 'text-base' : 'text-sm';
          return (
            <Tag key={index} className={`m-0 font-semibold text-slate-900 ${size}`}>
              <Inline text={String(block.value ?? '')} />
            </Tag>
          );
        }
        if (block.type === 'code') {
          return (
            <pre
              key={index}
              className="m-0 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[12px] leading-5 text-slate-800"
            >
              {String(block.value ?? '')}
            </pre>
          );
        }
        if (block.type === 'ul' || block.type === 'ol') {
          const Tag = block.type === 'ol' ? 'ol' : 'ul';
          const items = Array.isArray(block.items) ? block.items : [];
          return (
            <Tag
              key={index}
              className={`m-0 space-y-1 pl-5 ${block.type === 'ol' ? 'list-decimal' : 'list-disc'}`}
            >
              {items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <Inline text={String(item)} />
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={index} className="m-0">
            <Inline text={String(block.value ?? '')} />
          </p>
        );
      })}
    </div>
  );
}
