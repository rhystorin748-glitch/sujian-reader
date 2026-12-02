import './styles/tokens.css';
import './styles/base.css';
import './styles/bookshelf.css';
import './styles/reader.css';

import { applySettingsToDocument, loadSettings } from './storage/settings-store.js';
import { mountBookshelfView } from './ui/bookshelf/bookshelf-view.js';
import { getCurrentRoute, navigateToBookshelf, subscribeRoute, type AppRoute } from './ui/router.js';

export function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;

  applySettingsToDocument(loadSettings());

  let cleanupCurrentView: (() => void) | null = null;

  const renderRoute = (route: AppRoute) => {
    if (cleanupCurrentView) {
      cleanupCurrentView();
      cleanupCurrentView = null;
    }

    if (route.view === 'bookshelf') {
      cleanupCurrentView = mountBookshelfView(root);
      return;
    }

    // 阶段 5 替换为完整阅读页
    root.innerHTML = `<main class="reader-page"><p>正在准备阅读页…</p></main>`;
    navigateToBookshelf();
  };

  subscribeRoute(renderRoute);
  renderRoute(getCurrentRoute());
}

if (typeof document !== 'undefined') {
  bootstrap();
}
