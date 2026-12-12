export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

type InstallListener = (available: boolean) => void;
type UpdateListener = () => void;

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<InstallListener>();
const updateListeners = new Set<UpdateListener>();
let updateAvailable = false;
let initialized = false;

function notifyListeners(): void {
  const available = canPromptInstall();
  for (const listener of listeners) {
    listener(available);
  }
}

function notifyUpdateListeners(): void {
  if (updateAvailable) return;
  updateAvailable = true;
  for (const listener of updateListeners) {
    listener();
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches);
  const iosStandalone = Boolean((navigator as { standalone?: boolean }).standalone);
  return mediaStandalone || iosStandalone;
}

export function canPromptInstall(): boolean {
  return deferredInstallPrompt !== null && !isStandalonePwa();
}

export function subscribeInstallAvailability(listener: InstallListener): () => void {
  listeners.add(listener);
  listener(canPromptInstall());
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeUpdateAvailable(listener: UpdateListener): () => void {
  updateListeners.add(listener);
  if (updateAvailable) {
    listener();
  }
  return () => {
    updateListeners.delete(listener);
  };
}

export function applyPwaUpdate(): void {
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

export interface ServiceWorkerContainerLike {
  controller: unknown;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

/** 仅在已有旧 Service Worker 控制页面并切换至新版本时触发更新提示，避免首次安装误报 */
export function attachServiceWorkerUpdateMonitor(
  swContainer: ServiceWorkerContainerLike,
  onUpdateReady: () => void,
): { markUpdatePending: () => void; dispose: () => void } {
  const hadInitialController = Boolean(swContainer.controller);
  let updatePending = false;
  let notified = false;

  const fireOnce = () => {
    if (notified) return;
    notified = true;
    onUpdateReady();
  };

  const handleControllerChange = () => {
    if (hadInitialController || updatePending) {
      fireOnce();
    }
  };

  swContainer.addEventListener('controllerchange', handleControllerChange);

  return {
    markUpdatePending: () => {
      updatePending = true;
    },
    dispose: () => {
      swContainer.removeEventListener?.('controllerchange', handleControllerChange);
    },
  };
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredInstallPrompt) return 'unavailable';
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  notifyListeners();

  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    return choice.outcome;
  } catch {
    return 'dismissed';
  }
}

export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    notifyListeners();
  });

  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(display-mode: standalone)');
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', notifyListeners);
    }
  }

  // 仅在非开发服务器环境下注册 Service Worker，避免干扰本地 HMR 热更新
  const isDev = Boolean(
    (import.meta as { env?: { DEV?: boolean } }).env?.DEV,
  );
  if (isDev || !('serviceWorker' in navigator)) return;

  const updateMonitor = attachServiceWorkerUpdateMonitor(navigator.serviceWorker, () => {
    notifyUpdateListeners();
  });

  const register = () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          updateMonitor.markUpdatePending();
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              updateMonitor.markUpdatePending();
              installing.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(() => {
        // 在受限协议（如 file://）下忽略 SW 注册失败
      });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
