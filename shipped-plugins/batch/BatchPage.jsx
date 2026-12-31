import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

/** 여러 문서를 한 폴더의 마크다운으로 바꾸는 일괄 변환 칸. */
export function BatchPanel() {
  const { toast, node } = useToast();
  const [files, setFiles] = useState([]);
  const [outputDir, setOutputDir] = useState();
  const [ocr, setOcr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);

  async function run() {
    if (!files.length || !outputDir) return;
    setBusy(true);
    setRows(files.map((file) => ({ file, status: '진행' })));
    try {
      const results = await kordoc.batchParse({
        files,
        outputDir,
        options: { ocr: ocr || undefined },
      });
      setRows(results.map((item) => ({
        file: item.file,
        status: item.ok ? '완료' : '실패',
        output: item.output,
        error: item.error,
      })));
      toast(`${results.filter((item) => item.ok).length}/${results.length}건 변환했습니다`);
    } catch (error) {
      toast(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const done = rows.filter((row) => row.status === '완료').length;

  return (
    <>
      <div className="page-head">
        <h2>일괄 변환</h2>
        <p>쌓인 문서를 한 폴더의 마크다운으로 떨어뜨립니다. 실패한 파일은 원인과 함께 남깁니다.</p>
      </div>
      <DropZone label="여러 파일을 한꺼번에" multiple value={files} onPaths={setFiles} />
      <div className="toolbar">
        <button
          type="button"
          className="btn"
          onClick={async () => {
            const folder = await kordoc.openFolder();
            if (folder) setOutputDir(folder);
          }}
        >
          {outputDir ? `출력: ${fileName(outputDir)}` : '출력 폴더 선택'}
        </button>
        <label className="check"><input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} />OCR</label>
        <button type="button" className="btn primary" disabled={!files.length || !outputDir || busy} onClick={() => void run()}>
          {busy ? '변환 중…' : `${files.length || 0}건 변환`}
        </button>
      </div>
      {rows.length > 0 && (
        <>
          <div className="progress"><span style={{ width: `${rows.length ? (done / rows.length) * 100 : 0}%` }} /></div>
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>파일</th><th>상태</th><th>결과</th></tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.file}>
                    <td>{fileName(row.file)}</td>
                    <td>
                      <span className={`chip ${row.status === '완료' ? 'ok' : row.status === '실패' ? 'danger' : ''}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="muted">
                      {row.output ? (
                        <button type="button" className="btn ghost" onClick={() => void kordoc.showItem(row.output)}>열기</button>
                      ) : row.error}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {node}
    </>
  );
}

export default function BatchPage() {
  return (
    <section className="page">
      <BatchPanel />
    </section>
  );
}
