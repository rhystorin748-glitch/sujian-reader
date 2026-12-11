import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_READER_SETTINGS } from '../../src/storage/settings-store.js';
import { ReaderPanels } from '../../src/ui/reader/panels.js';

describe('ReaderPanels', () => {
  it('switches mutually exclusively between TOC, bookmarks, and settings panels', () => {
    const host = document.createElement('div');
    const onSelectToc = vi.fn();
    const onSelectBookmark = vi.fn();
    const onDeleteBookmark = vi.fn();
    const onToggleCurrentBookmark = vi.fn();
    const onUpdateSettings = vi.fn();
    const onClose = vi.fn();

    const panels = new ReaderPanels(host, {
      onClose,
      onSelectToc,
      onSelectBookmark,
      onDeleteBookmark,
      onToggleCurrentBookmark,
      onUpdateSettings,
    });

    panels.openToc(
      [
        { title: '第一章', chapterIndex: 0, level: 0 },
        { title: '第二章', chapterIndex: 1, level: 0 },
      ],
      1,
    );
    expect(panels.getActivePanel()).toBe('toc');
    const tocItems = host.querySelectorAll('[data-testid="toc-item"]');
    expect(tocItems).toHaveLength(2);
    expect(tocItems[1]!.classList.contains('is-active')).toBe(true);
    (tocItems[0] as HTMLButtonElement).click();
    expect(onSelectToc).toHaveBeenCalledWith({ title: '第一章', chapterIndex: 0, level: 0 });

    panels.openBookmarks(
      [
        {
          id: 'b1',
          bookId: 'book-1',
          chapterIndex: 0,
          chapterTitle: '第一章',
          chapterRatio: 0.25,
          excerpt: '清晨的阳光洒进窗台。',
          createdAt: Date.now(),
        },
      ],
      false,
    );
    expect(panels.getActivePanel()).toBe('bookmarks');
    (host.querySelector('[data-testid="bookmark-delete-btn"]') as HTMLButtonElement).click();
    expect(onDeleteBookmark).toHaveBeenCalledWith('b1');

    panels.openSettings({ ...DEFAULT_READER_SETTINGS });
    expect(panels.getActivePanel()).toBe('settings');
    const cardsModeBtn = host.querySelector('[data-testid="mode-cards"]') as HTMLButtonElement | null;
    expect(cardsModeBtn).not.toBeNull();
    expect(cardsModeBtn!.classList.contains('is-active')).toBe(true);
    expect(host.querySelector('[data-testid="mode-scroll"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mode-paginated"]')).not.toBeNull();
    (host.querySelector('[data-testid="mode-scroll"]') as HTMLButtonElement).click();
    expect(onUpdateSettings).toHaveBeenCalledWith({ mode: 'scroll' });
    cardsModeBtn!.click();
    expect(onUpdateSettings).toHaveBeenCalledWith({ mode: 'cards' });
    (host.querySelector('[data-testid="theme-dark"]') as HTMLButtonElement).click();
    expect(onUpdateSettings).toHaveBeenCalledWith({ theme: 'dark' });

    panels.openSettings({ ...DEFAULT_READER_SETTINGS }, { isComic: true });
    expect(panels.getActivePanel()).toBe('settings');
    expect(host.querySelector('[data-testid="font-size-range"]')).toBeNull();
    (host.querySelector('[data-testid="comic-mode-single"]') as HTMLButtonElement).click();
    expect(onUpdateSettings).toHaveBeenCalledWith({ comicMode: 'single' });
    (host.querySelector('[data-testid="comic-dir-rtl"]') as HTMLButtonElement).click();
    expect(onUpdateSettings).toHaveBeenCalledWith({ comicDirection: 'rtl' });
    (host.querySelector('[data-testid="comic-fit-contain"]') as HTMLButtonElement).click();
    expect(onUpdateSettings).toHaveBeenCalledWith({ comicFit: 'contain' });

    panels.close();
    expect(panels.getActivePanel()).toBeNull();
  });
});
