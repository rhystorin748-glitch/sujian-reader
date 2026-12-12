import './styles/tokens.css';
import './styles/base.css';
import './styles/bookshelf.css';
import './styles/reader.css';

import { applyPwaUpdate, initPwa, subscribeUpdateAvailable } from './pwa/pwa-manager.js';
import { applySettingsToDocument, loadSettings } from './storage/settings-store.js';
import { mountBookshelfView } from './ui/bookshelf/bookshelf-view.js';
import { showPwaUpdateBanner } from './ui/components/toast.js';
import { mountReaderView } from './ui/reader/reader-view.js';
import { getCurrentRoute, subscribeRoute, type AppRoute } from './ui/router.js';

export function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;

  applySettingsToDocument(loadSettings());
  initPwa();
  subscribeUpdateAvailable(() => {
    showPwaUpdateBanner(() => applyPwaUpdate());
  });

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

    cleanupCurrentView = mountReaderView(root, route.bookId);
  };

  subscribeRoute(renderRoute);
  renderRoute(getCurrentRoute());
}

if (typeof document !== 'undefined') {
  bootstrap();
}
