import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

export default function ComparePage() {
  const { toast, node } = useToast();
  const [oldPath, setOldPath] = useState();
  const [newPath, setNewPath] = useState();
  const [hideSame, setHideSame] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [stats, setStats] = useState(null);
  const [diffs, setDiffs] = useState([]);

  async function run() {
    if (!oldPath || !newPath) return;
    setBusy(true);
    setError(null);
    try {
      const result = await kordoc.compare(oldPath, newPath);
      setStats(result.stats);
      setDiffs(result.diffs);
      toast(`추가 ${result.stats.added} · 삭제 ${result.stats.removed} · 수정 ${result.stats.modified}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const visible = diffs.filter((item) => !hideSame || item.type !== 'unchanged');

  return (
    <section className="page">
      <div className="page-head">
        <h2>신구대조</h2>
        <p>두 문서의 추가·삭제·변경 블록을 한눈에 봅니다. 크로스 포맷(HWP↔HWPX)도 됩니다.</p>
      </div>
      <div className="grid-2">
        <DropZone label="이전 문서" value={oldPath} onPaths={(paths) => setOldPath(paths[0])} />
        <DropZone label="이후 문서" value={newPath} onPaths={(paths) => setNewPath(paths[0])} />
      </div>
      <div className="toolbar">
        <label className="check"><input type="checkbox" checked={hideSame} onChange={(e) => setHideSame(e.target.checked)} />동일 숨김</label>
        <button type="button" className="btn primary" disabled={!oldPath || !newPath || busy} onClick={() => void run()}>
          {busy ? '대조 중…' : '대조'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {stats && (
        <div className="chips">
          <span className="chip ok">추가 {stats.added}</span>
          <span className="chip danger">삭제 {stats.removed}</span>
          <span className="chip gold">수정 {stats.modified}</span>
          <span className="chip">동일 {stats.unchanged}</span>
        </div>
      )}
      {visible.map((item, index) => (
        <div className={`diff-item ${item.type}`} key={index}>
          {item.beforeText ? <p>{item.beforeText}</p> : null}
          {item.afterText && item.afterText !== item.beforeText ? <p>{item.afterText}</p> : null}
        </div>
      ))}
      {node}
    </section>
  );
}
