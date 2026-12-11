export type ReadingCardKind = 'text' | 'image' | 'rich';

export interface ReadingCard {
  index: number;
  kind: ReadingCardKind;
  heading?: string;
  text: string;
  html: string;
  imageSrc?: string;
  imageAlt?: string;
  caption?: string;
  anchorIds: string[];
}

const SHORT_HEADING_MAX_CHARS = 30;
const SHORT_MERGE_MAX_CHARS = 110;
const TARGET_CARD_MAX_CHARS = 120;
const HARD_CARD_MAX_CHARS = 150;
const CONTAINER_TAGS = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'aside']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const RICH_TAGS = new Set(['table', 'pre']);
const TEXT_BLOCK_TAGS = new Set(['p', 'blockquote', 'li', 'dt', 'dd']);
const CLOSING_QUOTES_RE = /^[”’」』"'）】)\]]+/;

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** 提取元素文本并保留 <br> 显式断行（适合诗词、歌词与画册 PNG 分行导出） */
function extractTextPreservingBr(el: Element): string {
  const parts: string[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue ?? '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const childEl = node as Element;
    if (childEl.tagName.toLowerCase() === 'br') {
      parts.push('\n');
      return;
    }
    for (const child of Array.from(childEl.childNodes)) {
      visit(child);
    }
  };
  visit(el);

  return parts
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t\r\f\v]+/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1 && arr[idx - 1] !== ''))
    .join('\n')
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function collectAnchors(el: Element): string[] {
  const anchors = new Set<string>();
  const selfId = el.getAttribute('id')?.trim();
  if (selfId) anchors.add(selfId);
  const selfName = el.tagName.toLowerCase() === 'a' ? el.getAttribute('name')?.trim() : undefined;
  if (selfName) anchors.add(selfName);

  for (const node of Array.from(el.querySelectorAll('[id], a[name]'))) {
    const id = node.getAttribute('id')?.trim();
    if (id) anchors.add(id);
    if (node.tagName.toLowerCase() === 'a') {
      const name = node.getAttribute('name')?.trim();
      if (name) anchors.add(name);
    }
  }
  return Array.from(anchors);
}

function extractSvgImageSrc(svg: Element): string {
  const imgChild = svg.querySelector('image');
  if (imgChild) {
    const href =
      imgChild.getAttribute('href') ||
      imgChild.getAttribute('xlink:href') ||
      imgChild.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (href) return href.trim();
  }
  const cloned = svg.cloneNode(true) as Element;
  if (!cloned.getAttribute('xmlns')) {
    cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cloned.outerHTML)}`;
}

function joinUnitsWithSmartSpace(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  const needsSpace =
    /[A-Za-z0-9.,!?;:'")\]…]$/.test(left) && /^[A-Za-z0-9"'(\[]/.test(right);
  return needsSpace ? `${left} ${right}` : `${left}${right}`;
}

/** 无损扫描切句：支持中英文句末标点、中文省略号……、连续标点及紧随闭合引号，绝不丢弃任何标点 */
function scanSentencesLossless(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i]!;
    let isTerminal = false;

    if (ch === '。' || ch === '！' || ch === '？') {
      isTerminal = true;
    } else if (ch === '…') {
      while (i + 1 < len && text[i + 1] === '…') i++;
      isTerminal = true;
    } else if (ch === '.' || ch === '!' || ch === '?') {
      // 吞并连续英文标点（如 ... / ?!）
      while (i + 1 < len && (text[i + 1] === '.' || text[i + 1] === '!' || text[i + 1] === '?')) {
        i++;
      }
      const nextChar = text[i + 1];
      if (!nextChar || /\s/.test(nextChar) || CLOSING_QUOTES_RE.test(nextChar)) {
        isTerminal = true;
      }
    }

    if (isTerminal) {
      // 吞并紧随的闭合引号/括号及连续重复标点（例如 。”！”）
      let advance = true;
      while (advance && i + 1 < len) {
        const rest = text.slice(i + 1);
        const quoteMatch = rest.match(CLOSING_QUOTES_RE);
        if (quoteMatch) {
          i += quoteMatch[0].length;
          continue;
        }
        const next = text[i + 1]!;
        if (next === '。' || next === '！' || next === '？' || next === '!' || next === '?' || next === '…') {
          i++;
          continue;
        }
        advance = false;
      }

      const slice = text.slice(start, i + 1).trim();
      if (slice) sentences.push(slice);
      i++;
      while (i < len && /\s/.test(text[i]!)) i++;
      start = i;
      continue;
    }

    i++;
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/** 无损扫描次级子句（按中英文逗号/分号/冒号切分，保留全部重复标点） */
function scanClausesLossless(text: string): string[] {
  const clauses: string[] = [];
  let start = 0;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i]!;
    if (ch === '，' || ch === '；' || ch === '：' || ch === ',' || ch === ';') {
      while (
        i + 1 < len &&
        (text[i + 1] === '，' ||
          text[i + 1] === '；' ||
          text[i + 1] === '：' ||
          text[i + 1] === ',' ||
          text[i + 1] === ';')
      ) {
        i++;
      }
      const quoteMatch = text.slice(i + 1).match(CLOSING_QUOTES_RE);
      if (quoteMatch) {
        i += quoteMatch[0].length;
      }
      const slice = text.slice(start, i + 1).trim();
      if (slice) clauses.push(slice);
      i++;
      while (i < len && /\s/.test(text[i]!)) i++;
      start = i;
      continue;
    }
    i++;
  }

  const tail = text.slice(start).trim();
  if (tail) clauses.push(tail);
  return clauses;
}

function splitLongUnit(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];

  const clauses = scanClausesLossless(text);
  const pieces: string[] = [];

  const pushWithHardCap = (segment: string) => {
    let remaining = segment;
    while (remaining.length > maxLen) {
      let cut = maxLen;
      const spaceIdx = remaining.lastIndexOf(' ', maxLen);
      if (spaceIdx >= Math.floor(maxLen * 0.6)) {
        cut = spaceIdx;
      }
      const head = remaining.slice(0, cut).trim();
      if (head) pieces.push(head);
      remaining = remaining.slice(cut).trim();
    }
    if (remaining) pieces.push(remaining);
  };

  let buffer = '';
  for (const clause of clauses) {
    if (clause.length > maxLen) {
      if (buffer) {
        pieces.push(buffer);
        buffer = '';
      }
      pushWithHardCap(clause);
      continue;
    }

    if (!buffer) {
      buffer = clause;
    } else {
      const candidate = joinUnitsWithSmartSpace(buffer, clause);
      if (candidate.length <= TARGET_CARD_MAX_CHARS) {
        buffer = candidate;
      } else {
        pieces.push(buffer);
        buffer = clause;
      }
    }
  }
  if (buffer) pieces.push(buffer);

  return pieces;
}

function splitParagraphIntoChunks(paragraphText: string): string[] {
  const clean = normalizeText(paragraphText);
  if (!clean) return [];
  if (clean.length <= HARD_CARD_MAX_CHARS) return [clean];

  const rawSentences = scanSentencesLossless(clean);
  const atomicUnits: string[] = [];
  for (const sentence of rawSentences) {
    if (sentence.length > HARD_CARD_MAX_CHARS) {
      atomicUnits.push(...splitLongUnit(sentence, HARD_CARD_MAX_CHARS));
    } else {
      atomicUnits.push(sentence);
    }
  }

  const chunks: string[] = [];
  let current = '';

  for (const unit of atomicUnits) {
    if (!current) {
      current = unit;
      continue;
    }
    const candidate = joinUnitsWithSmartSpace(current, unit);
    if (candidate.length <= TARGET_CARD_MAX_CHARS) {
      current = candidate;
    } else {
      chunks.push(current);
      current = unit;
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

interface InternalCard extends ReadingCard {
  paragraphCount: number;
  mergeable: boolean;
}

function hasBlockChildren(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toLowerCase();
    if (
      CONTAINER_TAGS.has(tag) ||
      HEADING_TAGS.has(tag) ||
      RICH_TAGS.has(tag) ||
      TEXT_BLOCK_TAGS.has(tag) ||
      tag === 'figure' ||
      tag === 'ul' ||
      tag === 'ol' ||
      tag === 'dl' ||
      tag === 'img' ||
      tag === 'svg'
    ) {
      return true;
    }
  }
  return false;
}

export function splitChapterHtmlToCards(html: string): ReadingCard[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${html ?? ''}</body>`, 'text/html');
  const body = doc.body;

  const cards: InternalCard[] = [];
  let pendingHeading: string | undefined;
  let pendingAnchors: string[] = [];

  const attachPending = (card: InternalCard) => {
    if (pendingHeading && !card.heading) {
      card.heading = pendingHeading;
      pendingHeading = undefined;
    }
    if (pendingAnchors.length > 0) {
      const merged = new Set([...pendingAnchors, ...card.anchorIds]);
      card.anchorIds = Array.from(merged);
      pendingAnchors = [];
    }
  };

  const pushCard = (card: Omit<InternalCard, 'index'>) => {
    const next: InternalCard = { ...card, index: cards.length };
    attachPending(next);
    cards.push(next);
  };

  const pushImageCard = (
    imageSrc: string,
    imageAlt: string,
    caption: string,
    anchors: string[],
    rawHtml?: string,
  ) => {
    if (!imageSrc) return;
    const safeAlt = escapeHtml(imageAlt || caption || '插图');
    const safeCaption = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
    pushCard({
      kind: 'image',
      text: caption || imageAlt || '插图',
      html:
        rawHtml ||
        `<figure><img src="${escapeHtml(imageSrc)}" alt="${safeAlt}" />${safeCaption}</figure>`,
      imageSrc,
      imageAlt: imageAlt || undefined,
      caption: caption || undefined,
      anchorIds: anchors,
      paragraphCount: 1,
      mergeable: false,
    });
  };

  const pushTextBlock = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    const anchors = collectAnchors(el);

    // 检查含一张或多张图片且几乎无正文的段落（如 <p><img .../><img .../></p>）
    const mediaEls = Array.from(el.querySelectorAll('img, svg')).filter(
      (node) => !node.parentElement?.closest('svg'),
    );
    const preservedText = extractTextPreservingBr(el);
    const flatText = normalizeText(preservedText);

    if (mediaEls.length > 0 && flatText.length <= 24) {
      let emitted = 0;
      for (const mediaEl of mediaEls) {
        const isSvg = mediaEl.tagName.toLowerCase() === 'svg';
        const src = isSvg
          ? extractSvgImageSrc(mediaEl)
          : (mediaEl.getAttribute('src') ?? '').trim();
        const alt = (mediaEl.getAttribute('alt') ?? '').trim();
        if (src) {
          pushImageCard(
            src,
            alt,
            emitted === mediaEls.length - 1 ? flatText : '',
            emitted === 0 ? anchors : [],
          );
          emitted++;
        }
      }
      if (emitted > 0) return;
    }

    if (!flatText) {
      if (anchors.length > 0) {
        pendingAnchors.push(...anchors);
      }
      return;
    }

    const isBlockquote = tag === 'blockquote';
    const hasExplicitLineBreaks = preservedText.includes('\n');

    if (preservedText.length <= HARD_CARD_MAX_CHARS) {
      const innerHtml = el.innerHTML.trim();
      const wrappedHtml = isBlockquote
        ? `<blockquote>${innerHtml}</blockquote>`
        : `<p>${innerHtml}</p>`;

      // 尝试将两个相邻的短普通段落合为一张呼吸感卡片
      const prev = cards[cards.length - 1];
      if (
        !pendingHeading &&
        !isBlockquote &&
        !hasExplicitLineBreaks &&
        prev &&
        prev.kind === 'text' &&
        prev.mergeable &&
        prev.paragraphCount < 2 &&
        prev.text.length + preservedText.length <= SHORT_MERGE_MAX_CHARS
      ) {
        prev.text = `${prev.text}\n${preservedText}`;
        prev.html = `${prev.html}${wrappedHtml}`;
        prev.paragraphCount += 1;
        prev.anchorIds = Array.from(new Set([...prev.anchorIds, ...anchors, ...pendingAnchors]));
        pendingAnchors = [];
        return;
      }

      pushCard({
        kind: 'text',
        text: preservedText,
        html: wrappedHtml,
        anchorIds: anchors,
        paragraphCount: 1,
        mergeable: !isBlockquote && !hasExplicitLineBreaks,
      });
      return;
    }

    // 超长段落拆分为多张轻笺卡片
    const chunks = splitParagraphIntoChunks(flatText);
    chunks.forEach((chunk, idx) => {
      const safeHtml = isBlockquote
        ? `<blockquote><p>${escapeHtml(chunk)}</p></blockquote>`
        : `<p>${escapeHtml(chunk)}</p>`;
      pushCard({
        kind: 'text',
        text: chunk,
        html: safeHtml,
        anchorIds: idx === 0 ? anchors : [],
        paragraphCount: 1,
        mergeable: false,
      });
    });
  };

  const walkNode = (node: ChildNode) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = normalizeText(node.textContent ?? '');
      if (!text) return;
      const chunks = splitParagraphIntoChunks(text);
      for (const chunk of chunks) {
        pushCard({
          kind: 'text',
          text: chunk,
          html: `<p>${escapeHtml(chunk)}</p>`,
          anchorIds: [],
          paragraphCount: 1,
          mergeable: false,
        });
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'hr' || tag === 'br') return;

    if (HEADING_TAGS.has(tag)) {
      const headingText = normalizeText(el.textContent ?? '');
      const anchors = collectAnchors(el);
      if (!headingText) {
        pendingAnchors.push(...anchors);
        return;
      }
      if (headingText.length <= SHORT_HEADING_MAX_CHARS) {
        if (pendingHeading) {
          const prevHeading = pendingHeading;
          const prevAnchors = pendingAnchors;
          pendingHeading = undefined;
          pendingAnchors = [];
          pushCard({
            kind: 'text',
            text: prevHeading,
            html: `<h2>${escapeHtml(prevHeading)}</h2>`,
            anchorIds: prevAnchors,
            paragraphCount: 1,
            mergeable: false,
          });
        }
        pendingHeading = headingText;
        pendingAnchors.push(...anchors);
      } else {
        pushCard({
          kind: 'text',
          text: headingText,
          html: `<h2>${escapeHtml(headingText)}</h2>`,
          anchorIds: anchors,
          paragraphCount: 1,
          mergeable: false,
        });
      }
      return;
    }

    if (RICH_TAGS.has(tag)) {
      const anchors = collectAnchors(el);
      const text = normalizeText(el.textContent ?? '') || (tag === 'table' ? '表格内容' : '代码块');
      pushCard({
        kind: 'rich',
        text,
        html: el.outerHTML,
        anchorIds: anchors,
        paragraphCount: 1,
        mergeable: false,
      });
      return;
    }

    if (tag === 'figure') {
      const anchors = collectAnchors(el);
      const img = el.querySelector('img');
      const svg = el.querySelector('svg');
      const caption = normalizeText(el.querySelector('figcaption')?.textContent ?? '');
      if (img) {
        const src = (img.getAttribute('src') ?? '').trim();
        const alt = (img.getAttribute('alt') ?? '').trim();
        if (src) {
          pushImageCard(src, alt, caption, anchors);
          return;
        }
      } else if (svg) {
        const src = extractSvgImageSrc(svg);
        pushImageCard(src, caption || '插图', caption, anchors);
        return;
      }
      // 非图片 figure（如 <figure><table>...</table></figure> 或 <figure><pre>...</pre></figure>）递归遍历子节点，避免绕过 rich 保护
      if (anchors.length > 0) pendingAnchors.push(...anchors);
      for (const child of Array.from(el.childNodes)) {
        walkNode(child);
      }
      return;
    }

    if (tag === 'img') {
      const src = (el.getAttribute('src') ?? '').trim();
      const alt = (el.getAttribute('alt') ?? '').trim();
      pushImageCard(src, alt, '', collectAnchors(el));
      return;
    }

    if (tag === 'svg') {
      const src = extractSvgImageSrc(el);
      const titleText = normalizeText(el.querySelector('title')?.textContent ?? '');
      pushImageCard(src, titleText || '插图', titleText, collectAnchors(el));
      return;
    }

    if (tag === 'ul' || tag === 'ol' || tag === 'dl') {
      const selfId = el.getAttribute('id')?.trim();
      if (selfId) pendingAnchors.push(selfId);
      for (const child of Array.from(el.childNodes)) {
        walkNode(child);
      }
      return;
    }

    if (TEXT_BLOCK_TAGS.has(tag)) {
      pushTextBlock(el);
      return;
    }

    if (CONTAINER_TAGS.has(tag)) {
      const selfId = el.getAttribute('id')?.trim();
      if (selfId) pendingAnchors.push(selfId);
      if (hasBlockChildren(el)) {
        for (const child of Array.from(el.childNodes)) {
          walkNode(child);
        }
      } else {
        pushTextBlock(el);
      }
      return;
    }

    pushTextBlock(el);
  };

  for (const child of Array.from(body.childNodes)) {
    walkNode(child);
  }

  if (pendingHeading) {
    const headingText = pendingHeading;
    const anchors = pendingAnchors;
    pendingHeading = undefined;
    pendingAnchors = [];
    cards.push({
      index: cards.length,
      kind: 'text',
      text: headingText,
      html: `<h2>${escapeHtml(headingText)}</h2>`,
      anchorIds: anchors,
      paragraphCount: 1,
      mergeable: false,
    });
  } else if (pendingAnchors.length > 0 && cards.length > 0) {
    const last = cards[cards.length - 1]!;
    last.anchorIds = Array.from(new Set([...last.anchorIds, ...pendingAnchors]));
    pendingAnchors = [];
  }

  if (cards.length === 0) {
    return [
      {
        index: 0,
        kind: 'text',
        text: '（本章暂无正文内容）',
        html: '<p>（本章暂无正文内容）</p>',
        anchorIds: pendingAnchors,
      },
    ];
  }

  return cards.map(({ paragraphCount: _p, mergeable: _m, ...card }, idx) => ({
    ...card,
    index: idx,
  }));
}
