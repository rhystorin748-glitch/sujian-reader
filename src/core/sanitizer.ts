export interface SanitizeOptions {
  /** 解析相对图片/资源路径，返回可直接渲染的 URL（如 Blob URL）；返回 null 表示移除 src */
  resolveResource?: (rawHref: string, tagName: string) => Promise<string | null> | string | null;
  /** 将 EPUB 内部链接重写为带 data-epub-href 的安全链接 */
  resolveInternalHref?: (rawHref: string) => string | null;
}

const FORBIDDEN_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'style',
  'link',
  'meta',
  'base',
  'noscript',
  'template',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'math',
]);

const ALLOWED_TAGS = new Set([
  'p',
  'div',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'em',
  'strong',
  'b',
  'i',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'small',
  'sub',
  'sup',
  'br',
  'hr',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  'a',
  'section',
  'article',
  'aside',
  'header',
  'footer',
  'nav',
  'ruby',
  'rt',
  'rp',
  'abbr',
  'cite',
  'q',
  'svg',
  'g',
  'image',
  'path',
  'rect',
  'circle',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
]);

const ALLOWED_ATTRS = new Set([
  'id',
  'class',
  'title',
  'alt',
  'src',
  'href',
  'xlink:href',
  'colspan',
  'rowspan',
  'scope',
  'dir',
  'lang',
  'viewbox',
  'preserveaspectratio',
  'd',
  'x',
  'y',
  'cx',
  'cy',
  'r',
  'x1',
  'y1',
  'x2',
  'y2',
  'points',
  'transform',
  'style',
  'data-epub-href',
  'target',
  'rel',
]);

const SAFE_STYLE_PROPS = new Set([
  'text-align',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-indent',
  'vertical-align',
  'list-style-type',
]);

function isDangerousUrl(value: string): boolean {
  const cleaned = value.replace(/[\u0000-\u001f\u007f\s]+/g, '').toLowerCase();
  if (
    cleaned.startsWith('javascript:') ||
    cleaned.startsWith('vbscript:') ||
    cleaned.startsWith('file:')
  ) {
    return true;
  }
  if (cleaned.startsWith('data:') && !cleaned.startsWith('data:image/')) {
    return true;
  }
  return false;
}

function isExternalUrl(value: string): boolean {
  return /^(?:https?:|mailto:)/i.test(value.trim());
}

function sanitizeInlineStyle(styleValue: string): string {
  const safeDeclarations: string[] = [];
  for (const part of styleValue.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop)) continue;
    if (/expression|url\s*\(|javascript:/i.test(val)) continue;
    if (val) {
      safeDeclarations.push(`${prop}: ${val}`);
    }
  }
  return safeDeclarations.join('; ');
}

function parseXhtmlOrHtml(rawHtml: string): Document {
  const parser = new DOMParser();
  const htmlDoc = parser.parseFromString(rawHtml, 'text/html');
  return htmlDoc;
}

export async function sanitizeEpubHtml(
  rawHtml: string,
  options: SanitizeOptions = {},
): Promise<string> {
  const doc = parseXhtmlOrHtml(rawHtml);
  const body = doc.body;
  if (!body) return '';

  await cleanElementTree(body, doc, options);
  return body.innerHTML.trim();
}

async function cleanElementTree(
  container: Element,
  doc: Document,
  options: SanitizeOptions,
): Promise<void> {
  const children = Array.from(container.childNodes);

  for (const node of children) {
    if (node.nodeType === Node.COMMENT_NODE) {
      node.remove();
      continue;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      continue;
    }

    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (FORBIDDEN_TAGS.has(tag)) {
      el.remove();
      continue;
    }

    // Recurse first so nested children are cleaned even if this tag is unwrapped
    await cleanElementTree(el, doc, options);

    if (!ALLOWED_TAGS.has(tag)) {
      const parent = el.parentNode;
      if (parent) {
        while (el.firstChild) {
          parent.insertBefore(el.firstChild, el);
        }
        el.remove();
      }
      continue;
    }

    await cleanAttributes(el, tag, options);
  }
}

async function cleanAttributes(
  el: Element,
  tag: string,
  options: SanitizeOptions,
): Promise<void> {
  const attrs = Array.from(el.attributes);

  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    const value = attr.value.trim();

    if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) {
      el.removeAttribute(attr.name);
      continue;
    }

    if (name === 'style') {
      const cleanedStyle = sanitizeInlineStyle(value);
      if (cleanedStyle) {
        el.setAttribute('style', cleanedStyle);
      } else {
        el.removeAttribute('style');
      }
      continue;
    }

    if (tag === 'img' && name === 'src') {
      if (!value || isDangerousUrl(value)) {
        el.removeAttribute('src');
        continue;
      }
      if (options.resolveResource && !value.startsWith('data:image/') && !isExternalUrl(value)) {
        const resolved = await options.resolveResource(value, tag);
        if (resolved) {
          el.setAttribute('src', resolved);
        } else {
          el.removeAttribute('src');
        }
      }
      continue;
    }

    if (tag === 'image' && (name === 'href' || name === 'xlink:href')) {
      if (!value || isDangerousUrl(value)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (options.resolveResource && !value.startsWith('data:image/') && !isExternalUrl(value)) {
        const resolved = await options.resolveResource(value, tag);
        if (resolved) {
          el.setAttribute('href', resolved);
          if (name === 'xlink:href') {
            el.removeAttribute(attr.name);
          }
        } else {
          el.removeAttribute(attr.name);
        }
      }
      continue;
    }

    if (tag === 'a' && name === 'href') {
      if (!value || isDangerousUrl(value)) {
        el.removeAttribute('href');
        continue;
      }
      if (isExternalUrl(value)) {
        el.setAttribute('href', value);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      } else if (options.resolveInternalHref) {
        const internalTarget = options.resolveInternalHref(value);
        if (internalTarget) {
          el.setAttribute('href', '#');
          el.setAttribute('data-epub-href', internalTarget);
        } else {
          el.removeAttribute('href');
        }
      } else {
        el.removeAttribute('href');
      }
      continue;
    }

    if ((name === 'src' || name === 'href' || name === 'xlink:href') && isDangerousUrl(value)) {
      el.removeAttribute(attr.name);
    }
  }
}

/** 从原始 XHTML/HTML 中提取用于统计字数的纯文本 */
export function extractPlainTextLength(rawHtml: string): number {
  const doc = parseXhtmlOrHtml(rawHtml);
  if (!doc.body) return 0;
  for (const el of Array.from(doc.body.querySelectorAll('script, style, noscript'))) {
    el.remove();
  }
  const text = (doc.body.textContent ?? '').replace(/\s+/g, '');
  return text.length;
}
