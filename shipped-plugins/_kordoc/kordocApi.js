import { api, getNative } from '@app/lib/apiClient.js';

/** 한글 문서 도구가 쓰는 본체 API. */
export const kordoc = {
  parse: (filePath, options) => api('kordoc.parse', { filePath, options }),
  compare: (oldPath, newPath) => api('kordoc.compare', { oldPath, newPath }),
  inspectForm: (payload) => api('kordoc.inspectForm', payload),
  fill: (payload) => api('kordoc.fill', payload),
  templates: () => api('kordoc.templates'),
  generate: (payload) => api('kordoc.generate', payload),
  patch: (payload) => api('kordoc.patch', payload),
  render: (payload) => api('kordoc.render', payload),
  lint: (text, munche) => api('kordoc.lint', { text, munche }),
  redact: (payload) => api('kordoc.redact', payload),
  seal: (payload) => api('kordoc.seal', payload),
  info: () => api('kordoc.info'),
  checkUpdate: () => api('kordoc.checkUpdate'),
  saveText: (filePath, text) => api('files.saveText', { filePath, text }),
  openFiles: (options) => api('files.open', options ?? {}),
  openFolder: () => api('files.folder'),
  saveFile: (options) => api('files.save', options ?? {}),
  showItem: (filePath) => api('files.showItem', { filePath }),
  pathForFile: (file) => getNative()?.getPathForFile?.(file) ?? '',
  batchParse: (payload) => api('kordoc.batchParse', payload),
};
