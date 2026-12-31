import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { api } from './lib/apiClient.js';
import { AppInfoProvider } from './context/AppInfoContext.jsx';
import { DialogProvider } from './context/DialogContext.jsx';
import { applyAccentColor } from './lib/theme.js';
import { installPluginHost } from './pluginHost/installHost.js';
import './styles/index.css';

installPluginHost();

const root = ReactDOM.createRoot(document.getElementById('root'));

function renderStatus(message) {
  root.render(
    <div className="flex h-full w-full items-center justify-center bg-[#0a1a33] px-6 text-sm text-[#8fa0b8]">
      {message}
    </div>,
  );
}

renderStatus('연결 중…');

api('app.info')
  .then((appInfo) => {
    applyAccentColor(appInfo.accentColor);
    document.title = appInfo.name;
    root.render(
      <React.StrictMode>
        <AppInfoProvider value={appInfo}>
          <DialogProvider>
            <App />
          </DialogProvider>
        </AppInfoProvider>
      </React.StrictMode>,
    );
  })
  .catch((error) => {
    renderStatus(error instanceof Error ? error.message : '프로그램 내부 통신에 실패했습니다.');
  });
