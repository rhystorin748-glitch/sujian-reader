import type { DuplicateBookNotice, DuplicateStrategy } from '../../core/importer.js';

export interface DuplicateModalDecision {
  strategy: DuplicateStrategy;
  applyToAll: boolean;
}

function formatExistingProgress(percent: number): string {
  if (percent <= 0) return '未开始阅读';
  if (percent >= 99.9) return '已读完';
  return `已读 ${percent.toFixed(1)}%`;
}

export function showDuplicateModal(
  notice: DuplicateBookNotice,
): Promise<DuplicateModalDecision> {
  return new Promise<DuplicateModalDecision>((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', '发现重复书籍');
    backdrop.dataset.testid = 'duplicate-modal';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog duplicate-modal-dialog';

    const titleEl = document.createElement('h2');
    titleEl.className = 'modal-title';
    titleEl.textContent = '发现重复书籍';

    const msgEl = document.createElement('p');
    msgEl.className = 'modal-message';
    msgEl.textContent = `书架中已存在《${notice.existingBook.title}》（${formatExistingProgress(notice.existingBook.progressPercent)}）。请选择本次导入文件「${notice.fileName}」的处理方式：`;

    let applyAllCheckbox: HTMLInputElement | null = null;
    if (notice.remainingFiles > 0) {
      const checkLabel = document.createElement('label');
      checkLabel.className = 'duplicate-apply-all';

      applyAllCheckbox = document.createElement('input');
      applyAllCheckbox.type = 'checkbox';
      applyAllCheckbox.dataset.testid = 'duplicate-apply-all';

      const checkText = document.createElement('span');
      checkText.textContent = '对本次其余重复书籍应用相同处理';

      checkLabel.append(applyAllCheckbox, checkText);
      dialog.append(titleEl, msgEl, checkLabel);
    } else {
      dialog.append(titleEl, msgEl);
    }

    const actionsEl = document.createElement('div');
    actionsEl.className = 'modal-actions duplicate-modal-actions';

    const keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.className = 'btn btn-secondary';
    keepBtn.textContent = '保留两份';
    keepBtn.dataset.testid = 'duplicate-keep';

    const replaceBtn = document.createElement('button');
    replaceBtn.type = 'button';
    replaceBtn.className = 'btn btn-secondary';
    replaceBtn.textContent = '替换原文件';
    replaceBtn.title = '更新原文件并保留已有阅读进度和书签';
    replaceBtn.dataset.testid = 'duplicate-replace';

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'btn btn-primary';
    skipBtn.textContent = '跳过';
    skipBtn.dataset.testid = 'duplicate-skip';

    actionsEl.append(keepBtn, replaceBtn, skipBtn);
    dialog.appendChild(actionsEl);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    let settled = false;
    const finish = (strategy: DuplicateStrategy) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      resolve({
        strategy,
        applyToAll: Boolean(applyAllCheckbox?.checked),
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish('skip');
      }
    };

    keepBtn.addEventListener('click', () => finish('keep'));
    replaceBtn.addEventListener('click', () => finish('replace'));
    skipBtn.addEventListener('click', () => finish('skip'));
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) finish('skip');
    });
    window.addEventListener('keydown', onKeyDown, true);

    skipBtn.focus();
  });
}
