/**
 * HTML 플러그인 목록·호출 API.
 */
import { ApiError, defineApi } from '../api/registry.js';
import { invokePluginApi, listPlugins } from '../plugins/pluginHost.js';

export function register() {
  defineApi('plugins.list', () => listPlugins());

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
