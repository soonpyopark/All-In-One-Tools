import { getNative } from '@app/lib/apiClient.js';

/** 끌어다 놓은 파일의 실제 경로를 돌려준다. */
export function pathsFromDropEvent(event) {
  const native = getNative();
  const files = [...(event.dataTransfer?.files ?? [])];
  if (files.length === 0 || !native?.getPathForFile) return [];
  return files.map((file) => native.getPathForFile(file)).filter(Boolean);
}
