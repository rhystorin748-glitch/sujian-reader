import {
  exportBackupData,
  formatBackupFileName,
  getBackupSummary,
  parseBackupJson,
  restoreBackupData,
  serializeBackup,
} from '../../storage/backup.js';
import { applySettingsToDocument } from '../../storage/settings-store.js';
import { showToast } from './toast.js';

export interface BackupModalOptions {
  onRestored: () => Promise<void> | void;
}

function triggerJsonDownload(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('读取备份文件失败'));
    reader.readAsText(file, 'utf-8');
  });
}

export function showBackupModal(options: BackupModalOptions): () => void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', '数据备份与恢复');
  backdrop.dataset.testid = 'backup-modal';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog backup-modal-dialog';

  const header = document.createElement('div');
  header.className = 'backup-modal-header';

  const titleEl = document.createElement('h2');
  titleEl.className = 'modal-title';
  titleEl.style.margin = '0';
  titleEl.textContent = '数据备份与恢复';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn-icon';
  closeBtn.setAttribute('aria-label', '关闭弹窗');
  closeBtn.dataset.testid = 'backup-modal-close';
  closeBtn.textContent = '✕';

  header.append(titleEl, closeBtn);

  const desc = document.createElement('p');
  desc.className = 'backup-modal-desc';
  desc.textContent =
    '备份文件为轻量 JSON，包含阅读进度、书签和排版偏好（不含电子书原文件）。换浏览器或清理缓存后，重新导入原书再恢复即可自动匹配还原。';

  const statsBox = document.createElement('div');
  statsBox.className = 'backup-stats-box';
  statsBox.dataset.testid = 'backup-summary';
  statsBox.textContent = '正在统计本地阅读数据…';

  const resultBox = document.createElement('div');
  resultBox.className = 'backup-result-box';
  resultBox.dataset.testid = 'backup-restore-result';
  resultBox.hidden = true;

  const restoreFileInput = document.createElement('input');
  restoreFileInput.type = 'file';
  restoreFileInput.accept = '.json,application/json';
  restoreFileInput.className = 'sr-only';
  restoreFileInput.dataset.testid = 'backup-restore-input';

  const actions = document.createElement('div');
  actions.className = 'backup-modal-actions';

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'btn btn-primary';
  exportBtn.textContent = '导出备份（JSON）';
  exportBtn.dataset.testid = 'backup-export-btn';

  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'btn btn-secondary';
  restoreBtn.textContent = '选择备份恢复';
  restoreBtn.dataset.testid = 'backup-restore-btn';

  actions.append(exportBtn, restoreBtn);
  dialog.append(header, desc, statsBox, resultBox, restoreFileInput, actions);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  let closed = false;

  const refreshSummary = async () => {
    try {
      const summary = await getBackupSummary();
      if (closed) return;
      statsBox.innerHTML = `
        <div class="backup-stat-item">
          <span class="backup-stat-value">${summary.bookCount}</span>
          <span class="backup-stat-label">书架书籍</span>
        </div>
        <div class="backup-stat-item">
          <span class="backup-stat-value">${summary.booksWithProgressCount}</span>
          <span class="backup-stat-label">阅读进度</span>
        </div>
        <div class="backup-stat-item">
          <span class="backup-stat-value">${summary.bookmarkCount}</span>
          <span class="backup-stat-label">书签总数</span>
        </div>
      `;
    } catch {
      if (!closed) {
        statsBox.textContent = '读取本地数据统计失败';
      }
    }
  };

  exportBtn.addEventListener('click', async () => {
    exportBtn.disabled = true;
    const prevLabel = exportBtn.textContent;
    exportBtn.textContent = '导出中…';
    try {
      const backup = await exportBackupData();
      const json = serializeBackup(backup);
      const fileName = formatBackupFileName(backup.exportedAt);
      triggerJsonDownload(fileName, json);
      showToast(`已导出备份文件：${fileName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出备份失败', 'error', 4000);
    } finally {
      if (!closed) {
        exportBtn.disabled = false;
        exportBtn.textContent = prevLabel ?? '导出备份（JSON）';
      }
    }
  });

  restoreBtn.addEventListener('click', () => {
    restoreFileInput.click();
  });

  restoreFileInput.addEventListener('change', async () => {
    const file = restoreFileInput.files?.[0];
    restoreFileInput.value = '';
    if (!file || closed) return;

    restoreBtn.disabled = true;
    exportBtn.disabled = true;
    const prevLabel = restoreBtn.textContent;
    restoreBtn.textContent = '恢复中…';

    try {
      const rawText = await readFileAsText(file);
      const backup = parseBackupJson(rawText);
      const result = await restoreBackupData(backup);
      applySettingsToDocument(result.settings);
      await options.onRestored();
      await refreshSummary();

      if (closed) return;
      const lines: string[] = [
        `已恢复排版与主题设置，匹配 ${result.matchedBooks} 本书：还原 ${result.restoredProgressCount} 项阅读进度、新增 ${result.restoredBookmarksCount} 条书签。`,
      ];
      if (result.skippedDuplicateBookmarksCount > 0) {
        lines.push(`已自动跳过 ${result.skippedDuplicateBookmarksCount} 条重复书签。`);
      }
      if (result.unmatchedBooks.length > 0) {
        const preview = result.unmatchedBooks.slice(0, 3).map((t) => `《${t}》`).join('、');
        const suffix = result.unmatchedBooks.length > 3 ? ` 等 ${result.unmatchedBooks.length} 本` : '';
        lines.push(`以下书籍当前尚未导入书架：${preview}${suffix}（导入原文件后再次恢复即可自动还原）。`);
      }

      resultBox.hidden = false;
      resultBox.classList.remove('is-error');
      resultBox.textContent = lines.join(' ');
      showToast('备份恢复完成');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '恢复备份失败';
      if (!closed) {
        resultBox.hidden = false;
        resultBox.classList.add('is-error');
        resultBox.textContent = msg;
      }
      showToast(msg, 'error', 4200);
    } finally {
      if (!closed) {
        restoreBtn.disabled = false;
        exportBtn.disabled = false;
        restoreBtn.textContent = prevLabel ?? '选择备份恢复';
      }
    }
  });

  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  window.addEventListener('keydown', onKeyDown, true);

  void refreshSummary();
  exportBtn.focus();

  return close;
}
