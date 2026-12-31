/**
 * ─── 기능 등록 지점 (frontend) ───────────────────────────────────────────────
 *
 * 본체에 남는 기능 화면은 `src/features/<id>/` 에 두고 아래 배열에 등록합니다.
 * 엑셀·한글·PDF 도구와 나머지 공식 도구는 사용자 플러그인으로 불러옵니다.
 * `platforms: ['win32']` 처럼 지정하면 해당 OS 빌드에서만 메뉴에 나타납니다.
 * 서버 쪽 API 는 `electron/modules/` 에 등록합니다.
 *
 * @typedef {{
 *   id: string,
 *   label: string,
 *   icon?: string,
 *   description?: string,
 *   color?: [string, string],
 *   platforms?: string[],
 *   pluginId?: string,
 *   bundled?: boolean,
 *   runtime?: 'html' | 'react',
 *   author?: string,
 *   component: import('react').ComponentType<any>,
 * }} FeatureDefinition
 */
import CapturePage from './capture/CapturePage.jsx';
import DashcamPage from './dashcam/DashcamPage.jsx';
import CleanupPage from './cleanup/CleanupPage.jsx';
import OcrPage from './ocr/OcrPage.jsx';
import ClockPage from './clock/ClockPage.jsx';
import HomePage from './home/HomePage.jsx';
import LauncherPage from './launcher/LauncherPage.jsx';
import PluginManagePage from './plugins/PluginManagePage.jsx';
import WindowsSystemPage from './windowsSystem/WindowsSystemPage.jsx';

/** @type {FeatureDefinition[]} */
export const FEATURES = [
  {
    id: 'home',
    label: '홈',
    icon: '🏠',
    description: '메뉴 바로가기와 즐겨찾기로 기능을 고릅니다.',
    color: ['#38bdf8', '#0284c7'],
    author: 'daniel',
    component: HomePage,
  },
  {
    id: 'launcher',
    label: '런처',
    icon: '🚀',
    description: '자주 쓰는 프로그램·웹사이트·폴더·파일을 바로 엽니다.',
    color: ['#fb923c', '#ea580c'],
    author: 'daniel',
    component: LauncherPage,
  },
  {
    id: 'capture',
    label: '매크로 & 화면 캡처',
    icon: '📸',
    description: '화면·창·영역을 캡처하고, 키보드·마우스 매크로 프리셋으로 페이지를 넘기며 자동 캡처합니다.',
    color: ['#ff7aa8', '#e0426f'],
    author: 'daniel',
    component: CapturePage,
  },
  {
    id: 'cleanup',
    label: '이미지 자르기 & PDF 저장',
    icon: '📚',
    description: '스크린샷 같은 이미지에서 특정 영역(예: 이북 화면)을 자동으로 추출하고, 연속된 유사 이미지는 제외해 PDF 로 만듭니다.',
    color: ['#40e0a8', '#11a46b'],
    author: 'daniel',
    component: CleanupPage,
  },
  {
    id: 'pdf-ocr',
    label: 'OCR 변환(PDF & 이미지)',
    icon: '🔤',
    description: '스캔 PDF·이미지에 검색 가능한 글자 층을 붙입니다. 기본 한국어·영어.',
    color: ['#38bdf8', '#0284c7'],
    author: 'daniel',
    component: OcrPage,
  },
  {
    id: 'dashcam',
    label: 'USB 카메라 녹화',
    icon: '📹',
    description:
      'USB 웹캠·마이크로 블랙박스처럼 구간 분할 녹화합니다. 용량 한도 초과 시 오래된 파일부터 삭제합니다. (Windows)',
    color: ['#fb7185', '#e11d48'],
    platforms: ['win32'],
    author: 'daniel',
    component: DashcamPage,
  },
  {
    id: 'clock',
    label: '시간 & 알람',
    icon: '⏰',
    description: '현재 시각, 타이머, 알람을 사용합니다. 다른 메뉴에 있어도 알림이 울립니다.',
    color: ['#67e8f9', '#0891b2'],
    author: 'daniel',
    component: ClockPage,
  },
  {
    id: 'windows-system',
    label: 'Windows 시스템 관리',
    icon: '🪟',
    description: '제어판·컴퓨터관리·서비스·작업 스케줄러 바로가기, 화면보호기 끄기, Windows 비밀번호 변경(Windows 전용).',
    color: ['#60a5fa', '#2563eb'],
    platforms: ['win32'],
    author: 'daniel',
    component: WindowsSystemPage,
  },
  {
    id: 'plugin-manager',
    label: '플러그인 관리',
    icon: '🧩',
    description: '공식 플러그인을 받고, 사용자 플러그인을 추가·삭제하며, 개발 안내를 앱 안에서 보고 복사합니다.',
    color: ['#a78bfa', '#7c3aed'],
    author: 'daniel',
    component: PluginManagePage,
  },
];
