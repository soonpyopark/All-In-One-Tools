import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setAppContext } from '../electron/context.js';
import { getPublicSettings, getSettings, updateSettings } from '../electron/settingsService.js';

function useTempSettings(t) {
  const stateRoot = mkdtempSync(path.join(tmpdir(), 'alltools-settings-'));
  t.after(() => rmSync(stateRoot, { recursive: true, force: true }));
  setAppContext({ isDev: false, projectRoot: stateRoot, distDir: stateRoot, stateRoot, portable: false });
  return path.join(stateRoot, 'settings.json');
}

test('신규 설치와 트레이 설정이 없는 기존 파일에서 기본값은 꺼짐이다', (t) => {
  const file = useTempSettings(t);
  assert.equal(getSettings().closeToTray, false);
  assert.equal(getPublicSettings().closeToTray, false);
  writeFileSync(file, JSON.stringify({ startupUpdateCheck: false }));
  assert.equal(getSettings().closeToTray, false);
  assert.equal(getSettings().startupUpdateCheck, false);
});

test('저장한 트레이 선택은 유지되며 설정에서 다시 끌 수 있다', async (t) => {
  const file = useTempSettings(t);
  writeFileSync(file, JSON.stringify({ closeToTray: true }));
  assert.equal(getSettings().closeToTray, true);
  await updateSettings({ startupUpdateCheck: false });
  assert.equal(getPublicSettings().closeToTray, true);
  await updateSettings({ closeToTray: false });
  assert.equal(getSettings().closeToTray, false);
});
