import { useCallback, useEffect, useState } from 'react';
import { useDialog } from '../../context/DialogContext.jsx';
import { api, getNative } from '../../lib/apiClient.js';
import PluginGuideMarkdown from './pluginGuideMarkdown.jsx';

const tabBtn =
  'rounded-md border px-3 py-1.5 text-sm transition';
const actionBtn =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:border-app-accent hover:text-app-accent disabled:opacity-50';
/** 공식 플러그인 행의 버튼 자리. 설치 뒤에도 같은 높이를 유지하고, 오른쪽을 모두 받기 버튼에 맞춘다. */
const officialActionSlot = 'flex h-9 items-center justify-end gap-1.5 whitespace-nowrap';

/**
 * 플러그인 목록·추가·삭제와 개발 안내를 앱 안에서 다룬다.
 * @param {{
 *   onReloadPlugins?: () => void | Promise<void>,
 * }} props
 */
export default function PluginManagePage({ onReloadPlugins }) {
  const dialog = useDialog();
  const [tab, setTab] = useState(/** @type {'list' | 'guide'} */ ('list'));
  const [plugins, setPlugins] = useState(/** @type {object[]} */ ([]));
  const [errors, setErrors] = useState(/** @type {{ id: string, error: string }[]} */ ([]));
  const [userDir, setUserDir] = useState('');
  const [guideText, setGuideText] = useState('');
  const [guideError, setGuideError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [officialPlugins, setOfficialPlugins] = useState(/** @type {object[]} */ ([]));
  const [officialError, setOfficialError] = useState('');
  const [officialSource, setOfficialSource] = useState('');

  const refresh = useCallback(async () => {
    const result = await api('plugins.list');
    setPlugins(Array.isArray(result?.plugins) ? result.plugins : []);
    setErrors(Array.isArray(result?.errors) ? result.errors : []);
    setUserDir(typeof result?.pluginsDir === 'string' ? result.pluginsDir : '');
    await onReloadPlugins?.();
  }, [onReloadPlugins]);

  const loadGuide = useCallback(async () => {
    try {
      const result = await api('plugins.readGuide');
      const text = typeof result?.text === 'string' ? result.text : '';
      setGuideText(text);
      setGuideError(text ? '' : '개발 안내 본문이 비어 있습니다.');
    } catch (err) {
      setGuideText('');
      setGuideError(err instanceof Error ? err.message : '개발 안내를 불러오지 못했습니다.');
    }
  }, []);

  const loadOfficial = useCallback(async () => {
    try {
      const result = await api('plugins.officialCatalog');
      setOfficialPlugins(Array.isArray(result?.plugins) ? result.plugins : []);
      setOfficialSource(typeof result?.source === 'string' ? result.source : '');
      setOfficialError('');
    } catch (err) {
      setOfficialPlugins([]);
      setOfficialSource('');
      setOfficialError(err instanceof Error ? err.message : '공식 플러그인 목록을 받지 못했습니다.');
    }
  }, []);

  useEffect(() => {
    void refresh().catch(() => undefined);
    void loadGuide().catch(() => undefined);
    void loadOfficial();
  }, [refresh, loadGuide, loadOfficial]);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem('plugin-manage-tab');
      if (stored === 'guide' || stored === 'list') {
        setTab(stored);
        sessionStorage.removeItem('plugin-manage-tab');
      }
    } catch {
      // ignore
    }
    const onTab = (event) => {
      const next = event?.detail === 'guide' ? 'guide' : 'list';
      setTab(next);
    };
    window.addEventListener('plugin-manage-tab', onTab);
    return () => window.removeEventListener('plugin-manage-tab', onTab);
  }, []);

  const userPlugins = plugins;

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      await dialog.alert({
        title: '플러그인 관리',
        body: err instanceof Error ? err.message : '처리하지 못했습니다.',
      });
    } finally {
      setBusy(false);
    }
  };

  const addFromFolder = () =>
    run(async () => {
      const native = getNative();
      if (!native?.pickDirectory) {
        throw new Error('폴더 선택을 사용할 수 없습니다.');
      }
      const picked = await native.pickDirectory({ title: '플러그인 폴더 선택' });
      if (picked?.canceled || !picked?.path) return;
      try {
        await api('plugins.install', { path: picked.path });
      } catch (err) {
        if (pluginConflictCode(err) === 'ID_CONFLICT') throw err;
        if (pluginConflictCode(err) !== 'EXISTS') throw err;
        const overwrite = await dialog.confirm({
          title: '플러그인 바꾸기',
          body: pluginReplaceBody(err, '새 폴더 내용으로 바꿀까요?'),
          confirmLabel: '바꾸기',
          confirmVariant: 'danger',
        });
        if (!overwrite) return;
        await api('plugins.install', { path: picked.path, overwrite: true });
      }
      await refresh();
    });

  const addFromZip = () =>
    run(async () => {
      const native = getNative();
      if (!native?.pickOpenFiles) {
        throw new Error('파일 선택을 사용할 수 없습니다.');
      }
      const picked = await native.pickOpenFiles({
        title: '플러그인 zip 선택',
        multi: false,
        filters: [{ name: '플러그인 zip', extensions: ['zip'] }],
      });
      const zipPath = Array.isArray(picked?.paths) ? picked.paths[0] : '';
      if (picked?.canceled || !zipPath) return;
      try {
        await api('plugins.installZip', { path: zipPath });
      } catch (err) {
        if (pluginConflictCode(err) === 'ID_CONFLICT') throw err;
        if (pluginConflictCode(err) !== 'EXISTS') throw err;
        const overwrite = await dialog.confirm({
          title: '플러그인 바꾸기',
          body: pluginReplaceBody(err, 'zip 내용으로 바꿀까요?'),
          confirmLabel: '바꾸기',
          confirmVariant: 'danger',
        });
        if (!overwrite) return;
        await api('plugins.installZip', { path: zipPath, overwrite: true });
      }
      await refresh();
    });

  const createFromTemplate = () =>
    run(async () => {
      const idResult = await dialog.prompt({
        title: '템플릿으로 만들기',
        body: '폴더 이름이자 플러그인 id 입니다. 개발자이름-기능이름 형식을 권장합니다. 영문 소문자·숫자·하이픈만 사용합니다.',
        placeholder: 'my-name-my-tool',
        confirmLabel: '다음',
        inputType: 'text',
      });
      if (idResult.action !== 'ok') return;
      const id = String(idResult.value ?? '').trim();
      const nameResult = await dialog.prompt({
        title: '플러그인 이름',
        body: '메뉴에 보일 이름을 적습니다.',
        defaultValue: id,
        confirmLabel: '만들기',
        inputType: 'text',
      });
      if (nameResult.action !== 'ok') return;
      await api('plugins.create', { id, name: String(nameResult.value ?? '').trim() || id });
      await refresh();
    });

  const removePlugin = (plugin) =>
    run(async () => {
      const ok = await dialog.confirm({
        title: '플러그인 삭제',
        body: `「${plugin.name}」 사용자 플러그인을 삭제할까요? 폴더와 저장된 값도 함께 지웁니다.`,
        confirmLabel: '삭제',
        confirmVariant: 'danger',
      });
      if (!ok) return;
      await api('plugins.remove', { id: plugin.id });
      await refresh();
      await loadOfficial();
    });

  const downloadOfficial = (plugin) =>
    run(async () => {
      await api('plugins.downloadOfficial', { id: plugin.id });
    });

  const installOfficial = (plugin) =>
    run(async () => {
      const overwrite = plugin.state === 'update';
      if (overwrite) {
        const ok = await dialog.confirm({
          title: '공식 플러그인 업데이트',
          body: `「${plugin.name}」을 ${plugin.version} 으로 바꿀까요?`,
          confirmLabel: '바꾸기',
        });
        if (!ok) return;
      }
      try {
        await api('plugins.installOfficial', { id: plugin.id, overwrite });
      } catch (err) {
        if (pluginConflictCode(err) === 'ID_CONFLICT') throw err;
        if (pluginConflictCode(err) !== 'EXISTS') throw err;
        const replace = await dialog.confirm({
          title: '플러그인 바꾸기',
          body: pluginReplaceBody(err, '공식 플러그인으로 바꿀까요?'),
          confirmLabel: '바꾸기',
          confirmVariant: 'danger',
        });
        if (!replace) return;
        await api('plugins.installOfficial', { id: plugin.id, overwrite: true });
      }
      await refresh();
      await loadOfficial();
    });

  const installOfficialAll = () =>
    run(async () => {
      const result = await api('plugins.installOfficialAll');
      const errors = Array.isArray(result?.errors) ? result.errors : [];
      await refresh();
      await loadOfficial();
      if (errors.length > 0) {
        throw new Error(errors.map((item) => `${item.id}: ${item.error}`).join('\n'));
      }
    });

  const copyGuide = async () => {
    try {
      await api('plugins.copyGuide');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      await dialog.alert({ title: '복사', body: '본문을 복사하지 못했습니다.' });
    }
  };

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="space-y-5">
        <section>
          <h1 className="m-0 text-xl font-semibold text-slate-900">플러그인 관리</h1>
          <p className="mt-1 text-sm text-slate-500">
            공식 플러그인을 다운로드하거나 바로 설치하고, 사용자 플러그인을 추가·삭제하며, 개발 안내를 앱 안에서 보고 복사합니다.
          </p>
        </section>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`${tabBtn} ${tab === 'list' ? 'border-app-accent bg-app-accentSoft text-app-accentText' : 'border-slate-300 bg-white text-slate-700'}`}
            onClick={() => setTab('list')}
          >
            플러그인 목록
          </button>
          <button
            type="button"
            className={`${tabBtn} ${tab === 'guide' ? 'border-app-accent bg-app-accentSoft text-app-accentText' : 'border-slate-300 bg-white text-slate-700'}`}
            onClick={() => setTab('guide')}
          >
            개발 안내
          </button>
        </div>

        {tab === 'list' ? (
          <>
            <section className="rounded-lg border border-app-border bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="m-0 text-sm font-semibold text-slate-800">공식 플러그인</h2>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={actionBtn} disabled={busy} onClick={() => void run(() => loadOfficial())}>
                    목록 다시 받기
                  </button>
                  <button
                    type="button"
                    className={actionBtn}
                    disabled={busy || officialPlugins.every((plugin) => plugin.state === 'installed' || plugin.state === 'unavailable')}
                    onClick={() => void installOfficialAll()}
                  >
                    공식 플러그인 모두 받기
                  </button>
                </div>
              </div>
              <p className="mt-2 text-sm text-slate-500">
                배포본에는 공식 플러그인이 들어 있지 않습니다. 여기서 다운로드하거나 바로 설치하고, 저장한 zip 이나 릴리스의 zip 은 zip에서 추가로 설치합니다.
              </p>
              {officialSource === 'local' ? (
                <p className="mt-2 text-xs text-slate-500">개발 중이라 이 프로젝트의 release 폴더 목록을 사용합니다.</p>
              ) : null}
              {officialError ? <p className="mt-2 text-sm text-red-600">{officialError}</p> : null}
              {officialPlugins.length > 0 ? (
                <div className="mt-3 overflow-auto">
                  <table className="w-full min-w-[44rem] table-fixed border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 pr-3 font-medium">이름</th>
                        <th className="py-2 pr-3 font-medium">id</th>
                        <th className="w-16 py-2 pr-3 font-medium">버전</th>
                        <th className="w-24 py-2 pr-3 font-medium">상태</th>
                        {/* 설치 칸은 늘어나지 않게 고정하고, 모두 받기 버튼과 오른쪽을 맞춘다. */}
                        <th className="w-[11.75rem] whitespace-nowrap py-2 text-right font-medium">설치</th>
                      </tr>
                    </thead>
                    <tbody>
                      {officialPlugins.map((plugin) => (
                        <tr key={plugin.id} className="border-b border-slate-100 align-middle">
                          <td className="h-[3.25rem] break-words py-2 pr-3 align-middle font-medium text-slate-800">{plugin.name}</td>
                          <td className="h-[3.25rem] break-all py-2 pr-3 align-middle font-mono text-xs text-slate-600">{plugin.id}</td>
                          <td className="h-[3.25rem] whitespace-nowrap py-2 pr-3 align-middle text-slate-600">{plugin.version}</td>
                          <td className="h-[3.25rem] whitespace-nowrap py-2 pr-3 align-middle text-slate-600">{officialStateLabel(plugin)}</td>
                          <td className="h-[3.25rem] py-2 align-middle">
                            <div className={officialActionSlot}>
                              {plugin.state === 'missing' || plugin.state === 'update' ? (
                                <>
                                  <button
                                    type="button"
                                    className={actionBtn}
                                    disabled={busy}
                                    onClick={() => void downloadOfficial(plugin)}
                                  >
                                    다운로드
                                  </button>
                                  <button
                                    type="button"
                                    className={actionBtn}
                                    disabled={busy}
                                    onClick={() => void installOfficial(plugin)}
                                  >
                                    {plugin.state === 'update' ? '업데이트' : '바로설치'}
                                  </button>
                                </>
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>

            <section className="rounded-lg border border-app-border bg-white p-5 shadow-sm">
              <div className="flex flex-wrap gap-2">
                <button type="button" className={actionBtn} disabled={busy} onClick={() => void addFromFolder()}>
                  폴더에서 추가
                </button>
                <button type="button" className={actionBtn} disabled={busy} onClick={() => void addFromZip()}>
                  zip에서 추가
                </button>
                <button type="button" className={actionBtn} disabled={busy} onClick={() => void createFromTemplate()}>
                  템플릿으로 만들기
                </button>
                <button
                  type="button"
                  className={actionBtn}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await refresh();
                      await loadOfficial();
                    })
                  }
                >
                  다시 읽기
                </button>
                <button
                  type="button"
                  className={actionBtn}
                  onClick={() => void api('plugins.openFolder').catch(() => undefined)}
                >
                  사용자 플러그인 폴더 열기
                </button>
              </div>
              {userDir ? <p className="mt-3 break-all text-xs text-slate-500">사용자 플러그인: {userDir}</p> : null}
              <p className="mt-2 text-xs text-slate-500">
                zip 파일은 zip에서 추가로 고르거나, 사용자 플러그인 폴더에 넣으면 설치됩니다. 설치에 성공하면 그 zip 은 폴더에서 지워집니다.
              </p>
            </section>

            <PluginTable
              title="사용자 플러그인"
              plugins={userPlugins}
              empty="사용자 플러그인이 없습니다."
              onRemove={removePlugin}
              busy={busy}
            />

            {errors.length > 0 ? (
              <section className="rounded-lg border border-red-200 bg-white p-5 shadow-sm">
                <h2 className="m-0 text-sm font-semibold text-red-700">읽지 못한 플러그인</h2>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-600">
                  {errors.map((item) => (
                    <li key={item.id}>
                      {item.id}: {item.error}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : (
          <section className="rounded-lg border border-app-border bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-semibold text-slate-800">개발 안내</h2>
              <button type="button" className={actionBtn} onClick={() => void copyGuide()}>
                {copied ? '복사됨' : '본문 복사'}
              </button>
            </div>
            {guideText ? (
              <div className="select-text">
                <PluginGuideMarkdown text={guideText} />
              </div>
            ) : guideError ? (
              <p className="m-0 text-sm text-red-600">{guideError}</p>
            ) : (
              <p className="m-0 text-sm text-slate-500">개발 안내를 불러오는 중입니다.</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

/** @param {{ state?: string, installedVersion?: string }} plugin */
function officialStateLabel(plugin) {
  if (plugin.state === 'installed') return '설치됨';
  if (plugin.state === 'update') return `업데이트 있음${plugin.installedVersion ? ` (현재 ${plugin.installedVersion})` : ''}`;
  if (plugin.state === 'unavailable') return '이 컴퓨터에서는 설치할 수 없음';
  return '받지 않음';
}

/** @param {unknown} err */
function pluginConflictCode(err) {
  if (!err || typeof err !== 'object') return '';
  const data = 'data' in err && err.data && typeof err.data === 'object' ? err.data : null;
  return data && 'code' in data ? String(data.code ?? '') : '';
}

/** @param {unknown} err @param {string} question */
function pluginReplaceBody(err, question) {
  const data = err && typeof err === 'object' && 'data' in err && err.data && typeof err.data === 'object' ? err.data : {};
  const existing = pluginLabel(data.existingAuthor, data.existingName);
  const incoming = pluginLabel(data.incomingAuthor, data.incomingName);
  if (!existing && !incoming) return `같은 id 의 플러그인이 이미 있습니다. ${question}`;
  return `같은 id 의 플러그인이 이미 있습니다. 기존: ${existing || '이름 없음'}, 새 플러그인: ${incoming || '이름 없음'}. ${question}`;
}

/** @param {unknown} author @param {unknown} name */
function pluginLabel(author, name) {
  const pluginName = typeof name === 'string' && name.trim() ? name.trim() : '';
  const pluginAuthor = typeof author === 'string' ? author.trim() : '';
  if (pluginAuthor && pluginName) return `${pluginAuthor} / ${pluginName}`;
  return pluginName || pluginAuthor;
}

function PluginTable({ title, plugins, empty, onRemove, busy }) {
  return (
    <section className="rounded-lg border border-app-border bg-white p-5 shadow-sm">
      <h2 className="m-0 text-sm font-semibold text-slate-800">{title}</h2>
      {plugins.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">{empty}</p>
      ) : (
        <div className="mt-3 overflow-auto">
          <table className="w-full min-w-[36rem] table-fixed border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="w-[16%] py-2 pr-3 font-medium">이름</th>
                <th className="w-[10%] py-2 pr-3 font-medium">개발자</th>
                <th className="w-[22%] py-2 pr-3 font-medium">id</th>
                <th className="w-16 py-2 pr-3 font-medium">방식</th>
                {/* 설명 칸이 남은 너비를 쓰도록 해서 삭제 버튼이 한 줄로 남게 한다. */}
                <th className="py-2 pr-3 font-medium">설명</th>
                {onRemove ? <th className="w-14 whitespace-nowrap py-2 font-medium">관리</th> : null}
              </tr>
            </thead>
            <tbody>
              {plugins.map((plugin) => (
                <tr key={plugin.id} className="border-b border-slate-100 align-top">
                  <td className="break-words py-2 pr-3 font-medium text-slate-800">
                    <span className="mr-1">{plugin.icon}</span>
                    {plugin.name}
                  </td>
                  <td className="break-words py-2 pr-3 text-slate-600">{plugin.author || '—'}</td>
                  <td className="break-all py-2 pr-3 font-mono text-xs text-slate-600">{plugin.id}</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{plugin.runtime === 'react' ? 'React' : 'HTML'}</td>
                  <td className="min-w-0 break-words py-2 pr-3 text-slate-600">{plugin.description || '—'}</td>
                  {onRemove ? (
                    <td className="whitespace-nowrap py-2">
                      <button
                        type="button"
                        className="whitespace-nowrap rounded-md border border-red-200 px-2 py-1 text-xs text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                        disabled={busy}
                        onClick={() => onRemove(plugin)}
                      >
                        삭제
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
