import { marked } from 'marked';
import { useMemo, useState } from 'react';

marked.setOptions({ gfm: true, breaks: true });

/** @param {{ markdown: string, maxHeight?: string }} props */
export function MarkdownPane({ markdown, maxHeight }) {
  const [mode, setMode] = useState('preview');
  const html = useMemo(() => marked.parse(markdown || ''), [markdown]);

  return (
    <div>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <button type="button" className={`btn ${mode === 'preview' ? 'primary' : 'ghost'}`} onClick={() => setMode('preview')}>미리보기</button>
        <button type="button" className={`btn ${mode === 'raw' ? 'primary' : 'ghost'}`} onClick={() => setMode('raw')}>원문</button>
      </div>
      {mode === 'preview' ? (
        <div className="preview-md" style={maxHeight ? { maxHeight } : undefined} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="md-raw" style={maxHeight ? { maxHeight } : undefined}>{markdown}</pre>
      )}
    </div>
  );
}
