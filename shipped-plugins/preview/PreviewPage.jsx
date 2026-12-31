import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

export default function PreviewPage() {
  const { toast, node } = useToast();
  const [file, setFile] = useState();
  const [highlights, setHighlights] = useState('');
  const [reflow, setReflow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [svg, setSvg] = useState(null);
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);

  async function render(target = file) {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const result = await kordoc.render({
        filePath: target,
        highlights: highlights.split(',').map((item) => item.trim()).filter(Boolean),
        reflow,
      });
      setSvg(result.svg);
      setMeta(result);
      toast(`조판 ${result.pageCount ?? 1}쪽`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>한컴 없이 미리보기</h2>
        <p>한컴 없이 HWPX 조판을 SVG로 재현합니다. 캐시가 없는 생성본은 reflow 엔진이 맞춥니다.</p>
      </div>
      <DropZone
        label="HWPX를 올리면 조판합니다"
        value={file}
        onPaths={(paths) => {
          setFile(paths[0]);
          void render(paths[0]);
        }}
      />
      <div className="toolbar">
        <input className="field grow" placeholder="검색어 형광펜, 쉼표로 구분" value={highlights} onChange={(e) => setHighlights(e.target.value)} />
        <label className="check"><input type="checkbox" checked={reflow} onChange={(e) => setReflow(e.target.checked)} />reflow</label>
        <button type="button" className="btn primary" disabled={!file || busy} onClick={() => void render()}>{busy ? '조판 중…' : '다시 그리기'}</button>
      </div>
      {meta && (
        <div className="chips">
          <span className="chip">{meta.pageCount ?? 1}쪽</span>
          {meta.width && <span className="chip">{Math.round(meta.width)}×{Math.round(meta.height ?? 0)}pt</span>}
        </div>
      )}
      {error && <div className="error">{error}</div>}
      {svg && <div className="svg-frame" dangerouslySetInnerHTML={{ __html: svg }} />}
      {node}
    </section>
  );
}
