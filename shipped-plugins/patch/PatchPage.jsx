import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

export default function PatchPage() {
  const { toast, node } = useToast();
  const [file, setFile] = useState();
  const [markdown, setMarkdown] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);

  async function load(target) {
    setBusy(true);
    setError(null);
    try {
      const parsed = await kordoc.parse(target);
      if (!parsed.success || !parsed.markdown) throw new Error(parsed.error || '파싱 실패');
      setMarkdown(parsed.markdown);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!file) return;
    const output = await kordoc.saveFile({
      defaultPath: file.replace(/(\.[^.]+)$/, '_patched$1'),
      filters: [{ name: '한글', extensions: ['hwpx', 'hwp'] }],
    });
    if (!output) return;
    setBusy(true);
    try {
      const result = await kordoc.patch({ originalPath: file, markdown, outputPath: output });
      setReport(result);
      if (!result.success) throw new Error(result.error || '패치 실패');
      toast(`${result.applied}건 반영 · ${fileName(output)}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>서식 보존 편집</h2>
        <p>원본 HWP/HWPX를 마크다운으로 열어 글만 고칩니다. 서식은 그대로 두고 반영합니다.</p>
      </div>
      <DropZone
        label="원본 한글 파일"
        value={file}
        onPaths={(paths) => {
          setFile(paths[0]);
          void load(paths[0]);
        }}
      />
      <textarea className="field" value={markdown} onChange={(e) => setMarkdown(e.target.value)} placeholder="원본을 열면 여기에 마크다운이 올라옵니다." />
      <div className="toolbar">
        <button type="button" className="btn primary" disabled={!file || !markdown || busy} onClick={() => void apply()}>
          {busy ? '패치 중…' : '원본 서식에 반영'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {report && (
        <div className="card">
          <div className="chips">
            <span className="chip ok">적용 {report.applied ?? 0}</span>
            <span className="chip warn">건너뜀 {report.skipped?.length ?? 0}</span>
          </div>
          {report.skipped?.map((item, index) => <p className="muted" key={index}>{item.reason}</p>)}
        </div>
      )}
      {node}
    </section>
  );
}
