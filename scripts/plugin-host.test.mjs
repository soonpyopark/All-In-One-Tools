import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { setAppContext } from '../electron/context.js';
import { listPlugins } from '../electron/plugins/pluginCatalog.js';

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

test('처음 실행하면 예제 플러그인과 개발 안내가 준비된다', (t) => {
  useTempPlugins(t);
  const result = listPlugins();
  assert.equal(result.errors.length, 0);
  assert.equal(result.plugins.some((plugin) => plugin.id === 'sample-adder'), true);
  assert.equal(result.plugins.find((plugin) => plugin.id === 'sample-adder')?.featureId, 'plugin-sample-adder');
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
