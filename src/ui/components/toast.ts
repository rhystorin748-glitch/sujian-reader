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
