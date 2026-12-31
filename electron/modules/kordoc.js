import { ApiError, defineApi } from '../api/registry.js';
import {
  batchParse,
  checkKordocUpdate,
  compareDocuments,
  fillDocument,
  generateDocument,
  getRuntimeInfo,
  inspectForm,
  lintText,
  listBuiltinTemplates,
  parseDocument,
  patchDocument,
  redactDocument,
  renderDocument,
  sealDocument,
} from '../kordoc-service.js';

function wrap(fn) {
  return async (body) => {
    try {
      return await fn(body ?? {});
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  };
}

export function register() {
  defineApi('kordoc.info', wrap(getRuntimeInfo));
  defineApi('kordoc.checkUpdate', wrap(checkKordocUpdate));
  defineApi('kordoc.parse', wrap((body) => parseDocument(body.filePath, body.options)));
  defineApi('kordoc.compare', wrap((body) => compareDocuments(body.oldPath, body.newPath)));
  defineApi('kordoc.inspectForm', wrap((body) => inspectForm(body.filePath ?? null, body.template)));
  defineApi('kordoc.fill', wrap(fillDocument));
  defineApi('kordoc.templates', wrap(listBuiltinTemplates));
  defineApi('kordoc.generate', wrap(generateDocument));
  defineApi('kordoc.patch', wrap(patchDocument));
  defineApi('kordoc.render', wrap(renderDocument));
  defineApi('kordoc.lint', wrap((body) => lintText(body.text, body.munche)));
  defineApi('kordoc.redact', wrap(redactDocument));
  defineApi('kordoc.seal', wrap(sealDocument));
  defineApi('kordoc.batchParse', wrap(batchParse));
}
