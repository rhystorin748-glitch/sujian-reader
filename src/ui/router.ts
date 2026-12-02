export type AppRoute =
  | { view: 'bookshelf' }
  | { view: 'reader'; bookId: string };

export function parseHashRoute(hash: string): AppRoute {
  const clean = hash.replace(/^#/, '').trim();
  const match = /^\/read\/([^/?#]+)$/.exec(clean);
  if (match && match[1]) {
    try {
      return { view: 'reader', bookId: decodeURIComponent(match[1]) };
    } catch {
      return { view: 'reader', bookId: match[1] };
    }
  }
  return { view: 'bookshelf' };
}

export function getCurrentRoute(): AppRoute {
  return parseHashRoute(window.location.hash);
}

export function navigateToBookshelf(): void {
  if (window.location.hash !== '#/' && window.location.hash !== '') {
    window.location.hash = '#/';
  } else if (window.location.hash === '') {
    window.location.hash = '#/';
  }
}

export function navigateToReader(bookId: string): void {
  window.location.hash = `#/read/${encodeURIComponent(bookId)}`;
}

export function subscribeRoute(listener: (route: AppRoute) => void): () => void {
  const onHashChange = () => listener(getCurrentRoute());
  window.addEventListener('hashchange', onHashChange);
  return () => window.removeEventListener('hashchange', onHashChange);
}
