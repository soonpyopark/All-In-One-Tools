import assert from 'node:assert/strict';
import { appendReleaseFiles, releaseBody } from './publish-release.mjs';

const summary = '### v1.0.2.7~v1.0.2.8\r\n- 미리보기 장치 맞춤과 녹화 안내';
const body = releaseBody('- 아홉', ['x.msi'], summary);
assert.equal(
  body,
  '## 변경\n- 아홉\n\n## 파일\n- x.msi\n\n## 이전 버전 이력\n\n### v1.0.2.7~v1.0.2.8\n- 미리보기 장치 맞춤과 녹화 안내\n',
);
assert.match(
  releaseBody('- 플러그인', ['AllTools_plugin_date-calc.zip', 'plugins.json']),
  /- AllTools_plugin_date-calc\.zip — 날짜 계산기\. .+\n- plugins\.json — 공식 플러그인 목록과 확인 값/,
);
assert.match(releaseBody('- 새 변경', [], '### v1.0.2.8\n- WebP 지원'), /### v1\.0\.2\.8\n/);
assert.throws(() => releaseBody('- 새 변경', [], '### v1.0.2.7\n- 일곱\n### v1.0.2.8\n- 여덟'), /이력 파일/);
assert.throws(() => releaseBody('- 새 변경', [], '### v1.0.2.8'), /이력 파일/);
assert.equal(releaseBody('- only', ['f.zip']).includes('이전 버전 이력'), false);

const withMac = appendReleaseFiles(body.replace(/\n/g, '\r\n'), ['x.msi', 'mac.dmg']);
assert.equal(withMac, body.replace('- x.msi\n', '- x.msi\n- mac.dmg\n'));
assert.equal(appendReleaseFiles(withMac, ['mac.dmg']), withMac);
assert.equal(appendReleaseFiles('## 파일\n- f.zip\n', ['x.msi']), '## 파일\n- f.zip\n- x.msi\n');
assert.equal(
  appendReleaseFiles('## 파일\n- AllTools_plugin_date-calc.zip — 날짜 계산기. 설명\n', ['AllTools_plugin_date-calc.zip', 'mac.dmg']),
  '## 파일\n- AllTools_plugin_date-calc.zip — 날짜 계산기. 설명\n- mac.dmg\n',
);
assert.match(
  appendReleaseFiles('## 변경\n- 변경\n\n## 이전 버전 이력\n\n### v1.0.0\n- 내용', ['mac.dmg']),
  /## 파일\n- mac\.dmg\n\n## 이전 버전 이력/,
);

console.log('publish-release-notes.test.mjs: ok');
