import { useEffect, useState } from 'react';
import { api } from '../../lib/apiClient.js';

/**
 * 공식·사용자 React 플러그인 화면을 받은 폴더에서 컴파일해 연다.
 * @param {{ pluginId?: string, featureId?: string }} props
 */
export default function UserReactPluginPage({ pluginId = '', featureId = '' }) {
  const id = pluginId || (featureId.startsWith('plugin-') ? featureId.slice('plugin-'.length) : featureId);
  const [Page, setPage] = useState(/** @type {import('react').ComponentType<any> | null} */ (null));
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setPage(null);
    setError('');
    if (!id) {
      setError('플러그인 id 가 없습니다.');
      return undefined;
    }

    (async () => {
      const prepared = await api('plugins.prepareReact', { id });
      if (prepared?.cssUrl) {
        const linkId = `plugin-css-${id}`;
        let link = document.getElementById(linkId);
        if (!(link instanceof HTMLLinkElement)) {
          link = document.createElement('link');
          link.id = linkId;
          link.rel = 'stylesheet';
          document.head.appendChild(link);
        }
        link.href = prepared.cssUrl;
      }
      const mod = await import(/* @vite-ignore */ prepared.url);
      if (typeof mod?.default !== 'function') {
        throw new Error('React 플러그인 화면은 default 로 내보내야 합니다.');
      }
      if (!cancelled) setPage(() => mod.default);
    })().catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : 'React 플러그인 화면을 열지 못했습니다.');
    });

    return () => {
      cancelled = true;
    };
  }, [id]);

  if (error) return <p className="p-6 text-sm text-red-600">{error}</p>;
  if (!Page) return <p className="p-6 text-sm text-slate-500">플러그인 화면을 여는 중입니다.</p>;
  return <Page featureId={featureId} pluginId={id} />;
}
