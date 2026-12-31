/**
 * 사용자 React 플러그인이 앱 화면과 같은 모듈을 쓰도록 호스트를 준비한다.
 */
import { unzlibSync, zlibSync } from 'fflate';
import jsQR from 'jsqr';
import { marked } from 'marked';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom';
import HeaderRangeInputs from '../components/common/HeaderRangeInputs.jsx';
import InputDropZone from '../components/common/InputDropZone.jsx';
import TinyPdfEditorLink from '../components/common/TinyPdfEditorLink.jsx';
import * as ui from '../components/settings/ui.jsx';
import { useDialog } from '../context/DialogContext.jsx';
import { useJobActivity, useReportJobRunning } from '../context/JobActivityContext.jsx';
import CleanupPage from '../features/cleanup/CleanupPage.jsx';
import { useJobProgressScroll } from '../hooks/useJobProgressScroll.js';
import { useLoad } from '../hooks/useLoad.js';
import { ApiRequestError, api, getNative } from '../lib/apiClient.js';
import { canResolveDroppedFiles, pathsFromDropEvent } from '../lib/dropPaths.js';
import { showExportDone, splitExportPath } from '../lib/exportDone.jsx';
import { openExternalUrl } from '../lib/openExternal.js';
import { openLocalFile, previewAttachedFile } from '../lib/openLocalFile.js';
import { collectPdfPasswords } from '../lib/pdfPasswords.js';
import { resetWindowSize } from '../lib/resetWindowSize.js';

/** 플러그인 묶음이 불러오기 전에 한 번 호출한다. */
export function installPluginHost() {
  window.__alltoolsHost = {
    React,
    ReactDOM,
    jsxRuntime,
    ui,
    api,
    getNative,
    ApiRequestError,
    useDialog,
    InputDropZone,
    openLocalFile,
    previewAttachedFile,
    openExternalUrl,
    useJobActivity,
    useReportJobRunning,
    useJobProgressScroll,
    useLoad,
    HeaderRangeInputs,
    TinyPdfEditorLink,
    CleanupPage,
    showExportDone,
    splitExportPath,
    pathsFromDropEvent,
    canResolveDroppedFiles,
    resetWindowSize,
    collectPdfPasswords,
    marked,
    jsQR,
    zlibSync,
    unzlibSync,
  };
}
