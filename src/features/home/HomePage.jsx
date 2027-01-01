import { useMemo, useRef, useState } from 'react';
import AppLogo from '../../components/common/AppLogo.jsx';
import { useAppInfo } from '../../context/AppInfoContext.jsx';
import { PINNED_FEATURE_IDS, canFavoriteFeature } from '../../lib/featureOrder.js';
import { api } from '../../lib/apiClient.js';

const sectionToggleBtnClass =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 transition hover:border-app-accent hover:text-app-accent disabled:cursor-default disabled:opacity-50 disabled:hover:border-slate-300 disabled:hover:text-slate-600';

function CollapseAllIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m7 11 5-5 5 5" />
      <path d="m7 18 5-5 5 5" />
    </svg>
  );
}

/**
 * 런처 카드를 매크로 & 화면 캡처 바로 왼쪽에 넣는다.
 * 그 메뉴가 없으면 목록 맨 앞에 둔다.
 * @param {import('../registry.js').FeatureDefinition[]} items
 * @param {import('../registry.js').FeatureDefinition | null} launcher
 * @param {boolean} shouldPlace
 */
function placeLauncherBeforeCapture(items, launcher, shouldPlace) {
  const withoutLauncher = items.filter((feature) => feature.id !== 'launcher');
  if (!shouldPlace || !launcher) return withoutLauncher;
  const index = withoutLauncher.findIndex((feature) => feature.id === 'capture');
  if (index < 0) return [launcher, ...withoutLauncher];
  return [...withoutLauncher.slice(0, index), launcher, ...withoutLauncher.slice(index)];
}

function ExpandAllIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m7 6 5 5 5-5" />
      <path d="m7 13 5 5 5-5" />
    </svg>
  );
}

/**
 * 홈: 메뉴 바로가기 + 사용 안내.
 * 홈은 카드에 넣지 않음. 런처 카드는 매크로 & 화면 캡처 바로 왼쪽에 둔다. 카드는 별표·드래그 순서 변경.
 *
 * @param {{
 *   features?: import('../registry.js').FeatureDefinition[],
 *   onNavigate?: (id: string) => void,
 *   onReorder?: (ids: string[]) => void | Promise<void>,
 *   favoriteIds?: string[],
 *   onToggleFavorite?: (id: string) => void | Promise<void>,
 *   pluginErrors?: { id: string, error: string }[],
 *   pluginGuidePath?: string,
 *   userPluginsDir?: string,
 *   onReloadPlugins?: () => void | Promise<void>,
 * }} props
 */
export default function HomePage({
  features = [],
  onNavigate,
  onReorder,
  favoriteIds = [],
  onToggleFavorite,
  pluginErrors = [],
  userPluginsDir = '',
  onReloadPlugins,
}) {
  const openPluginManage = (tab = 'list') => {
    try {
      sessionStorage.setItem('plugin-manage-tab', tab);
    } catch {
      // 저장소를 못 써도 관리 화면은 연다
    }
    window.dispatchEvent(new CustomEvent('plugin-manage-tab', { detail: tab }));
    onNavigate?.('plugin-manager');
  };
  // 홈만 카드에서 빼고, 런처는 매크로 & 화면 캡처 왼쪽 카드로 둔다.
  const shortcuts = useMemo(
    () => features.filter((feature) => feature.id !== 'home'),
    [features],
  );
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const launcherFeature = useMemo(
    () => shortcuts.find((feature) => feature.id === 'launcher') ?? null,
    [shortcuts],
  );
  const captureFavorited = favoriteSet.has('capture');
  // 즐겨찾기는 사이드바와 같은 메뉴 순서로 모으고, 원래 칸에서는 뺀다.
  const favoriteShortcuts = useMemo(() => {
    const items = shortcuts.filter((feature) => favoriteSet.has(feature.id) && canFavoriteFeature(feature.id));
    return placeLauncherBeforeCapture(items, launcherFeature, captureFavorited);
  }, [shortcuts, favoriteSet, launcherFeature, captureFavorited]);
  const coreShortcuts = useMemo(() => {
    const items = shortcuts.filter(
      (feature) => !feature.pluginId && feature.id !== 'launcher' && !favoriteSet.has(feature.id),
    );
    return placeLauncherBeforeCapture(items, launcherFeature, !captureFavorited);
  }, [shortcuts, favoriteSet, launcherFeature, captureFavorited]);
  const userPluginShortcuts = useMemo(
    () => shortcuts.filter((feature) => Boolean(feature.pluginId) && !favoriteSet.has(feature.id)),
    [shortcuts, favoriteSet],
  );
  const userPluginCount = useMemo(
    () => shortcuts.filter((feature) => Boolean(feature.pluginId)).length,
    [shortcuts],
  );
  const pinnedSet = useMemo(() => new Set(PINNED_FEATURE_IDS), []);
  const appInfo = useAppInfo();
  const dragIdRef = useRef(/** @type {string | null} */ (null));
  /** 드래그가 실제로 시작되면 클릭 이동을 막기 위한 플래그 */
  const didDragRef = useRef(false);
  /** 칸이 바뀌어도 드래그 표시가 섞이지 않게 칸까지 구분한다. */
  const dragGroupRef = useRef(/** @type {string | null} */ (null));
  const [draggingKey, setDraggingKey] = useState(/** @type {string | null} */ (null));
  const [overKey, setOverKey] = useState(/** @type {string | null} */ (null));
  /** 홈 카드 묶음의 접힘 상태. 기본은 펼침. */
  const [collapsedSections, setCollapsedSections] = useState(
    /** @type {Record<string, boolean>} */ ({ favorites: false, core: false, user: false }),
  );
  const allCollapsed =
    collapsedSections.favorites === true &&
    collapsedSections.core === true &&
    collapsedSections.user === true;
  const allExpanded =
    collapsedSections.favorites !== true &&
    collapsedSections.core !== true &&
    collapsedSections.user !== true;

  /** @param {boolean} collapsed */
  const setAllSectionsCollapsed = (collapsed) => {
    setCollapsedSections({ favorites: collapsed, core: collapsed, user: collapsed });
  };

  /**
   * @param {string} fromId
   * @param {string} toId
   * @param {string} group
   */
  const moveBefore = (fromId, toId, group) => {
    if (!fromId || !toId || fromId === toId) return;
    // 런처 카드 자리는 고정하고, 다른 카드만 순서를 바꾼다.
    if (pinnedSet.has(fromId) || pinnedSet.has(toId)) return;
    const fromFeature = shortcuts.find((feature) => feature.id === fromId);
    const toFeature = shortcuts.find((feature) => feature.id === toId);
    // 즐겨찾기·기본 프로그램·사용자 플러그인은 같은 칸에서만 순서를 바꾼다.
    if (!fromFeature || !toFeature) return;
    if (group === 'favorites') {
      if (!favoriteSet.has(fromId) || !favoriteSet.has(toId)) return;
    } else if (shortcutGroup(fromFeature) !== group || shortcutGroup(toFeature) !== group) {
      return;
    }
    const ids = shortcuts.map((feature) => feature.id);
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from < 0 || to < 0) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, fromId);
    void onReorder?.(next);
  };

  /** @param {import('../registry.js').FeatureDefinition} feature */
  const shortcutGroup = (feature) => {
    if (!feature?.pluginId) return 'core';
    return 'user';
  };

  /**
   * @param {string} sectionId
   * @param {string} title
   * @param {import('../registry.js').FeatureDefinition[]} items
   * @param {string} [emptyText]
   */
  const renderShortcutSection = (sectionId, title, items, emptyText = '') => {
    if (items.length === 0 && !emptyText) return null;
    const collapsed = collapsedSections[sectionId] === true;
    return (
      <section aria-label={title}>
        <button
          type="button"
          className="mb-3 flex w-full items-center gap-2 rounded-md py-0.5 text-left transition hover:text-app-accent"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `${title} 펼치기` : `${title} 접기`}
          onClick={() => {
            setCollapsedSections((prev) => ({ ...prev, [sectionId]: !collapsed }));
          }}
        >
          <svg
            className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${collapsed ? '' : 'rotate-90'}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m9 6 6 6-6 6" />
          </svg>
          <h2 className="m-0 text-sm font-semibold text-slate-800">{title}</h2>
          <span className="text-xs text-slate-400">{items.length}</span>
        </button>
        {collapsed ? null : items.length === 0 ? (
          <p className="m-0 text-sm text-slate-500">{emptyText}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3">
            {items.map((feature) => {
              const pinned = pinnedSet.has(feature.id);
              const favoritable = canFavoriteFeature(feature.id);
              const favorited = favoritable && favoriteSet.has(feature.id);
              const cardKey = `${sectionId}:${feature.id}`;
              const isDragging = draggingKey === cardKey;
              const isOver = overKey === cardKey && draggingKey && draggingKey !== cardKey;
              return (
                <div
                  key={cardKey}
                  className={`group relative flex flex-col items-start gap-3 rounded-xl border-2 bg-white p-4 text-left shadow-sm transition ${
                    isDragging
                      ? 'cursor-grabbing border-dashed border-slate-300 opacity-50'
                      : isOver
                        ? 'border-dashed border-app-accent ring-2 ring-app-accent/20'
                        : 'cursor-grab border-solid border-app-border hover:-translate-y-0.5 hover:border-slate-300'
                  }`}
                  draggable
                  title="끌어서 순서 변경 · 클릭하여 이동 · 별표로 즐겨찾기"
                  onDragStart={(event) => {
                    if (pinned) {
                      event.preventDefault();
                      return;
                    }
                    didDragRef.current = true;
                    dragIdRef.current = feature.id;
                    dragGroupRef.current = sectionId;
                    setDraggingKey(cardKey);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/feature-id', feature.id);
                    event.dataTransfer.setData('text/plain', feature.id);
                  }}
                  onDragEnd={() => {
                    dragIdRef.current = null;
                    dragGroupRef.current = null;
                    setDraggingKey(null);
                    setOverKey(null);
                    window.setTimeout(() => {
                      didDragRef.current = false;
                    }, 0);
                  }}
                  onDragOver={(event) => {
                    if (pinned || !dragIdRef.current || dragGroupRef.current !== sectionId) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    setOverKey(cardKey);
                  }}
                  onDragLeave={(event) => {
                    if (event.currentTarget.contains(/** @type {Node} */ (event.relatedTarget))) return;
                    setOverKey((current) => (current === cardKey ? null : current));
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (pinned || dragGroupRef.current !== sectionId) return;
                    const fromId = dragIdRef.current || event.dataTransfer.getData('text/feature-id');
                    moveBefore(fromId, feature.id, sectionId);
                    dragIdRef.current = null;
                    dragGroupRef.current = null;
                    setDraggingKey(null);
                    setOverKey(null);
                  }}
                >
                  {favoritable ? (
                    <button
                      type="button"
                      className={`absolute right-2.5 top-2.5 z-10 flex h-8 w-8 items-center justify-center rounded-full transition ${
                        favorited
                          ? 'text-amber-500 hover:bg-amber-50'
                          : 'text-slate-300 hover:bg-slate-100 hover:text-amber-400'
                      }`}
                      title={favorited ? '즐겨찾기 해제' : '즐겨찾기'}
                      aria-label={favorited ? `${feature.label} 즐겨찾기 해제` : `${feature.label} 즐겨찾기`}
                      aria-pressed={favorited}
                      onMouseDown={(event) => {
                        event.stopPropagation();
                        event.preventDefault();
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                        event.preventDefault();
                        void onToggleFavorite?.(feature.id);
                      }}
                    >
                      <svg
                        className="h-5 w-5"
                        viewBox="0 0 24 24"
                        fill={favorited ? 'currentColor' : 'none'}
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.8L12 16.9 6.8 19.7l1-5.8L3.5 9.7l5.9-.9L12 3.5z" />
                      </svg>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    className="flex w-full flex-col items-start gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-app-accent/40"
                    aria-label={feature.label}
                    onClick={() => {
                      if (didDragRef.current) return;
                      onNavigate?.(feature.id);
                      if (feature.id === 'launcher') {
                        void api('launcher.floating.show', { expand: true }).catch(() => undefined);
                      }
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-12 w-12 items-center justify-center rounded-xl text-2xl shadow-sm"
                      style={{
                        background: `linear-gradient(135deg, ${feature.color?.[0] ?? '#94a3b8'}, ${feature.color?.[1] ?? '#64748b'})`,
                      }}
                    >
                      {feature.icon}
                    </span>
                    <span className="pr-6">
                      <span className="block text-sm font-semibold text-slate-900 group-hover:text-app-accent">
                        {feature.label}
                      </span>
                      {feature.description ? (
                        <span className="mt-1 block text-xs leading-relaxed text-slate-500">
                          {feature.description}
                        </span>
                      ) : null}
                      {feature.author ? (
                        <span className="mt-1 block text-xs text-slate-400">개발자 {feature.author}</span>
                      ) : null}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="space-y-6">
        <section className="flex items-center gap-4">
          <AppLogo size={64} className="rounded-2xl shadow-sm" />
          <div className="min-w-0 flex-1">
            <h1 className="m-0 text-xl font-semibold text-slate-900">{appInfo.name}</h1>
            <p className="mt-1 text-xs text-slate-400">
              별표로 즐겨찾기하면 카드가 위 칸으로 옮겨지고, 카드는 끌어 순서를 바꿀 수 있습니다. 홈은 왼쪽 메뉴와 하단 바로가기를 이용하세요.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <button
              type="button"
              className={sectionToggleBtnClass}
              disabled={allCollapsed}
              title="모두 접기"
              aria-label="모두 접기"
              onClick={() => setAllSectionsCollapsed(true)}
            >
              <CollapseAllIcon />
            </button>
            <button
              type="button"
              className={sectionToggleBtnClass}
              disabled={allExpanded}
              title="모두 펴기"
              aria-label="모두 펴기"
              onClick={() => setAllSectionsCollapsed(false)}
            >
              <ExpandAllIcon />
            </button>
          </div>
        </section>

        {renderShortcutSection(
          'favorites',
          '즐겨찾기',
          favoriteShortcuts,
          '즐겨찾기한 메뉴가 없습니다. 카드의 별표를 누르면 여기에 모입니다.',
        )}
        {renderShortcutSection('core', '기본 프로그램', coreShortcuts)}
        {renderShortcutSection(
          'user',
          '사용자 플러그인',
          userPluginShortcuts,
          userPluginCount === 0 ? '사용자 플러그인이 없습니다. 플러그인 관리에서 공식 플러그인을 받거나 추가할 수 있습니다.' : '',
        )}

        <section className="rounded-lg border border-app-border bg-white p-5 shadow-sm">
          <h2 className="m-0 text-sm font-semibold text-slate-800">플러그인</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            공식 플러그인은 플러그인 관리에서 다운로드하거나 바로 설치합니다. 다른 사람이 만든 플러그인은 개발 안내의 시작 문구로 만든 뒤, 폴더나 zip 으로 추가합니다.
          </p>
          {userPluginsDir ? (
            <p className="mt-2 break-all text-xs text-slate-500">사용자 플러그인: {userPluginsDir}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:border-app-accent hover:text-app-accent"
              onClick={() => openPluginManage('list')}
            >
              플러그인 관리
            </button>
            <button
              type="button"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:border-app-accent hover:text-app-accent"
              onClick={() => void api('plugins.openFolder').catch(() => undefined)}
            >
              사용자 플러그인 폴더 열기
            </button>
            <button
              type="button"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:border-app-accent hover:text-app-accent"
              onClick={() => openPluginManage('guide')}
            >
              개발 안내 열기
            </button>
            <button
              type="button"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:border-app-accent hover:text-app-accent"
              onClick={() => void onReloadPlugins?.()}
            >
              플러그인 다시 읽기
            </button>
          </div>
          {pluginErrors.length > 0 ? (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-red-600">
              {pluginErrors.map((item) => (
                <li key={item.id}>
                  {item.id}: {item.error}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="rounded-lg border border-app-border bg-white p-5 shadow-sm">
          <h2 className="m-0 text-sm font-semibold text-slate-800">시작하기</h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-slate-600">
            <li>환경설정 → 일반의 FFmpeg 경로에서 ffmpeg 폴더를 지정하거나 PATH를 확인합니다.</li>
            <li>왼쪽 메뉴에서 파일을 고르고 옵션을 설정합니다.</li>
            <li>결과는 기본적으로 원본 파일이 있는 폴더에 저장됩니다. (각 화면에서 저장 폴더 변경 가능)</li>
          </ol>
        </section>
      </div>
    </div>
  );
}
