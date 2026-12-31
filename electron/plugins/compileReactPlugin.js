/**
 * 사용자 React 플러그인 화면을 앱에서 열 수 있게 묶는다.
 * React 와 공식 UI 는 앱 쪽 모듈을 그대로 쓰도록 바깥에 둔다.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAppContext } from '../context.js';
import {
  pluginDataDir,
  pluginRoot,
  readPluginManifest,
  resolveAppFolder,
} from './pluginCatalog.js';

export const REACT_BUNDLE_NAME = '__react_bundle.js';

/** 플러그인이 앱에서 그대로 가져다 쓸 수 있는 모듈. */
export const HOST_MODULES = Object.freeze([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  '@app/components/settings/ui.jsx',
  '@app/lib/apiClient.js',
  '@app/context/DialogContext.jsx',
  '@app/components/common/InputDropZone.jsx',
  '@app/lib/openLocalFile.js',
  '@app/lib/openExternal.js',
  '@app/context/JobActivityContext.jsx',
  '@app/hooks/useJobProgressScroll.js',
  '@app/hooks/useLoad.js',
  '@app/lib/exportDone.jsx',
  '@app/components/common/HeaderRangeInputs.jsx',
  '@app/lib/dropPaths.js',
  '@app/lib/resetWindowSize.js',
  '@app/components/common/TinyPdfEditorLink.jsx',
  '@app/lib/pdfPasswords.js',
  '@app/features/cleanup/CleanupPage.jsx',
  'marked',
  'jsqr',
  'fflate',
]);

const HOST_MODULE_SET = new Set(HOST_MODULES);

/**
 * 설치본에서는 esbuild 실행 파일이 app.asar 가 아니라 unpacked 폴더에 있다.
 * esbuild 는 모듈을 처음 읽을 때 경로를 고정하므로, 불러오기 전에 맞춰 둔다.
 */
function ensurePackagedEsbuildBinary() {
  if (process.env.ESBUILD_BINARY_PATH && fs.existsSync(process.env.ESBUILD_BINARY_PATH)) return;
  const resources = process.resourcesPath;
  if (!resources) return;
  const binaryName = process.platform === 'win32' ? 'esbuild.exe' : path.join('bin', 'esbuild');
  const unpacked = path.join(
    resources,
    'app.asar.unpacked',
    'node_modules',
    `@esbuild/${process.platform}-${process.arch}`,
    binaryName,
  );
  if (fs.existsSync(unpacked)) process.env.ESBUILD_BINARY_PATH = unpacked;
}

/** @returns {Promise<typeof import('esbuild')>} */
async function loadEsbuild() {
  ensurePackagedEsbuildBinary();
  return import('esbuild');
}

/**
 * @param {string} dir
 * @returns {string}
 */
function hashPluginSources(dir) {
  const hash = createHash('sha256');
  const walk = (current) => {
    for (const name of fs.readdirSync(current).sort()) {
      if (name.startsWith('.')) continue;
      const full = path.join(current, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      hash.update(path.relative(dir, full));
      hash.update(fs.readFileSync(full));
    }
  };
  walk(dir);
  return hash.digest('hex').slice(0, 16);
}

/**
 * 사용자 React 플러그인을 컴파일하고 화면이 불러올 주소를 돌려준다.
 * 공식 플러그인도 받은 폴더의 화면을 같은 방식으로 연다.
 * @param {string} pluginId
 */
export async function prepareUserReactPlugin(pluginId) {
  const id = String(pluginId ?? '').trim();
  const manifest = readPluginManifest(id);
  if (!manifest || manifest.runtime !== 'react') {
    throw new Error('React 플러그인이 아닙니다.');
  }
  const root = pluginRoot(id);
  if (!root) throw new Error('플러그인 폴더를 찾을 수 없습니다.');
  const entry = path.join(root, manifest.entry);
  if (!fs.existsSync(entry)) throw new Error(`React 화면 파일(${manifest.entry})이 없습니다.`);

  const outDir = pluginDataDir(id);
  fs.mkdirSync(outDir, { recursive: true });
  const outfile = path.join(outDir, REACT_BUNDLE_NAME);
  const stampPath = path.join(outDir, 'react-bundle.hash');
  const hash = hashPluginSources(root);
  const cssPath = path.join(root, 'plugin.css');
  const cssUrl = fs.existsSync(cssPath) ? `alltools-plugin://${id}/plugin.css` : '';

  if (fs.existsSync(outfile) && fs.existsSync(stampPath) && fs.readFileSync(stampPath, 'utf8') === hash) {
    return {
      builtin: false,
      url: `alltools-plugin://${id}/${REACT_BUNDLE_NAME}?v=${hash}`,
      hash,
      cssUrl,
    };
  }

  // esbuild 실행 파일은 asar 안을 읽지 못하므로 unpacked 쪽 shared 를 가리킨다.
  const sharedDir = resolveAppFolder(path.join(getAppContext().projectRoot, 'shared'));
  try {
    const { build } = await loadEsbuild();
    await build({
      absWorkingDir: root,
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      jsx: 'automatic',
      jsxDev: false,
      target: ['chrome120'],
      logLevel: 'silent',
      alias: {
        '@shared': sharedDir,
      },
      plugins: [
        {
          name: 'alltools-host-modules',
          setup(buildApi) {
            buildApi.onResolve({ filter: /.*/ }, (args) => {
              if (args.path.startsWith('.') || path.isAbsolute(args.path)) return null;
              if (args.path.startsWith('@shared/') || args.path === '@shared') return null;
              if (HOST_MODULE_SET.has(args.path)) {
                return { path: args.path, external: true };
              }
              return {
                errors: [{ text: `플러그인에서 쓸 수 없는 모듈입니다: ${args.path}` }],
              };
            });
          },
        },
      ],
    });
  } catch (err) {
    const detail = err && typeof err === 'object' && 'errors' in err && Array.isArray(err.errors)
      ? err.errors.map((item) => item.text).filter(Boolean).join(' ')
      : '';
    throw new Error(detail || (err instanceof Error ? err.message : 'React 플러그인을 열 수 없습니다.'));
  }

  fs.writeFileSync(stampPath, hash, 'utf8');
  return {
    builtin: false,
    url: `alltools-plugin://${id}/${REACT_BUNDLE_NAME}?v=${hash}`,
    hash,
    cssUrl,
  };
}

/**
 * 컴파일된 React 묶음 파일 경로.
 * @param {string} pluginId
 */
export function reactBundlePath(pluginId) {
  return path.join(pluginDataDir(pluginId), REACT_BUNDLE_NAME);
}
