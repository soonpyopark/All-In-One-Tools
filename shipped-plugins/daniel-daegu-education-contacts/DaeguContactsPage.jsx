import { useEffect, useMemo, useState } from 'react';
import { btnClass, btnDangerClass, btnPrimaryClass, inputClass } from '@app/components/settings/ui.jsx';
import { api } from '@app/lib/apiClient.js';
import bundledContacts from './dge_contacts.json';
import bundledMeta from './dge_meta.json';
import bundledSources from './dge_sources.json';
import { makeMatcher, workLines } from './search.js';

const pageSize = 20;
const formatCount = (value) => Number(value || 0).toLocaleString('ko-KR');

/** 본체에 연락처 API 가 없을 때 플러그인 안의 기본 자료를 쓴다. */
function bundledData() {
  return {
    contacts: Array.isArray(bundledContacts) ? bundledContacts : [],
    sources: Array.isArray(bundledSources) ? bundledSources : [],
    meta: bundledMeta && typeof bundledMeta === 'object' ? bundledMeta : {},
    hostReady: false,
  };
}

/** @param {unknown} err */
function isMissingHostApi(err) {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return message.includes('dgeContacts.');
}

function Card({ title, description, actions, children, className = '' }) {
  return (
    <section className={`rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-sm ${className}`}>
      {title ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-sm font-semibold text-slate-900">{title}</h2>
            {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function SearchHelp() {
  const rows = [
    ['모두', '나이스 EVPN', '두 단어를 모두 포함'],
    ['또는', '나이스 | EVPN', '둘 중 하나 이상 포함'],
    ['제외', '나이스 -콜센터', '나이스는 넣고 콜센터는 뺌'],
    ['문구', '"사용자 교육"', '입력한 문구 그대로 검색'],
    ['항목', '업무:나이스 전화:231-0674', '업무·전화처럼 항목을 지정'],
  ];
  return (
    <details className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
      <summary className="cursor-pointer font-semibold text-slate-800">검색 도움말</summary>
      <div className="mt-3 grid gap-2">
        {rows.map(([label, example, description]) => (
          <div key={label} className="grid gap-1 rounded-lg bg-white px-3 py-2 sm:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center">
            <span className="w-fit rounded-md bg-slate-800 px-2 py-0.5 text-xs font-semibold text-white">{label}</span>
            <span className="font-medium text-slate-800">{example}</span>
            <span className="text-slate-500">{description}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

function ContactCard({ contact }) {
  const { a, d, g, n, t, p, w } = contact;
  return (
    <article className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-[0_1px_0_rgb(15_23_42_/_0.03)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-xs font-medium text-slate-500">{[a, d, g !== d && g].filter(Boolean).join(' · ')}</p>
          <p className="mt-1 text-base font-semibold text-slate-900">{[n, t].filter(Boolean).join(' · ') || '담당자 정보 없음'}</p>
        </div>
        {p ? <span className="rounded-full bg-sky-50 px-3 py-1 text-sm font-semibold text-sky-800">{p}</span> : null}
      </div>
      {w ? (
        <ul className="mt-3 grid gap-1 text-sm leading-6 text-slate-600">
          {workLines(w).map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

export default function DaeguContactsPage() {
  const [page, setPage] = useState(/** @type {'search' | 'settings'} */ ('search'));
  const [data, setData] = useState(/** @type {{ contacts: object[], sources: object[], meta: object, hostReady?: boolean }} */ ({ contacts: [], sources: [], meta: {}, hostReady: true }));
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [within, setWithin] = useState('');
  const [selected, setSelected] = useState(/** @type {Set<string>} */ (new Set()));
  const [department, setDepartment] = useState('');
  const [phoneOnly, setPhoneOnly] = useState(true);
  const [resultPage, setResultPage] = useState(1);
  const [sources, setSources] = useState(/** @type {object[]} */ ([]));
  const [activeId, setActiveId] = useState('');

  const agencies = useMemo(() => [...new Set(data.sources.map((source) => source.agency).filter(Boolean))], [data.sources]);
  const defaultAgencies = useMemo(
    () => [...new Set(data.sources.filter((source) => source.selected).map((source) => source.agency))],
    [data.sources],
  );

  const applyData = (next) => {
    setData(next);
    setSources(next.sources);
    setActiveId((current) => next.sources.some((source) => source.id === current) ? current : next.sources[0]?.id || '');
    setSelected(new Set(next.sources.filter((source) => source.selected).map((source) => source.agency)));
  };

  const load = async () => {
    try {
      const next = await api('dgeContacts.load');
      applyData({ ...next, hostReady: true });
    } catch (err) {
      if (!isMissingHostApi(err)) throw err;
      applyData(bundledData());
      setStatus('이 앱에는 아직 연락처 갱신 기능이 없습니다. 검색은 플러그인에 들어 있는 자료로 합니다.');
    }
    setError('');
  };

  useEffect(() => {
    void load().catch((err) => setError(err instanceof Error ? err.message : '연락처를 불러오지 못했습니다.'));
  }, []);

  const departments = useMemo(() => {
    if (selected.size !== 1) return [];
    const agency = [...selected][0];
    return [...new Set(data.contacts.filter((contact) => contact.a === agency).map((contact) => contact.d).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, 'ko'));
  }, [data.contacts, selected]);

  const results = useMemo(() => {
    if (!query) return [];
    const matches = makeMatcher(query);
    const matchesWithin = makeMatcher(within);
    return data.contacts.filter((contact) => selected.has(contact.a)
      && (!department || contact.d === department)
      && (!phoneOnly || contact.p)
      && matches(contact)
      && matchesWithin(contact));
  }, [data.contacts, query, within, selected, department, phoneOnly]);

  const totalPages = Math.max(1, Math.ceil(results.length / pageSize));
  const currentPage = Math.min(resultPage, totalPages);
  const offset = (currentPage - 1) * pageSize;
  const lastUpdated = typeof data.meta?.lastUpdated === 'string' ? data.meta.lastUpdated : '';

  const selectAgencies = (next) => {
    setSelected(next);
    setDepartment('');
    setResultPage(1);
  };

  const run = async (work) => {
    setBusy(true);
    setStatus('');
    try {
      await work();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '처리하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const saveSources = () =>
    run(async () => {
      if (!data.hostReady) throw new Error('기관 설정을 저장하려면 앱을 업데이트해야 합니다.');
      const next = await api('dgeContacts.saveSources', { sources });
      applyData({ ...next, hostReady: true });
      setStatus('기관 설정을 저장했습니다.');
    });

  const refreshSelected = () =>
    run(async () => {
      if (!data.hostReady) throw new Error('연락처를 갱신하려면 앱을 업데이트해야 합니다.');
      const ids = sources.filter((source) => source.selected).map((source) => source.id);
      if (!ids.length) throw new Error('갱신할 기관의 기본 체크박스를 선택해 주세요.');
      const saved = await api('dgeContacts.saveSources', { sources });
      applyData({ ...saved, hostReady: true });
      setStatus(`선택한 ${ids.length}개 기관을 갱신하고 있습니다. Edge 작업이 끝날 때까지 기다려 주세요.`);
      const outcome = await api('dgeContacts.refresh', { ids });
      applyData({ ...outcome.data, hostReady: true });
      const failed = (outcome.results || []).filter((item) => !item.ok);
      setStatus(failed.length
        ? `${outcome.results.length}개 중 ${failed.length}개 실패 · ${failed.map((item) => item.message).join(' / ')}`
        : `${outcome.results.length}개 기관의 연락처를 갱신했습니다.`);
    });

  if (error) {
    return (
      <div className="dge-page h-full overflow-auto px-6 py-6">
        <p className="m-0 rounded-2xl border border-red-200 bg-white px-4 py-3 text-sm text-red-600">{error}</p>
      </div>
    );
  }

  return (
    <div className="dge-page dge-page-fill px-6 py-6">
      <div className="dge-page-body mx-auto w-full max-w-7xl">
        <header className="flex shrink-0 flex-wrap items-end justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-800 text-xl text-white shadow-sm">☎️</div>
            <div>
              <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900">대구교육 연락처 찾기</h1>
              <p className="mt-1 text-sm text-slate-500">
                저장 자료 {formatCount(data.contacts.length)}건
                {lastUpdated ? ` · 자료 기준 ${lastUpdated}` : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={page === 'search' ? btnPrimaryClass : btnClass} onClick={() => setPage('search')}>검색화면</button>
            <button type="button" className={page === 'settings' ? btnPrimaryClass : btnClass} onClick={() => setPage('settings')}>설정화면</button>
          </div>
        </header>

        {status ? <p className="m-0 shrink-0 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">{status}</p> : null}

        {page === 'search' ? (
          <div className="dge-page-scroll">
            <div className="flex flex-col gap-5">
            <Card>
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setQuery(draft.trim());
                  setWithin('');
                  setResultPage(1);
                }}
              >
                <input
                  type="search"
                  aria-label="검색어"
                  className={`${inputClass} min-w-0 flex-1`}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="업무, 부서, 담당자, 전화번호"
                />
                <button type="submit" className={btnPrimaryClass}>검색</button>
                <button
                  type="button"
                  className={btnClass}
                  onClick={() => {
                    setDraft('');
                    setQuery('');
                    setWithin('');
                    setPhoneOnly(true);
                    selectAgencies(new Set(defaultAgencies));
                  }}
                >
                  초기화
                </button>
              </form>
              <div className="mt-3"><SearchHelp /></div>
            </Card>

            <div className="dge-layout grid items-start gap-5">
              <Card title="검색 조건" description="기관을 하나만 고르면 부서를 선택할 수 있습니다.">
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnClass} onClick={() => selectAgencies(new Set(agencies))}>전체 선택</button>
                  <button type="button" className={btnClass} onClick={() => selectAgencies(new Set())}>전체 해제</button>
                </div>
                <div className="dge-agencies mt-3 space-y-1 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2">
                  {agencies.map((agency) => (
                    <label key={agency} className={`flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm ${selected.has(agency) ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selected.has(agency)}
                        onChange={(event) => {
                          const next = new Set(selected);
                          if (event.target.checked) next.add(agency);
                          else next.delete(agency);
                          selectAgencies(next);
                        }}
                      />
                      <span>{agency}</span>
                    </label>
                  ))}
                </div>
                <label className="mt-3 block text-sm font-semibold text-slate-700">
                  부서
                  <select
                    className={`${inputClass} mt-1`}
                    disabled={selected.size !== 1}
                    value={department}
                    onChange={(event) => {
                      setDepartment(event.target.value);
                      setResultPage(1);
                    }}
                  >
                    <option value="">{selected.size === 1 ? '전체 부서' : '기관 1개 선택 후 이용'}</option>
                    {departments.map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={phoneOnly} onChange={(event) => { setPhoneOnly(event.target.checked); setResultPage(1); }} />
                  전화번호가 있는 결과만
                </label>
              </Card>

              <Card title="검색 결과" description={query ? `${formatCount(results.length)}건` : '검색어를 입력하면 결과가 나타납니다.'}>
                {!query ? (
                  <p className="m-0 text-sm text-slate-500">업무명, 담당자, 전화번호로 바로 찾을 수 있습니다.</p>
                ) : (
                  <div className="grid gap-3">
                    <input
                      type="search"
                      aria-label="결과 내 검색"
                      className={inputClass}
                      value={within}
                      placeholder="결과 내 검색"
                      onChange={(event) => {
                        setWithin(event.target.value);
                        setResultPage(1);
                      }}
                    />
                    {results.length === 0 ? (
                      <p className="m-0 text-sm text-slate-500">{selected.size ? '조건에 맞는 연락처가 없습니다.' : '검색할 기관을 선택해 주세요.'}</p>
                    ) : null}
                    {totalPages > 1 ? (
                      <nav className="flex flex-wrap items-center gap-2" aria-label="검색 결과 페이지">
                        <button type="button" className={btnClass} disabled={currentPage === 1} onClick={() => setResultPage(currentPage - 1)}>이전</button>
                        <span className="text-sm text-slate-600">{formatCount(currentPage)} / {formatCount(totalPages)} 페이지</span>
                        <button type="button" className={btnClass} disabled={currentPage === totalPages} onClick={() => setResultPage(currentPage + 1)}>다음</button>
                      </nav>
                    ) : null}
                    {results.slice(offset, offset + pageSize).map((contact, index) => (
                      <ContactCard key={`${contact.sid}-${offset + index}`} contact={contact} />
                    ))}
                  </div>
                )}
              </Card>
            </div>
            </div>
          </div>
        ) : (
          <Card
            className="dge-settings-card"
            title="기관 목록 관리"
            description={data.hostReady ? '기본 기관, 표시 순서, 업무분장 주소를 바꿉니다. 주소는 https 만 저장합니다.' : '이 앱에서는 기관 목록을 볼 수만 있습니다. 주소 저장과 연락처 갱신은 앱을 업데이트한 뒤 사용할 수 있습니다.'}
            actions={<span className="text-xs text-slate-500">{formatCount(sources.length)}개 기관</span>}
          >
            <div className="dge-settings-grid mb-2 px-1 text-xs font-semibold text-slate-500">
              <span>기본</span>
              <span>기관명</span>
              <span>자료 구분</span>
              <span>주소</span>
              <span>최종 갱신</span>
            </div>
            <div className="dge-settings-list space-y-2 pr-1">
              {sources.map((source) => (
                <div
                  key={source.id}
                  className={`dge-settings-grid rounded-xl border px-2 py-2 ${activeId === source.id ? 'border-slate-400 bg-slate-50' : 'border-slate-200 bg-white'}`}
                  onClick={() => setActiveId(source.id)}
                >
                  <label className="flex justify-center">
                    <input
                      type="checkbox"
                      checked={source.selected}
                      onChange={(event) => setSources((current) => current.map((item) => item.id === source.id ? { ...item, selected: event.target.checked } : item))}
                    />
                  </label>
                  <input className={inputClass} value={source.agency} onChange={(event) => setSources((current) => current.map((item) => item.id === source.id ? { ...item, agency: event.target.value } : item))} />
                  <input className={inputClass} value={source.label} onChange={(event) => setSources((current) => current.map((item) => item.id === source.id ? { ...item, label: event.target.value } : item))} />
                  <input className={inputClass} value={source.url} onChange={(event) => setSources((current) => current.map((item) => item.id === source.id ? { ...item, url: event.target.value } : item))} />
                  <span className="text-xs text-slate-500">{data.meta?.sources?.[source.id] || '갱신 전'}</span>
                </div>
              ))}
            </div>
            <div className="dge-settings-actions mt-4 flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-sm">
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => {
                  const id = `custom-${Date.now().toString(36)}`;
                  setSources((current) => [...current, { id, agency: '새 기관', label: '업무분장', url: 'https://', minimum: 1, selected: true }]);
                  setActiveId(id);
                }}
              >
                기관 추가
              </button>
              <button type="button" className={btnClass} disabled={busy} onClick={() => moveSource(sources, activeId, 'top', setSources)}>맨 위로</button>
              <button type="button" className={btnClass} disabled={busy} onClick={() => moveSource(sources, activeId, -1, setSources)}>위로</button>
              <button type="button" className={btnClass} disabled={busy} onClick={() => moveSource(sources, activeId, 1, setSources)}>아래로</button>
              <button type="button" className={btnClass} disabled={busy} onClick={() => moveSource(sources, activeId, 'bottom', setSources)}>맨 아래로</button>
              <button type="button" className={btnDangerClass} disabled={busy || !activeId} onClick={() => {
                setSources((current) => current.filter((source) => source.id !== activeId));
                setActiveId('');
                setStatus('목록에서 뺐습니다. 변경사항 저장을 눌러야 반영됩니다.');
              }}>삭제</button>
              <button type="button" className={btnPrimaryClass} disabled={busy} onClick={() => void saveSources()}>변경사항 저장</button>
              <button type="button" className={btnPrimaryClass} disabled={busy} onClick={() => void refreshSelected()}>선택 기관 갱신</button>
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void run(async () => {
                  if (!data.hostReady) throw new Error('기관 목록을 가져오려면 앱을 업데이트해야 합니다.');
                  const result = await api('dgeContacts.importSources');
                  if (result.canceled) return;
                  setSources(result.sources);
                  setActiveId(result.sources[0]?.id || '');
                  setStatus(`${result.sources.length}개 기관 자료를 가져왔습니다. 확인 후 변경사항 저장을 눌러 주세요.`);
                })}
              >
                가져오기
              </button>
              <button
                type="button"
                className={btnClass}
                disabled={busy}
                onClick={() => void run(async () => {
                  if (!data.hostReady) throw new Error('기관 목록을 내보내려면 앱을 업데이트해야 합니다.');
                  const result = await api('dgeContacts.exportSources', { sources });
                  if (!result.canceled) setStatus(`기관 목록을 내보냈습니다. ${result.filePath}`);
                })}
              >
                내보내기
              </button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

/** @param {object[]} sources @param {string} activeId @param {number | 'top' | 'bottom'} direction @param {(next: object[]) => void} setSources */
function moveSource(sources, activeId, direction, setSources) {
  const index = sources.findIndex((source) => source.id === activeId);
  if (index < 0) return;
  const next = [...sources];
  const [item] = next.splice(index, 1);
  if (direction === 'top') next.unshift(item);
  else if (direction === 'bottom') next.push(item);
  else {
    const target = Math.min(next.length, Math.max(0, index + direction));
    next.splice(target, 0, item);
  }
  setSources(next);
}
