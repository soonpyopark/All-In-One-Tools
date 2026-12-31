import { useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

export default function SealPage() {
  const { toast, node } = useToast();
  const [file, setFile] = useState();
  const [image, setImage] = useState();
  const [anchor, setAnchor] = useState('(인)');
  const [dx, setDx] = useState('0');
  const [dy, setDy] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [svg, setSvg] = useState(null);

  async function run() {
    if (!file || !image) return;
    const output = await kordoc.saveFile({
      defaultPath: file.replace(/(\.[^.]+)$/, '_sealed$1'),
      filters: [{ name: 'HWPX', extensions: ['hwpx'] }],
    });
    if (!output) return;
    setBusy(true);
    setError(null);
    try {
      await kordoc.seal({
        filePath: file,
        imagePath: image,
        outputPath: output,
        anchor,
        dxMm: Number(dx) || 0,
        dyMm: Number(dy) || 0,
      });
      const rendered = await kordoc.render({ filePath: output, reflow: true });
      setSvg(rendered.svg);
      toast(`날인했습니다: ${fileName(output)}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>도장 날인</h2>
        <p>“(인)”이나 “서명 또는 인” 같은 앵커 위에 도장 PNG를 부유로 올립니다.</p>
      </div>
      <div className="grid-2">
        <DropZone label="날인할 HWPX" value={file} onPaths={(paths) => setFile(paths[0])} />
        <DropZone label="도장 / 서명 이미지" value={image} onPaths={(paths) => setImage(paths[0])} />
      </div>
      <div className="toolbar">
        <input className="field" value={anchor} onChange={(e) => setAnchor(e.target.value)} placeholder="앵커 문구" />
        <input className="field" style={{ width: 90 }} value={dx} onChange={(e) => setDx(e.target.value)} placeholder="dx mm" />
        <input className="field" style={{ width: 90 }} value={dy} onChange={(e) => setDy(e.target.value)} placeholder="dy mm" />
        <button type="button" className="btn primary" disabled={!file || !image || busy} onClick={() => void run()}>
          {busy ? '날인 중…' : '날인 후 저장'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {svg && <div className="svg-frame" dangerouslySetInnerHTML={{ __html: svg }} />}
      {node}
    </section>
  );
}
