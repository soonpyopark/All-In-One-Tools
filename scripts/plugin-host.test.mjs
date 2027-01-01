import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { setAppContext } from '../electron/context.js';
import { strToU8, zipSync } from 'fflate';
import {
  createUserPlugin,
  installUserPlugin,
  installUserPluginZip,
  listPlugins,
  readPluginGuide,
  removeUserPlugin,
  resolveAppFolder,
} from '../electron/plugins/pluginCatalog.js';
import { prepareUserReactPlugin } from '../electron/plugins/compileReactPlugin.js';
import { SHIPPED_USER_PLUGIN_IDS } from '../electron/plugins/pluginCatalog.js';
import { fetchOfficialPluginZip } from '../electron/plugins/pluginDownload.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function useTempPlugins(t) {
  const stateRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugins-'));
  t.after(() => rmSync(stateRoot, { recursive: true, force: true }));
  setAppContext({
    isDev: true,
    projectRoot,
    distDir: projectRoot,
    stateRoot,
    portable: false,
  });
  return stateRoot;
}

test('개발 중 처음 실행하면 공식 사용자 플러그인과 개발 안내가 준비된다', (t) => {
  const stateRoot = useTempPlugins(t);
  const result = listPlugins();
  assert.equal(result.errors.length, 0);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'sample-adder'), false);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'date-calc')?.featureId, 'date-calc');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'date-calc')?.bundled, false);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'date-calc')?.runtime, 'react');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'date-calc')?.author, 'daniel');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'neis-permission')?.featureId, 'neis-permission');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'kordoc-convert')?.name, '마크다운 변환');
  assert.equal(result.plugins.some((plugin) => plugin.id === 'batch'), false);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'report-merge')?.platforms?.[0], 'win32');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'daniel-daegu-education-contacts')?.featureId, 'daniel-daegu-education-contacts');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'daniel-daegu-education-contacts')?.name, '대구교육 연락처 찾기');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'daniel-daegu-education-contacts')?.platforms?.[0], 'win32');
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'daniel-daegu-education-contacts', 'dge_contacts.json')), true);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'convert' && plugin.name === '마크다운 변환'), false);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'excel-merge')?.bundled, false);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'excel-merge')?.author, 'daniel');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'excel-merge')?.featureId, 'excel-merge');
  assert.equal(result.plugins.find((plugin) => plugin.id === 'hwp-merge')?.bundled, false);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'pdf-compress')?.bundled, false);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'excel-merge', 'plugin.json')), true);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'cleanup'), false);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'pdf-ocr'), false);
  assert.match(result.guidePath, /플러그인-개발안내\.md$/);
  assert.equal(result.pluginsDir, path.join(stateRoot, 'plugins'));
  assert.equal(result.plugins.some((plugin) => plugin.bundled === true), false);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'kordoc-convert', '_kordoc', 'kordocApi.js')), true);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'merge-gifs', 'convert', 'ConvertPage.jsx')), true);
});

test('배포 실행에서는 공식 플러그인을 자동으로 넣지 않는다', (t) => {
  const stateRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugins-packaged-'));
  t.after(() => rmSync(stateRoot, { recursive: true, force: true }));
  setAppContext({
    isDev: false,
    projectRoot,
    distDir: projectRoot,
    stateRoot,
    portable: false,
  });
  const result = listPlugins();
  assert.equal(result.plugins.some((plugin) => plugin.id === 'date-calc'), false);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'date-calc')), false);
  assert.match(result.guidePath, /플러그인-개발안내\.md$/);
});

test('잘못된 플러그인은 메뉴에 넣지 않고 이유를 남긴다', (t) => {
  const stateRoot = useTempPlugins(t);
  const badDir = path.join(stateRoot, 'plugins', 'Bad_Name');
  mkdirSync(badDir, { recursive: true });
  writeFileSync(path.join(badDir, 'plugin.json'), '{"id":"Bad_Name","name":"잘못됨","apiVersion":1}');
  writeFileSync(path.join(badDir, 'index.html'), '<html></html>');
  const result = listPlugins();
  assert.equal(result.plugins.some((plugin) => plugin.id === 'Bad_Name'), false);
  assert.equal(result.errors.some((item) => item.id === 'Bad_Name'), true);
});

test('직접 넣은 플러그인은 목록에 나타난다', (t) => {
  const stateRoot = useTempPlugins(t);
  listPlugins();
  const dir = path.join(stateRoot, 'plugins', 'hello-tool');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'plugin.json'),
    JSON.stringify({
      id: 'hello-tool',
      name: '인사 도구',
      icon: '👋',
      description: '테스트',
      version: '1.0.0',
      apiVersion: 1,
    }),
  );
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>인사</title>');
  const result = listPlugins();
  assert.equal(result.errors.length, 0);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'hello-tool'), true);
});

test('공식 엑셀 병합은 사용자 플러그인으로 들어가고 삭제할 수 있다', (t) => {
  const stateRoot = useTempPlugins(t);
  const listed = listPlugins();
  assert.equal(listed.plugins.find((plugin) => plugin.id === 'excel-merge')?.name, '엑셀 파일 병합');
  assert.equal(listed.plugins.find((plugin) => plugin.id === 'excel-merge')?.bundled, false);
  removeUserPlugin('excel-merge');
  const after = listPlugins();
  assert.equal(after.plugins.some((plugin) => plugin.id === 'excel-merge'), false);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'excel-merge')), false);
});

test('개발 안내는 앱에서 읽을 본문을 돌려준다', (t) => {
  useTempPlugins(t);
  const guide = readPluginGuide();
  assert.match(guide.text, /플러그인 개발 안내/);
  assert.match(guide.text, /플러그인 관리/);
  assert.match(guide.text, /시작 문구/);
  assert.match(guide.text, /개발자이름-기능이름/);
  assert.match(guide.text, /author/);
  assert.match(guide.text, /인터넷 연결은 본체가 한다/);
  assert.match(guide.text, /바로설치/);
});

test('숫자 더하기 예제는 처음 실행해도 넣지 않는다', (t) => {
  const stateRoot = useTempPlugins(t);
  const result = listPlugins();
  assert.equal(result.plugins.some((plugin) => plugin.id === 'sample-adder'), false);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'sample-adder')), false);
});

test('템플릿으로 만들고 삭제할 수 있다', async (t) => {
  const stateRoot = useTempPlugins(t);
  listPlugins();
  const created = createUserPlugin({ id: 'hello-make', name: '만들기 시험' });
  assert.equal(created.id, 'hello-make');
  assert.equal(created.name, '만들기 시험');
  assert.equal(created.author, 'daniel');
  assert.equal(listPlugins().plugins.some((plugin) => plugin.id === 'hello-make'), true);
  const prepared = await prepareUserReactPlugin('hello-make');
  assert.equal(prepared.builtin, false);
  assert.match(prepared.url, /__react_bundle\.js/);
  removeUserPlugin('hello-make');
  assert.equal(existsSync(path.join(stateRoot, 'plugins', 'hello-make')), false);
  assert.equal(listPlugins().plugins.some((plugin) => plugin.id === 'hello-make'), false);
});

function writeUserPlugin(dir, manifest) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(manifest));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>시험</title>');
}

test('같은 id 라도 이름이나 개발자가 다르면 설치하지 않는다', (t) => {
  const stateRoot = useTempPlugins(t);
  listPlugins();
  const sourceRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugin-conflict-'));
  t.after(() => rmSync(sourceRoot, { recursive: true, force: true }));

  const first = path.join(sourceRoot, 'minsu-invoice-check');
  writeUserPlugin(first, {
    id: 'minsu-invoice-check',
    name: '세금계산서 확인',
    author: '민수',
    version: '1.0.0',
    apiVersion: 1,
  });
  installUserPlugin(first);

  const renamed = path.join(sourceRoot, 'other-name', 'minsu-invoice-check');
  writeUserPlugin(renamed, {
    id: 'minsu-invoice-check',
    name: '계산서 검사',
    author: '하나',
    version: '1.0.0',
    apiVersion: 1,
  });
  assert.throws(() => installUserPlugin(renamed), (err) => err?.code === 'ID_CONFLICT');
  assert.throws(() => installUserPlugin(renamed, { overwrite: true }), (err) => err?.code === 'ID_CONFLICT');

  const otherAuthor = path.join(sourceRoot, 'other-author', 'minsu-invoice-check');
  writeUserPlugin(otherAuthor, {
    id: 'minsu-invoice-check',
    name: '세금계산서 확인',
    author: '하나',
    version: '1.1.0',
    apiVersion: 1,
  });
  assert.throws(() => installUserPlugin(otherAuthor), (err) => err?.code === 'ID_CONFLICT');

  const update = path.join(sourceRoot, 'update', 'minsu-invoice-check');
  writeUserPlugin(update, {
    id: 'minsu-invoice-check',
    name: '세금계산서 확인',
    author: '민수',
    version: '1.1.0',
    apiVersion: 1,
  });
  assert.throws(() => installUserPlugin(update), (err) => err?.code === 'EXISTS');
  const replaced = installUserPlugin(update, { overwrite: true });
  assert.equal(replaced.version, '1.1.0');
  assert.equal(replaced.author, '민수');
  assert.equal(
    JSON.parse(readFileSync(path.join(stateRoot, 'plugins', 'minsu-invoice-check', 'plugin.json'), 'utf8')).version,
    '1.1.0',
  );
});

test('사용자 React 플러그인을 추가하고 화면을 묶는다', async (t) => {
  useTempPlugins(t);
  listPlugins();
  const sourceRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugin-react-'));
  t.after(() => rmSync(sourceRoot, { recursive: true, force: true }));
  const dir = path.join(sourceRoot, 'minsu-hello-react');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'plugin.json'),
    JSON.stringify({
      id: 'minsu-hello-react',
      name: '인사 React',
      author: '민수',
      version: '1.0.0',
      apiVersion: 1,
      runtime: 'react',
      entry: 'HelloPage.jsx',
    }),
  );
  writeFileSync(
    path.join(dir, 'HelloPage.jsx'),
    `import { useState } from 'react';
import { btnPrimaryClass } from '@app/components/settings/ui.jsx';
export default function HelloPage() {
  const [text] = useState('안녕하세요');
  return <button type="button" className={btnPrimaryClass}>{text}</button>;
}
`,
  );
  const installed = installUserPlugin(dir);
  assert.equal(installed.runtime, 'react');
  assert.equal(installed.featureId, 'plugin-minsu-hello-react');
  assert.equal(listPlugins().plugins.some((plugin) => plugin.id === 'minsu-hello-react'), true);
  const prepared = await prepareUserReactPlugin('minsu-hello-react');
  assert.equal(prepared.builtin, false);
  assert.match(prepared.url, /__react_bundle\.js/);
  const bundle = readFileSync(
    path.join(listPlugins().pluginsDir, '..', 'plugin-data', 'minsu-hello-react', '__react_bundle.js'),
    'utf8',
  );
  assert.match(bundle, /\\uC548\\uB155\\uD558\\uC138\\uC694|안녕하세요/);
  assert.match(bundle, /@app\/components\/settings\/ui\.jsx/);
  assert.match(bundle, /from "react"/);
});

test('공식 React 플러그인을 받은 폴더에서 컴파일한다', async (t) => {
  useTempPlugins(t);
  listPlugins();
  for (const id of SHIPPED_USER_PLUGIN_IDS) {
    const prepared = await prepareUserReactPlugin(id);
    assert.equal(prepared.builtin, false);
    assert.match(prepared.url, /__react_bundle\.js/);
    const bundle = readFileSync(
      path.join(listPlugins().pluginsDir, '..', 'plugin-data', id, '__react_bundle.js'),
      'utf8',
    );
    assert.equal(bundle.length > 0, true);
  }
});

test('폴더에서 사용자 플러그인을 추가한다', (t) => {
  useTempPlugins(t);
  listPlugins();
  const sourceRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugin-src-'));
  t.after(() => rmSync(sourceRoot, { recursive: true, force: true }));
  const dir = path.join(sourceRoot, 'folder-tool');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'plugin.json'),
    JSON.stringify({ id: 'folder-tool', name: '폴더 도구', version: '1.0.0', apiVersion: 1 }),
  );
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>폴더</title>');
  const installed = installUserPlugin(dir);
  assert.equal(installed.featureId, 'plugin-folder-tool');
  const copied = JSON.parse(readFileSync(path.join(listPlugins().pluginsDir, 'folder-tool', 'plugin.json'), 'utf8'));
  assert.equal(copied.name, '폴더 도구');
});

function writePluginZip(zipPath, files) {
  /** @type {Record<string, Uint8Array>} */
  const entries = {};
  for (const [name, text] of Object.entries(files)) entries[name] = strToU8(text);
  writeFileSync(zipPath, zipSync(entries));
}

test('zip 에서 사용자 플러그인을 추가한다', (t) => {
  useTempPlugins(t);
  listPlugins();
  const sourceRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugin-zip-'));
  t.after(() => rmSync(sourceRoot, { recursive: true, force: true }));
  const zipPath = path.join(sourceRoot, 'zip-tool.zip');
  writePluginZip(zipPath, {
    'zip-tool/plugin.json': JSON.stringify({
      id: 'zip-tool',
      name: '압축 도구',
      version: '1.0.0',
      apiVersion: 1,
    }),
    'zip-tool/index.html': '<!doctype html><title>압축</title>',
  });
  const installed = installUserPluginZip(zipPath);
  assert.equal(installed.featureId, 'plugin-zip-tool');
  assert.equal(listPlugins().plugins.some((plugin) => plugin.id === 'zip-tool'), true);
});

test('루트에 파일이 있는 zip 도 설치한다', (t) => {
  useTempPlugins(t);
  listPlugins();
  const sourceRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugin-zip-root-'));
  t.after(() => rmSync(sourceRoot, { recursive: true, force: true }));
  const zipPath = path.join(sourceRoot, 'root-tool.zip');
  writePluginZip(zipPath, {
    'plugin.json': JSON.stringify({
      id: 'root-tool',
      name: '루트 도구',
      version: '1.0.0',
      apiVersion: 1,
    }),
    'index.html': '<!doctype html><title>루트</title>',
  });
  const installed = installUserPluginZip(zipPath);
  assert.equal(installed.id, 'root-tool');
});

test('플러그인 폴더에 넣은 zip 은 목록을 읽을 때 설치된다', (t) => {
  const stateRoot = useTempPlugins(t);
  listPlugins();
  const zipPath = path.join(stateRoot, 'plugins', 'drop-tool.zip');
  writePluginZip(zipPath, {
    'drop-tool/plugin.json': JSON.stringify({
      id: 'drop-tool',
      name: '넣은 도구',
      version: '1.0.0',
      apiVersion: 1,
    }),
    'drop-tool/index.html': '<!doctype html><title>넣음</title>',
  });
  const result = listPlugins();
  assert.equal(result.errors.length, 0);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'drop-tool'), true);
  assert.equal(existsSync(zipPath), false);
});

test('zip 경로 탈출은 설치하지 않는다', (t) => {
  useTempPlugins(t);
  listPlugins();
  const sourceRoot = mkdtempSync(path.join(tmpdir(), 'alltools-plugin-zip-slip-'));
  t.after(() => rmSync(sourceRoot, { recursive: true, force: true }));
  const zipPath = path.join(sourceRoot, 'slip.zip');
  writePluginZip(zipPath, {
    '../slip-tool/plugin.json': JSON.stringify({
      id: 'slip-tool',
      name: '탈출',
      version: '1.0.0',
      apiVersion: 1,
    }),
    '../slip-tool/index.html': '<!doctype html><title>탈출</title>',
  });
  assert.throws(() => installUserPluginZip(zipPath), /허용되지 않는 경로/);
});

test('설치본에서 한글 파일명이 깨진 개발 안내도 읽는다', (t) => {
  const fakeRoot = mkdtempSync(path.join(tmpdir(), 'alltools-guide-sdk-'));
  const stateRoot = mkdtempSync(path.join(tmpdir(), 'alltools-guide-state-'));
  t.after(() => {
    rmSync(fakeRoot, { recursive: true, force: true });
    rmSync(stateRoot, { recursive: true, force: true });
  });
  const sdk = path.join(fakeRoot, 'plugin-sdk');
  mkdirSync(path.join(sdk, 'template'), { recursive: true });
  writeFileSync(
    path.join(sdk, 'template', 'plugin.json'),
    JSON.stringify({ id: 'my-name-my-tool', name: '내 도구', version: '1.0.0', apiVersion: 1 }),
  );
  writeFileSync(
    path.join(sdk, `${'\u007f'.repeat(4)}-${'\u007f'.repeat(4)}.md`),
    '# All In One Tools 플러그인 개발 안내\n\n시작 문구\n',
  );
  setAppContext({
    isDev: false,
    projectRoot: fakeRoot,
    distDir: fakeRoot,
    stateRoot,
    portable: false,
  });
  const guide = readPluginGuide();
  assert.match(guide.text, /플러그인 개발 안내/);
  assert.equal(existsSync(path.join(stateRoot, 'plugins', '플러그인-개발안내.md')), true);
});

test('공식 플러그인 zip 은 확인 값을 검사한 뒤 내려받는다', async (t) => {
  useTempPlugins(t);
  const zip = await fetchOfficialPluginZip('date-calc');
  assert.equal(zip.fileName, 'AllTools_plugin_date-calc.zip');
  assert.equal(zip.data.subarray(0, 2).toString('utf8'), 'PK');
  assert.equal(zip.plugin.id, 'date-calc');
});

test('설치본 shared 는 asar 밖 unpacked 폴더에서 읽는다', (t) => {
  const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.build.asarUnpack.includes('shared/**/*'), true);

  const root = mkdtempSync(path.join(tmpdir(), 'alltools-shared-asar-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const asarShared = path.join(root, 'resources', 'app.asar', 'shared');
  const unpackedShared = path.join(root, 'resources', 'app.asar.unpacked', 'shared');
  mkdirSync(unpackedShared, { recursive: true });
  writeFileSync(path.join(unpackedShared, 'qrUi.js'), 'export const ok = true;\n');
  assert.equal(resolveAppFolder(asarShared), unpackedShared);
});
