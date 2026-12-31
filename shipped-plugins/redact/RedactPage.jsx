import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { MarkdownPane } from '../_kordoc/MarkdownPane.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

export default function RedactPage() {
  const { toast, node } = useToast();
  const [file, setFile] = useState();
  const [text, setText] = useState('');
  const [maskChar, setMaskChar] = useState('●');
  const [result, setResult] = useState('');
  const [hits, setHits] = useState([]);
  const [error, setError] = useState(null);

  async function load(target) {
    const parsed = await kordoc.parse(target);
    if (!parsed.success || !parsed.markdown) throw new Error(parsed.error || '파싱 실패');
    setText(parsed.markdown);
  }

  async function run() {
    setError(null);
    try {
      const output = file
        ? await kordoc.saveFile({
            defaultPath: file.replace(/(\.[^.]+)$/, '_redacted$1'),
            filters: [{ name: '문서', extensions: ['hwpx', 'hwp', 'md'] }],
          })
        : undefined;
      const redacted = await kordoc.redact({
        filePath: file,
        text: file ? undefined : text,
        outputPath: output ?? undefined,
        maskChar,
      });
      setResult(redacted.text);
      setHits(redacted.hits ?? []);
      toast(redacted.outputPath ? `저장: ${fileName(redacted.outputPath)}` : `탐지 ${redacted.hits?.length ?? 0}건`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>개인정보 마스킹</h2>
        <p>주민번호·전화·이메일·카드·계좌를 찾습니다. 한글 원본이 있으면 서식 보존으로 가린 파일을 남깁니다.</p>
      </div>
      <DropZone
        label="마스킹할 문서"
        value={file}
        onPaths={(paths) => {
          setFile(paths[0]);
          void load(paths[0]).catch((err) => setError(errorMessage(err)));
        }}
      />
      {!file && <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="또는 텍스트를 붙여 넣으세요" />}
      <div className="toolbar">
        <input className="field" style={{ width: 80 }} value={maskChar} onChange={(e) => setMaskChar(e.target.value)} />
        <button type="button" className="btn primary" onClick={() => void run()}>마스킹</button>
        <span className="chip warn">자동 검출 보조 — 최종 확인 필수</span>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="chips">
        {hits.map((hit, index) => <span className="chip danger" key={index}>{hit.rule ?? 'hit'}</span>)}
      </div>
      {result && <MarkdownPane markdown={result} />}
      {node}
    </section>
  );
}
