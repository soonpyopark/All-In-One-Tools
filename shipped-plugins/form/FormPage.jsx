import { useEffect, useState } from 'react';
import { DropZone } from '../_kordoc/DropZone.jsx';
import { useToast } from '../_kordoc/useToast.jsx';
import { errorMessage, fileName } from '../_kordoc/format.js';
import { kordoc } from '../_kordoc/kordocApi.js';

function asList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray(value.fields)) return value.fields;
  return [];
}

/** 서식 제목의 괄호 안 설명을 다음 줄에 둔다. */
function templateCaption(item) {
  const name = String(item?.name ?? '');
  const match = /^(.*?)(\s*\([^)]+\))\s*$/.exec(name);
  if (match) {
    return { title: match[1].trim(), note: match[2].trim() };
  }
  if (item?.description) {
    return { title: name, note: `(${item.description})` };
  }
  return { title: name, note: '' };
}

export default function FormPage() {
  const { toast, node } = useToast();
  const [templates, setTemplates] = useState([]);
  const [template, setTemplate] = useState();
  const [file, setFile] = useState();
  const [fields, setFields] = useState([]);
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confidence, setConfidence] = useState();

  useEffect(() => {
    void kordoc.templates().then(setTemplates).catch(() => {
      setTemplates([
        { id: 'gian', name: '일반기안문', description: '별지 제1호서식' },
        { id: 'gian-simple', name: '간이기안문', description: '별지 제2호서식' },
      ]);
    });
  }, []);

  async function inspect(next) {
    const payload = next ?? { filePath: file, template };
    if (!payload.filePath && !payload.template) return;
    setBusy(true);
    setError(null);
    try {
      const info = await kordoc.inspectForm(payload);
      const clickHere = asList(info.clickHere);
      const merged = [];
      const seen = new Set();
      for (const item of [
        ...asList(info.schema?.fields),
        ...asList(info.fields),
        ...clickHere.map((entry) => ({
          label: entry.name ?? entry.placeholder ?? '필드',
          value: entry.value,
          empty: !entry.value,
        })),
      ]) {
        if (!item.label || seen.has(item.label)) continue;
        seen.add(item.label);
        merged.push(item);
      }
      setFields(merged);
      setConfidence(info.confidence);
      setValues(Object.fromEntries(merged.map((item) => [item.label, item.value ?? ''])));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function fill() {
    const output = await kordoc.saveFile({
      defaultPath: '작성완료.hwpx',
      filters: [{ name: 'HWPX', extensions: ['hwpx'] }, { name: 'Markdown', extensions: ['md'] }],
    });
    if (!output) return;
    setBusy(true);
    try {
      const format = output.endsWith('.md') ? 'markdown' : file?.endsWith('.hwpx') || template ? 'hwpx-preserve' : 'hwpx';
      await kordoc.fill({ filePath: file, template, values, outputPath: output, format });
      toast(`채웠습니다: ${fileName(output)}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h2>양식 채우기</h2>
        <p>라벨-값 칸과 누름틀을 읽어 원본 서식을 유지한 채 기입합니다. 내장 기안문 서식도 파일 없이 쓸 수 있습니다.</p>
      </div>
      <div className="grid-2">
        <div className="card">
          <h3>내장 서식</h3>
          {templates.map((item) => {
            const caption = templateCaption(item);
            return (
              <button
                key={item.id}
                type="button"
                className={`btn tpl-btn ${template === item.id ? 'primary' : ''}`}
                onClick={() => {
                  setTemplate(item.id);
                  setFile(undefined);
                  void inspect({ template: item.id });
                }}
              >
                <span>
                  <span className="tpl-title">{caption.title}</span>
                  {caption.note ? <span className="tpl-note">{caption.note}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
        <DropZone
          label="또는 양식 파일을 엽니다"
          value={file}
          onPaths={(paths) => {
            setFile(paths[0]);
            setTemplate(undefined);
            void inspect({ filePath: paths[0] });
          }}
        />
      </div>
      <div className="toolbar">
        <button type="button" className="btn" disabled={busy || (!file && !template)} onClick={() => void inspect()}>필드 다시 읽기</button>
        <button type="button" className="btn primary" disabled={busy || fields.length === 0} onClick={() => void fill()}>채워서 저장</button>
        {confidence != null && <span className="chip gold">확신도 {(confidence * 100).toFixed(0)}%</span>}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card">
        {fields.length === 0 && <p className="muted">서식을 열면 채울 칸이 여기 나타납니다.</p>}
        <table className="table">
          <tbody>
            {fields.map((field) => (
              <tr key={field.label}>
                <td style={{ width: 220 }}>
                  {field.label}
                  {field.required ? <span className="chip danger">필수</span> : null}
                </td>
                <td>
                  <input
                    className="field grow"
                    value={values[field.label] ?? ''}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.label]: e.target.value }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {node}
    </section>
  );
}
