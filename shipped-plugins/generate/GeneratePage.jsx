import { useEffect, useRef, useState } from 'react';
import { useToast } from '../_kordoc/useToast.jsx';
import { PRESETS, SAMPLE_BY_PRESET, SAMPLE_MARKDOWN } from '../_kordoc/presets.js';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

function applyDefaults(item) {
  return {
    preset: item.id,
    cover: item.cover,
    toc: item.toc,
    pageNumbers: item.pageNumbers,
    endMark: item.endMark,
    approval: item.approval,
  };
}

export default function GeneratePage() {
  const { toast, node } = useToast();
  const initial = applyDefaults(PRESETS[0]);
  const [markdown, setMarkdown] = useState(SAMPLE_MARKDOWN);
  const [preset, setPreset] = useState(initial.preset);
  const [org, setOrg] = useState('');
  const [date, setDate] = useState('');
  const [approval, setApproval] = useState(initial.approval);
  const [toc, setToc] = useState(initial.toc);
  const [cover, setCover] = useState(initial.cover);
  const [pageNumbers, setPageNumbers] = useState(initial.pageNumbers);
  const [endMark, setEndMark] = useState(initial.endMark);
  const [busy, setBusy] = useState(false);
  const [svg, setSvg] = useState(null);
  const [error, setError] = useState(null);
  const previewSeq = useRef(0);
  const selected = PRESETS.find((item) => item.id === preset) ?? PRESETS[0];

  function sampleFor(id) {
    return SAMPLE_BY_PRESET[id] ?? SAMPLE_MARKDOWN;
  }

  function loadSample(id = preset) {
    const next = sampleFor(id);
    setMarkdown(next);
    toast(`${PRESETS.find((item) => item.id === id)?.label ?? id} 샘플을 넣었습니다`);
    queueMicrotask(() => { void previewWith(next, id); });
  }

  async function previewWith(nextMarkdown = markdown, nextPreset = preset) {
    const seq = ++previewSeq.current;
    setBusy(true);
    setError(null);
    try {
      const rendered = await kordoc.render({
        markdown: nextMarkdown,
        preset: nextPreset,
        org: org || undefined,
        date: date || undefined,
        approval: approval.split(',').map((item) => item.trim()).filter(Boolean),
        toc,
        cover,
        pageNumbers,
        endMark,
        reflow: true,
      });
      if (seq !== previewSeq.current) return;
      setSvg(rendered.svg);
    } catch (err) {
      if (seq !== previewSeq.current) return;
      setError(errorMessage(err));
    } finally {
      if (seq === previewSeq.current) setBusy(false);
    }
  }

  function selectPreset(item) {
    if (item.id === preset) return;
    const next = applyDefaults(item);
    setPreset(next.preset);
    setCover(next.cover);
    setToc(next.toc);
    setPageNumbers(next.pageNumbers);
    setEndMark(next.endMark);
    setApproval(next.approval);
    if (Object.values(SAMPLE_BY_PRESET).includes(markdown)) setMarkdown(sampleFor(item.id));
    toast(`${item.label} 프리셋을 적용했습니다`);
  }

  useEffect(() => {
    void previewWith();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, cover, toc, pageNumbers, endMark, approval, org, date]);

  async function generate() {
    const output = await kordoc.saveFile({
      defaultPath: `${selected.label}.hwpx`,
      filters: [{ name: 'HWPX', extensions: ['hwpx'] }],
    });
    if (!output) return;
    setBusy(true);
    setError(null);
    try {
      await kordoc.generate({
        markdown,
        preset,
        org: org || undefined,
        date: date || undefined,
        approval: approval.split(',').map((item) => item.trim()).filter(Boolean),
        toc,
        cover,
        pageNumbers,
        endMark,
        outputPath: output,
      });
      toast(`HWPX를 만들었습니다: ${fileName(output)}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page gen-page">
      <div className="page-head page-head-row">
        <div>
          <h2>공문서 생성</h2>
          <p>마크다운을 정부 표준 프리셋 HWPX로 만듭니다. 표지·목차·결재란·쪽번호는 서식에서 맞춥니다.</p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn" onClick={() => loadSample()}>샘플 불러오기</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void previewWith()}>조판 다시 그리기</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void generate()}>
            {busy ? '생성 중…' : 'HWPX로 저장'}
          </button>
        </div>
      </div>
      <div className="card gen-setup">
        <div className="gen-setup-head">
          <h3>서식</h3>
          <span className="muted">{selected.label} — {selected.desc}</span>
        </div>
        <div className="preset-pills">
          {PRESETS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`preset-pill ${preset === item.id ? 'active' : ''}`}
              onClick={() => selectPreset(item)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="gen-fields">
          <label className="labeled">
            <span>기관명</span>
            <input className="field" placeholder="예: ○○부" value={org} onChange={(e) => setOrg(e.target.value)} />
          </label>
          <label className="labeled">
            <span>날짜</span>
            <input className="field" placeholder="2026. 9. 2." value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="labeled">
            <span>결재란</span>
            <input className="field" placeholder="담당, 팀장, 과장" value={approval} onChange={(e) => setApproval(e.target.value)} />
          </label>
        </div>
        <div className="gen-flags">
          <button type="button" className={`opt-chip ${cover ? 'on' : ''}`} onClick={() => setCover(!cover)}>표지</button>
          <button type="button" className={`opt-chip ${toc ? 'on' : ''}`} onClick={() => setToc(!toc)}>목차</button>
          <button type="button" className={`opt-chip ${pageNumbers ? 'on' : ''}`} onClick={() => setPageNumbers(!pageNumbers)}>쪽번호</button>
          <button type="button" className={`opt-chip ${endMark ? 'on' : ''}`} onClick={() => setEndMark(!endMark)}>끝.</button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="grid-2 gen-workspace">
        <div className="card gen-pane">
          <h3>원고</h3>
          <textarea className="field" value={markdown} onChange={(e) => setMarkdown(e.target.value)} spellCheck={false} />
        </div>
        <div className="card gen-pane">
          <h3>한컴 조판 · {selected.label}{busy ? ' · 그리는 중' : ''}</h3>
          {svg
            ? <div className="svg-frame" dangerouslySetInnerHTML={{ __html: svg }} />
            : <p className="muted">{busy ? '선택한 서식으로 조판하는 중입니다.' : '서식을 고르면 여기에 조판이 나타납니다.'}</p>}
        </div>
      </div>
      {node}
    </section>
  );
}
