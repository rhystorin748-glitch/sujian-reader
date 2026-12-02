import './styles/tokens.css';
import './styles/base.css';
import './styles/bookshelf.css';
import './styles/reader.css';

export function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = '<main class="bookshelf-page"><h1>素笺 · 本地电子书阅读器</h1></main>';
}

if (typeof document !== 'undefined') {
  bootstrap();
}
