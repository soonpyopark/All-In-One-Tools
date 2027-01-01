# 대구교육 연락처 플러그인 호스트 API

이 플러그인은 화면에서 인터넷에 직접 접속하지 않습니다.
기관 주소 저장과 연락처 갱신은 All In One Tools 본체의 아래 API 로 합니다.

- `dgeContacts.load` → `{ contacts, sources, meta, dataDir }`
- `dgeContacts.saveSources` `{ sources }` → 저장 후 같은 자료
- `dgeContacts.refresh` `{ ids }` → `{ data, results }`
- `dgeContacts.importSources` → `{ canceled, sources? }`
- `dgeContacts.exportSources` `{ sources }` → `{ canceled, filePath? }`

기관 항목: `{ id, agency, label, url, minimum, selected }`
주소는 `https://` 만 허용합니다.
갱신은 Windows 와 Microsoft Edge 가 필요합니다.
저장 자료는 플러그인 업데이트와 따로 `plugin-data/daniel-daegu-education-contacts` 에 남습니다.
