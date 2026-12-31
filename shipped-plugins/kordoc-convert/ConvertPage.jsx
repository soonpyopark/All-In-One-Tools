import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { MarkdownPane } from '../_kordoc/MarkdownPane.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { FORMAT_CHIPS } from '../_kordoc/presets.js';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';
import { BatchPanel } from '../batch/BatchPage.jsx';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|tiff?|bmp|heic|heif|avif|pcx|dcx)$/i;

/** @param {string | undefined} target */
function isImagePath(target) {
  return Boolean(target && IMAGE_EXT_RE.test(target));
}

/** 문서 하나를 마크다운으로 바꾸는 칸. */
function SingleConvertPanel() {
  const { toast, node } = useToast();
  const [file, setFile] = useState();
  const [pages, setPages] = useState('');
  const [password, setPassword] = useState('');
  const [ocr, setOcr] = useState(false);
  const [ocrForce, setOcrForce] = useState(false);
  const [noTables, setNoTables] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState('doc');

  /** @param {string} nextPath */
  function selectFile(nextPath) {
    setFile(nextPath);
    if (isImagePath(nextPath)) setOcr(true);
  }

  async function run(target = file) {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const image = isImagePath(target);
      const parsed = await kordoc.parse(target, {
        pages: pages || undefined,
        password: password || undefined,
        // 이미지는 글 추출에 OCR이 필요 — 체크 안 해도 자동으로 켭니다
        ocr: ocrForce ? 'force' : (ocr || image ? true : undefined),
        tables: noTables ? false : undefined,
      });
      if (!parsed.success) {
        throw new Error(`${parsed.code ? `[${parsed.code}] ` : ''}${parsed.error || '문서를 읽지 못했습니다.'}`);
      }
      setResult(parsed);
      toast(`${fileName(target)} → ${parsed.fileType.toUpperCase()} · ${parsed.blockCount ?? 0}블록`);
    } catch (err) {
      setResult(null);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function save(kind) {
    if (!result) return;
    const defaultPath = file?.replace(/\.[^.]+$/, kind === 'md' ? '.md' : '.json');
    const output = await kordoc.saveFile({
      defaultPath,
      filters: kind === 'md'
        ? [{ name: 'Markdown', extensions: ['md'] }]
        : [{ name: 'JSON', extensions: ['json'] }],
    });
    if (!output) return;
    const text = kind === 'md' ? result.markdown : JSON.stringify(result, null, 2);
    await kordoc.saveText(output, text);
    toast(`저장했습니다: ${fileName(output)}`);
  }

  return (
    <>
      <div className="page-head">
        <h2>어떤 문서든 마크다운으로</h2>
        <p>HWP·HWPX·PDF·Office·이미지까지 kordoc이 구조와 표를 살려 변환합니다.</p>
      </div>
      <div className="chips">
        {FORMAT_CHIPS.map((item) => <span className="chip" key={item}>{item}</span>)}
      </div>
      <DropZone
        label="문서를 놓으면 바로 읽습니다"
        hint="hwp, hwpx, pdf, xlsx, docx, png, jpg … (이미지는 OCR로 글 추출)"
        value={file}
        onPaths={(paths) => {
          const next = paths[0];
          selectFile(next);
          void run(next);
        }}
      />
      <div className="toolbar">
        <input className="field" placeholder="페이지 1-3 / 1,5,8" value={pages} onChange={(e) => setPages(e.target.value)} />
        <input className="field" type="password" placeholder="열기 암호" value={password} onChange={(e) => setPassword(e.target.value)} />
        <label className="check"><input type="checkbox" checked={ocr || isImagePath(file)} onChange={(e) => setOcr(e.target.checked)} />OCR{isImagePath(file) ? ' (이미지)' : ''}</label>
        <label className="check"><input type="checkbox" checked={ocrForce} onChange={(e) => setOcrForce(e.target.checked)} />전 페이지 OCR</label>
        <label className="check"><input type="checkbox" checked={noTables} onChange={(e) => setNoTables(e.target.checked)} />표 감지 끄기</label>
        <button type="button" className="btn primary" disabled={!file || busy} onClick={() => void run()}>
          {busy ? (isImagePath(file) ? '이미지 OCR 중…' : '변환 중…') : '다시 변환'}
        </button>
        <button type="button" className="btn" disabled={!result} onClick={() => void save('md')}>MD 저장</button>
        <button type="button" className="btn" disabled={!result} onClick={() => void save('json')}>JSON 저장</button>
      </div>
      {busy && isImagePath(file) ? (
        <p className="muted" style={{ margin: 0 }}>
          첫 OCR 실행 시 인식 모델을 받느라 시간이 걸릴 수 있습니다.
        </p>
      ) : null}
      {error && <div className="error" style={{ whiteSpace: 'pre-wrap' }}>{error}</div>}
      {result && (
        <>
          <div className="chips">
            <span className="chip gold">{result.fileType.toUpperCase()}</span>
            {result.pageCount ? <span className="chip">{result.pageCount}쪽</span> : null}
            <span className="chip">{result.blockCount}블록</span>
          </div>
          <div className="toolbar">
            <button type="button" className={`btn ${tab === 'doc' ? 'primary' : 'ghost'}`} onClick={() => setTab('doc')}>문서</button>
            <button type="button" className={`btn ${tab === 'pages' ? 'primary' : 'ghost'}`} onClick={() => setTab('pages')}>쪽별</button>
            <button type="button" className={`btn ${tab === 'outline' ? 'primary' : 'ghost'}`} onClick={() => setTab('outline')}>개요</button>
          </div>
          {tab === 'doc' && <MarkdownPane markdown={result.markdown} />}
          {tab === 'pages' && (
            <div className="card">
              {(result.pages ?? []).length === 0 && <p className="muted">이 포맷은 쪽 단위 본문을 제공하지 않습니다.</p>}
              {(result.pages ?? []).map((page) => (
                <details key={page.pageNumber} open={page.pageNumber === 1}>
                  <summary>{page.pageNumber}쪽</summary>
                  <pre className="md-raw" style={{ maxHeight: 240 }}>{page.markdown || '(빈 쪽)'}</pre>
                </details>
              ))}
            </div>
          )}
          {tab === 'outline' && (
            <div className="card">
              {(result.outline ?? []).length === 0 && <p className="muted">개요 항목이 없습니다.</p>}
              <ul>
                {(result.outline ?? []).map((item, index) => (
                  <li key={index} style={{ marginLeft: ((item.level ?? 1) - 1) * 16 }}>
                    {item.text} {item.pageNumber ? <span className="muted">· {item.pageNumber}쪽</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {node}
    </>
  );
}

export default function ConvertPage() {
  const [mode, setMode] = useState(/** @type {'single' | 'batch'} */ ('single'));

  return (
    <section className="page">
      <div className="page-head">
        <h2>마크다운 변환</h2>
        <p>문서 하나를 읽거나, 여러 파일을 한 폴더의 마크다운으로 바꿉니다.</p>
      </div>
      <div className="preset-pills" role="tablist" aria-label="마크다운 변환 방식">
        <button
          type="button"
          role="tab"
          id="convert-tab-single"
          aria-controls="convert-panel-single"
          aria-selected={mode === 'single'}
          className={`preset-pill ${mode === 'single' ? 'active' : ''}`}
          onClick={() => setMode('single')}
        >
          문서 변환
        </button>
        <button
          type="button"
          role="tab"
          id="convert-tab-batch"
          aria-controls="convert-panel-batch"
          aria-selected={mode === 'batch'}
          className={`preset-pill ${mode === 'batch' ? 'active' : ''}`}
          onClick={() => setMode('batch')}
        >
          일괄 변환
        </button>
      </div>
      {/* 탭을 바꿔도 고른 파일과 변환 결과는 그대로 둔다. */}
      <div
        id="convert-panel-single"
        role="tabpanel"
        aria-labelledby="convert-tab-single"
        hidden={mode !== 'single'}
        className="convert-panel"
      >
        <SingleConvertPanel />
      </div>
      <div
        id="convert-panel-batch"
        role="tabpanel"
        aria-labelledby="convert-tab-batch"
        hidden={mode !== 'batch'}
        className="convert-panel"
      >
        <BatchPanel />
      </div>
    </section>
  );
}
