export type ToastTone = 'info' | 'error';

let containerEl: HTMLDivElement | null = null;

function ensureContainer(): HTMLDivElement {
  if (containerEl && document.body.contains(containerEl)) {
    return containerEl;
  }
  containerEl = document.createElement('div');
  containerEl.className = 'toast-container';
  containerEl.setAttribute('aria-live', 'polite');
  document.body.appendChild(containerEl);
  return containerEl;
}

export function showToast(message: string, tone: ToastTone = 'info', durationMs = 2800): void {
  const container = ensureContainer();
  const item = document.createElement('div');
  item.className = tone === 'error' ? 'toast toast-error' : 'toast';
  item.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  item.textContent = message;
  container.appendChild(item);

  window.setTimeout(() => {
    item.remove();
  }, durationMs);
}

let updateBannerEl: HTMLDivElement | null = null;

/** 展示风格 B 极简克制的 PWA 新版本刷新提示条 */
export function showPwaUpdateBanner(onReload: () => void): () => void {
  if (updateBannerEl && document.body.contains(updateBannerEl)) {
    return () => {
      updateBannerEl?.remove();
      updateBannerEl = null;
    };
  }

  const banner = document.createElement('div');
  banner.className = 'pwa-update-banner';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.dataset.testid = 'pwa-update-banner';

  const text = document.createElement('span');
  text.className = 'pwa-update-text';
  text.textContent = '发现新版本，刷新即可生效';

  const actions = document.createElement('div');
  actions.className = 'pwa-update-actions';

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.className = 'pwa-update-reload-btn';
  reloadBtn.textContent = '立即刷新';
  reloadBtn.dataset.testid = 'pwa-update-reload-btn';
  reloadBtn.addEventListener('click', () => {
    banner.remove();
    updateBannerEl = null;
    onReload();
  });

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'pwa-update-dismiss-btn';
  dismissBtn.textContent = '×';
  dismissBtn.setAttribute('aria-label', '关闭更新提示');
  dismissBtn.dataset.testid = 'pwa-update-dismiss-btn';
  dismissBtn.addEventListener('click', () => {
    banner.remove();
    updateBannerEl = null;
  });

  actions.append(reloadBtn, dismissBtn);
  banner.append(text, actions);
  document.body.appendChild(banner);
  updateBannerEl = banner;

  return () => {
    banner.remove();
    if (updateBannerEl === banner) {
      updateBannerEl = null;
    }
  };
}
