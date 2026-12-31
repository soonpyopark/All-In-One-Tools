import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/apiClient.js';

/**
 * 폴더에 넣은 HTML 플러그인을 격리된 iframe 으로 연다.
 * @param {{ pluginId?: string, featureId?: string }} props
 */
export default function PluginPage({ pluginId = '', featureId = '' }) {
  const id = pluginId || (featureId.startsWith('plugin-') ? featureId.slice('plugin-'.length) : featureId);
  const iframeRef = useRef(/** @type {HTMLIFrameElement | null} */ (null));
  const [error, setError] = useState('');

  useEffect(() => {
    const onMessage = async (event) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data;
      if (!data || data.source !== 'alltools-plugin' || typeof data.requestId !== 'number') return;
      try {
        const res = await api('plugins.invoke', {
          pluginId: id,
          method: data.method,
          args: data.args ?? {},
        });
        frame.contentWindow?.postMessage(
          { source: 'alltools-host', requestId: data.requestId, ok: true, result: res.result },
          '*',
        );
      } catch (err) {
        frame.contentWindow?.postMessage(
          {
            source: 'alltools-host',
            requestId: data.requestId,
            ok: false,
            error: err instanceof Error ? err.message : '플러그인 요청이 실패했습니다.',
          },
          '*',
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [id]);

  if (!id) {
    return <p className="p-6 text-sm text-red-600">플러그인 id 가 없습니다.</p>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      {error ? <p className="m-0 px-4 py-2 text-sm text-red-600">{error}</p> : null}
      <iframe
        ref={iframeRef}
        title={id}
        className="min-h-0 w-full flex-1 border-0"
        sandbox="allow-scripts allow-forms allow-modals"
        referrerPolicy="no-referrer"
        src={`alltools-plugin://${id}/index.html`}
        onError={() => setError('플러그인 화면을 열지 못했습니다.')}
      />
    </div>
  );
}
