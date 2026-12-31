import { useState } from 'react';
import { fileName } from './format.js';
import { kordoc } from './kordocApi.js';
import { pathsFromDropEvent } from './dropPaths.js';

/**
 * @param {{
 *   label: string,
 *   hint?: string,
 *   multiple?: boolean,
 *   value?: string | string[],
 *   onPaths: (paths: string[]) => void,
 * }} props
 */
export function DropZone({ label, hint, multiple, value, onPaths }) {
  const [active, setActive] = useState(false);
  const shown = Array.isArray(value) ? value : value ? [value] : [];

  async function pick() {
    const paths = await kordoc.openFiles({ multiple });
    if (paths?.length) onPaths(paths);
  }

  function onDrop(event) {
    event.preventDefault();
    setActive(false);
    const paths = pathsFromDropEvent(event);
    if (paths.length) onPaths(paths);
  }

  return (
    <div
      className={`drop ${active ? 'active' : ''}`}
      onClick={() => void pick()}
      onDragOver={(event) => {
        event.preventDefault();
        setActive(true);
      }}
      onDragLeave={() => setActive(false)}
      onDrop={onDrop}
    >
      <div>
        <strong>{label}</strong>
        <span>{hint ?? '클릭하거나 파일을 끌어다 놓으세요'}</span>
        {shown.length > 0 && (
          <div className="chips" style={{ justifyContent: 'center', marginTop: 12 }}>
            {shown.slice(0, 6).map((item) => (
              <span className="chip" key={item}>{fileName(item)}</span>
            ))}
            {shown.length > 6 && <span className="chip">+{shown.length - 6}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
