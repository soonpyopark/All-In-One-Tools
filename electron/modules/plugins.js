/**
 * 플러그인 목록·관리·호출 API.
 */
import { BrowserWindow, clipboard, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { ApiError, defineApi } from '../api/registry.js';
import {
  createUserPlugin,
  inspectUserPluginFolder,
  installUserPlugin,
  installUserPluginZip,
  readPluginGuide,
  removeUserPlugin,
} from '../plugins/pluginCatalog.js';
import { prepareUserReactPlugin } from '../plugins/compileReactPlugin.js';
import {
  fetchOfficialPluginZip,
  installAllOfficialPlugins,
  installOfficialPlugin,
  listOfficialPlugins,
} from '../plugins/pluginDownload.js';
import { invokePluginApi, listPlugins, openPluginsFolder } from '../plugins/pluginHost.js';

function parentWindow() {
  return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || undefined;
}

function asApiError(err, status = 400) {
  if (err instanceof ApiError) return err;
  const message = err instanceof Error ? err.message : String(err);
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  const conflict = code === 'EXISTS' || code === 'ID_CONFLICT';
  /** @type {Record<string, unknown>} */
  const extra = code ? { code } : {};
  if (err && typeof err === 'object') {
    for (const key of ['existingName', 'incomingName', 'existingAuthor', 'incomingAuthor']) {
      if (key in err && typeof err[key] === 'string') extra[key] = err[key];
    }
  }
  return new ApiError(message, conflict ? 409 : status, extra);
}

export function register() {
  defineApi('plugins.list', () => listPlugins());

  defineApi('plugins.officialCatalog', async () => {
    try {
      return await listOfficialPlugins();
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.installOfficial', async (body) => {
    try {
      return await installOfficialPlugin(typeof body?.id === 'string' ? body.id : '', {
        overwrite: body?.overwrite === true,
      });
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.downloadOfficial', async (body) => {
    try {
      const { fileName, data } = await fetchOfficialPluginZip(typeof body?.id === 'string' ? body.id : '');
      const result = await dialog.showSaveDialog(parentWindow() ?? undefined, {
        title: '공식 플러그인 다운로드',
        defaultPath: fileName,
        filters: [{ name: '플러그인 zip', extensions: ['zip'] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      await writeFile(result.filePath, data);
      return { canceled: false, filePath: result.filePath };
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.installOfficialAll', async () => {
    try {
      return await installAllOfficialPlugins();
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.prepareReact', async (body) => {
    try {
      return await prepareUserReactPlugin(typeof body?.id === 'string' ? body.id : '');
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.openFolder', async () => {
    return openPluginsFolder();
  });

  defineApi('plugins.readGuide', () => {
    try {
      return readPluginGuide();
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.copyGuide', () => {
    try {
      const guide = readPluginGuide();
      clipboard.writeText(guide.text);
      return { ok: true };
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.inspectFolder', (body) => {
    try {
      return inspectUserPluginFolder(typeof body?.path === 'string' ? body.path : '');
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.install', (body) => {
    try {
      return installUserPlugin(typeof body?.path === 'string' ? body.path : '', {
        overwrite: body?.overwrite === true,
      });
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.installZip', (body) => {
    try {
      return installUserPluginZip(typeof body?.path === 'string' ? body.path : '', {
        overwrite: body?.overwrite === true,
      });
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.create', (body) => {
    try {
      return createUserPlugin(body ?? {});
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.remove', (body) => {
    try {
      return removeUserPlugin(typeof body?.id === 'string' ? body.id : '');
    } catch (err) {
      throw asApiError(err);
    }
  });

  defineApi('plugins.invoke', async (body) => {
    const pluginId = typeof body?.pluginId === 'string' ? body.pluginId.trim() : '';
    const method = typeof body?.method === 'string' ? body.method.trim() : '';
    const args = body?.args && typeof body.args === 'object' ? body.args : {};
    try {
      const result = await invokePluginApi(pluginId, method, args);
      return { result };
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : String(err));
    }
  });
}
