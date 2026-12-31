import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { SAMPLE_MARKDOWN } from '../_kordoc/presets.js';
import { errorMessage } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

export default function LintPage() {
  const { toast, node } = useToast();
  const [text, setText] = useState(SAMPLE_MARKDOWN);
  const [munche, setMunche] = useState(true);
  const [findings, setFindings] = useState([]);
  const [error, setError] = useState(null);

  async function fromFile(filePath) {
    const parsed = await kordoc.parse(filePath);
    if (!parsed.success || !parsed.markdown) throw new Error(parsed.error || '파싱 실패');
    setText(parsed.markdown);
    return parsed.markdown;
  }

  async function run(source = text) {
    setError(null);
    try {
      const result = await kordoc.lint(source, munche);
      const all = [...(result.gongmun ?? []), ...(result.munche ?? [])];
      setFindings(all);
      toast(all.length ? `지적 ${all.length}건` : '지적 사항이 없습니다');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>표기법 검수</h2>
        <p>날짜·금액·붙임 표기 13룰과 개조식 문체 룰을 원고에 바로 적용합니다.</p>
      </div>
      <DropZone
        label="문서에서 원고를 뽑을 수도 있습니다"
        onPaths={async (paths) => {
          try {
            const md = await fromFile(paths[0]);
            await run(md);
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      />
      <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="toolbar">
        <label className="check"><input type="checkbox" checked={munche} onChange={(e) => setMunche(e.target.checked)} />문체 검수</label>
        <button type="button" className="btn primary" onClick={() => void run()}>검수</button>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card">
        {findings.length === 0 && <p className="muted">검수 결과가 여기 쌓입니다.</p>}
        {findings.map((item, index) => (
          <div className="diff-item modified" key={index}>
            <div className="chips">
              <span className="chip gold">{item.rule ?? item.code ?? 'rule'}</span>
              {item.line != null && <span className="chip">{item.line}행</span>}
              {item.severity && <span className="chip">{item.severity}</span>}
            </div>
            <p>{item.message}</p>
            {item.suggest ? <p className="muted">→ {String(item.suggest)}</p> : null}
          </div>
        ))}
      </div>
      {node}
    </section>
  );
}
