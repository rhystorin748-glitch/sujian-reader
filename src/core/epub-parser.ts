import type { Chapter, ParsedBook, TocItem } from '../types/index.js';
import { extractPlainTextLength, sanitizeEpubHtml } from './sanitizer.js';
import { ZipArchive } from './zip.js';

export class EpubParseError extends Error {
  readonly code: 'INVALID_EPUB' | 'DRM_PROTECTED' | 'EMPTY_BOOK';

  constructor(code: 'INVALID_EPUB' | 'DRM_PROTECTED' | 'EMPTY_BOOK', message: string) {
    super(message);
    this.name = 'EpubParseError';
    this.code = code;
  }
}

interface ManifestItem {
  id: string;
  href: string;
  path: string;
  mediaType: string;
  properties: Set<string>;
}

const FONT_OBFUSCATION_ALGORITHMS = new Set([
  'http://www.idpf.org/2008/embedding',
  'http://ns.adobe.com/pdf/enc#RC',
]);

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizePath(path: string): string {
  const normalized = safeDecodeUri(path).replace(/\\/g, '/');
  const parts = normalized.split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

export function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

export function resolveRelativePath(baseFilePath: string, relativeHref: string): string {
  const cleanHref = relativeHref.split('#')[0] ?? '';
  if (!cleanHref) return normalizePath(baseFilePath);
  if (cleanHref.startsWith('/')) {
    return normalizePath(cleanHref.slice(1));
  }
  const baseDir = dirname(baseFilePath);
  const combined = baseDir ? `${baseDir}/${cleanHref}` : cleanHref;
  return normalizePath(combined);
}

function splitHrefAndAnchor(rawHref: string): { pathPart: string; anchor?: string } {
  const hashIdx = rawHref.indexOf('#');
  if (hashIdx < 0) {
    return { pathPart: rawHref.trim() };
  }
  const pathPart = rawHref.slice(0, hashIdx).trim();
  const anchor = safeDecodeUri(rawHref.slice(hashIdx + 1).trim());
  return anchor ? { pathPart, anchor } : { pathPart };
}

function parseXml(xmlText: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return parser.parseFromString(xmlText, 'text/html');
  }
  return doc;
}

function findElementsByLocalName(root: ParentNode, localName: string): Element[] {
  const target = localName.toLowerCase();
  const result: Element[] = [];
  const all = root.querySelectorAll('*');
  for (const el of Array.from(all)) {
    const elLocal = (el.localName || el.tagName.split(':').pop() || '').toLowerCase();
    if (elLocal === target) {
      result.push(el);
    }
  }
  return result;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function guessImageMime(path: string, fallback = 'image/jpeg'): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return fallback;
}

function normalizeImageMime(mediaType: string | undefined, path: string): string {
  const cleaned = (mediaType ?? '').trim().toLowerCase();
  if (cleaned === 'image/jpg') return 'image/jpeg';
  if (cleaned.startsWith('image/')) return cleaned;
  return guessImageMime(path);
}

function findFirstAnchorInNavLi(li: Element): Element | undefined {
  for (const child of Array.from(li.children)) {
    const local = (child.localName || child.tagName).toLowerCase();
    if (local === 'ol' || local === 'ul') continue;
    if (local === 'a') return child;
    const nested = findFirstAnchorInNavLi(child);
    if (nested) return nested;
  }
  return undefined;
}

function extractCoverHrefFromHtml(rawHtml: string): string | null {
  const doc = parseXml(rawHtml);
  const imgs = findElementsByLocalName(doc, 'img');
  for (const img of imgs) {
    const src = img.getAttribute('src')?.trim();
    if (src) return src;
  }
  const svgImages = findElementsByLocalName(doc, 'image');
  for (const img of svgImages) {
    const href =
      img.getAttribute('href')?.trim() ||
      img.getAttribute('xlink:href')?.trim() ||
      img.getAttributeNS('http://www.w3.org/1999/xlink', 'href')?.trim();
    if (href) return href;
  }
  return null;
}

function checkDrmEncryption(encryptionXml: string): boolean {
  const doc = parseXml(encryptionXml);
  const encryptedDataEls = findElementsByLocalName(doc, 'EncryptedData');
  if (encryptedDataEls.length === 0) return false;

  for (const el of encryptedDataEls) {
    const methodEl = findElementsByLocalName(el, 'EncryptionMethod')[0];
    const algorithm = methodEl?.getAttribute('Algorithm')?.trim() ?? '';
    if (!FONT_OBFUSCATION_ALGORITHMS.has(algorithm)) {
      return true;
    }
  }
  return false;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim() || '未命名书籍';
}

function extractHeadingFromHtml(rawHtml: string): string | null {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const heading = doc.querySelector('h1, h2, h3, title');
  const text = heading?.textContent?.replace(/\s+/g, ' ').trim();
  return text && text.length > 0 ? text : null;
}

function parseNavToc(
  navXml: string,
  navPath: string,
  chapterPathToIndex: Map<string, number>,
): TocItem[] {
  const doc = parseXml(navXml);
  const navEls = findElementsByLocalName(doc, 'nav');

  let tocNav: Element | undefined;
  for (const nav of navEls) {
    const epubType =
      nav.getAttribute('epub:type') ||
      nav.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ||
      nav.getAttribute('type') ||
      '';
    if (/\btoc\b/i.test(epubType)) {
      tocNav = nav;
      break;
    }
  }
  if (!tocNav) {
    tocNav = navEls[0];
  }
  if (!tocNav) return [];

  const rootOl = Array.from(tocNav.children).find(
    (c) => (c.localName || c.tagName).toLowerCase() === 'ol',
  );
  if (!rootOl) return [];

  const items: TocItem[] = [];

  const walkOl = (ol: Element, level: number) => {
    for (const child of Array.from(ol.children)) {
      if ((child.localName || child.tagName).toLowerCase() !== 'li') continue;

      const anchorEl = findFirstAnchorInNavLi(child);
      if (anchorEl) {
        const title = anchorEl.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        const rawHref = anchorEl.getAttribute('href')?.trim() ?? '';
        if (title && rawHref) {
          const { pathPart, anchor } = splitHrefAndAnchor(rawHref);
          const resolved = resolveRelativePath(navPath, pathPart);
          const chapterIndex =
            chapterPathToIndex.get(resolved) ?? chapterPathToIndex.get(resolved.toLowerCase());
          if (chapterIndex !== undefined) {
            items.push(anchor ? { title, chapterIndex, anchor, level } : { title, chapterIndex, level });
          }
        }
      }

      const nestedOl = Array.from(child.children).find(
        (c) => (c.localName || c.tagName).toLowerCase() === 'ol',
      );
      if (nestedOl) {
        walkOl(nestedOl, level + 1);
      }
    }
  };

  walkOl(rootOl, 0);
  return items;
}

function parseNcxToc(
  ncxXml: string,
  ncxPath: string,
  chapterPathToIndex: Map<string, number>,
): TocItem[] {
  const doc = parseXml(ncxXml);
  const navMap = findElementsByLocalName(doc, 'navMap')[0];
  if (!navMap) return [];

  const items: TocItem[] = [];

  const walkNavPoints = (parent: Element, level: number) => {
    for (const child of Array.from(parent.children)) {
      if ((child.localName || child.tagName).toLowerCase() !== 'navpoint') continue;

      const navLabelEl = Array.from(child.children).find(
        (c) => (c.localName || c.tagName).toLowerCase() === 'navlabel',
      );
      const labelEl = navLabelEl ? findElementsByLocalName(navLabelEl, 'text')[0] : undefined;
      const contentEl = Array.from(child.children).find(
        (c) => (c.localName || c.tagName).toLowerCase() === 'content',
      );

      const title = labelEl?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const rawSrc = contentEl?.getAttribute('src')?.trim() ?? '';

      if (title && rawSrc) {
        const { pathPart, anchor } = splitHrefAndAnchor(rawSrc);
        const resolved = resolveRelativePath(ncxPath, pathPart);
        const chapterIndex =
          chapterPathToIndex.get(resolved) ?? chapterPathToIndex.get(resolved.toLowerCase());
        if (chapterIndex !== undefined) {
          items.push(anchor ? { title, chapterIndex, anchor, level } : { title, chapterIndex, level });
        }
      }

      walkNavPoints(child, level + 1);
    }
  };

  walkNavPoints(navMap, 0);
  return items;
}

export async function parseEpub(
  buffer: ArrayBuffer,
  fileName = 'book.epub',
): Promise<ParsedBook> {
  const zip = ZipArchive.parse(buffer);

  // 1. DRM 检测
  if (zip.hasEntry('META-INF/encryption.xml')) {
    const encXml = await zip.readText('META-INF/encryption.xml');
    if (checkDrmEncryption(encXml)) {
      throw new EpubParseError('DRM_PROTECTED', '暂不支持受 DRM 加密保护的电子书');
    }
  }

  // 2. 读取 container.xml 获取 OPF 路径
  if (!zip.hasEntry('META-INF/container.xml')) {
    throw new EpubParseError('INVALID_EPUB', '缺少 META-INF/container.xml，不是有效的 EPUB 文件');
  }
  const containerXml = await zip.readText('META-INF/container.xml');
  const containerDoc = parseXml(containerXml);
  const rootfiles = findElementsByLocalName(containerDoc, 'rootfile');
  const opfRootfile =
    rootfiles.find((el) => el.getAttribute('media-type') === 'application/oebps-package+xml') ??
    rootfiles[0];

  const rawOpfPath = opfRootfile?.getAttribute('full-path')?.trim();
  if (!rawOpfPath) {
    throw new EpubParseError('INVALID_EPUB', '无法在 container.xml 中找到 OPF 包路径');
  }
  const opfPath = normalizePath(rawOpfPath);
  if (!zip.hasEntry(opfPath)) {
    throw new EpubParseError('INVALID_EPUB', `找不到 OPF 清单文件：${opfPath}`);
  }

  // 3. 解析 OPF
  const opfXml = await zip.readText(opfPath);
  const opfDoc = parseXml(opfXml);

  const metadataEl = findElementsByLocalName(opfDoc, 'metadata')[0];
  const titleEl = metadataEl ? findElementsByLocalName(metadataEl, 'title')[0] : undefined;
  const creatorEls = metadataEl ? findElementsByLocalName(metadataEl, 'creator') : [];

  const title = titleEl?.textContent?.replace(/\s+/g, ' ').trim() || stripExtension(fileName);
  const authors = creatorEls
    .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter(Boolean);
  const author = authors.length > 0 ? authors.join('、') : '未知作者';

  // Manifest
  const manifestById = new Map<string, ManifestItem>();
  const manifestByPath = new Map<string, ManifestItem>();
  const manifestEl = findElementsByLocalName(opfDoc, 'manifest')[0];
  const itemEls = manifestEl ? findElementsByLocalName(manifestEl, 'item') : [];

  for (const itemEl of itemEls) {
    const id = itemEl.getAttribute('id')?.trim() ?? '';
    const href = itemEl.getAttribute('href')?.trim() ?? '';
    const mediaType = itemEl.getAttribute('media-type')?.trim() ?? '';
    const propertiesRaw = itemEl.getAttribute('properties')?.trim() ?? '';
    if (!id || !href) continue;

    const resolvedPath = resolveRelativePath(opfPath, href);
    const item: ManifestItem = {
      id,
      href,
      path: resolvedPath,
      mediaType,
      properties: new Set(propertiesRaw.split(/\s+/).filter(Boolean)),
    };
    manifestById.set(id, item);
    manifestByPath.set(resolvedPath, item);
    manifestByPath.set(resolvedPath.toLowerCase(), item);
  }

  // Spine
  const spineEl = findElementsByLocalName(opfDoc, 'spine')[0];
  const itemrefEls = spineEl ? findElementsByLocalName(spineEl, 'itemref') : [];
  const spineItems: ManifestItem[] = [];

  for (const refEl of itemrefEls) {
    const idref = refEl.getAttribute('idref')?.trim() ?? '';
    const item = manifestById.get(idref);
    if (!item || !zip.hasEntry(item.path)) continue;
    spineItems.push(item);
  }

  if (spineItems.length === 0) {
    throw new EpubParseError('EMPTY_BOOK', 'EPUB 中未找到可阅读的正文章节');
  }

  // 4. 提取封面
  let coverItem: ManifestItem | undefined;
  // 4a. EPUB 3 cover-image
  for (const item of manifestById.values()) {
    if (item.properties.has('cover-image') && item.mediaType.startsWith('image/')) {
      coverItem = item;
      break;
    }
  }
  // 4b. EPUB 2 meta[name="cover"]
  if (!coverItem && metadataEl) {
    const metaEls = findElementsByLocalName(metadataEl, 'meta');
    const coverMeta = metaEls.find(
      (el) => (el.getAttribute('name') || '').toLowerCase() === 'cover',
    );
    const coverContent = coverMeta?.getAttribute('content')?.trim();
    if (coverContent) {
      const byId = manifestById.get(coverContent);
      if (byId && byId.mediaType.startsWith('image/')) {
        coverItem = byId;
      } else {
        const resolved = resolveRelativePath(opfPath, coverContent);
        const byPath = manifestByPath.get(resolved) ?? manifestByPath.get(resolved.toLowerCase());
        if (byPath && byPath.mediaType.startsWith('image/')) {
          coverItem = byPath;
        }
      }
    }
  }
  // 4c. EPUB 2 guide[type="cover"] 指向封面 XHTML 页时的封面图提取
  if (!coverItem) {
    const guideEl = findElementsByLocalName(opfDoc, 'guide')[0];
    const refEls = guideEl ? findElementsByLocalName(guideEl, 'reference') : [];
    const coverRef = refEls.find((el) => (el.getAttribute('type') || '').toLowerCase() === 'cover');
    const coverRefHref = coverRef?.getAttribute('href')?.trim();
    if (coverRefHref) {
      const { pathPart } = splitHrefAndAnchor(coverRefHref);
      const coverPagePath = resolveRelativePath(opfPath, pathPart);
      if (zip.hasEntry(coverPagePath)) {
        try {
          const coverPageHtml = await zip.readText(coverPagePath);
          const imgHref = extractCoverHrefFromHtml(coverPageHtml);
          if (imgHref) {
            const imgPath = resolveRelativePath(coverPagePath, imgHref);
            const byManifest =
              manifestByPath.get(imgPath) ?? manifestByPath.get(imgPath.toLowerCase());
            if (byManifest && byManifest.mediaType.startsWith('image/')) {
              coverItem = byManifest;
            } else if (zip.hasEntry(imgPath)) {
              coverItem = {
                id: '__guide_cover__',
                href: imgHref,
                path: imgPath,
                mediaType: guessImageMime(imgPath),
                properties: new Set(),
              };
            }
          }
        } catch {
          // 忽略封面页解析异常，继续走后续兜底
        }
      }
    }
  }
  // 4d. 常见 cover 命名兜底
  if (!coverItem) {
    for (const item of manifestById.values()) {
      if (
        item.mediaType.startsWith('image/') &&
        (/cover/i.test(item.id) || /(?:^|\/)cover[^/]*$/i.test(item.path))
      ) {
        coverItem = item;
        break;
      }
    }
  }

  let coverDataUrl: string | undefined;
  if (coverItem && zip.hasEntry(coverItem.path)) {
    try {
      const coverBytes = await zip.readBytes(coverItem.path);
      const mime = normalizeImageMime(coverItem.mediaType, coverItem.path);
      coverDataUrl = `data:${mime};base64,${bytesToBase64(coverBytes)}`;
    } catch {
      coverDataUrl = undefined;
    }
  }

  // 5. 构建章节索引映射（供目录与内部链接解析）
  const chapterPathToIndex = new Map<string, number>();
  spineItems.forEach((item, index) => {
    chapterPathToIndex.set(item.path, index);
    chapterPathToIndex.set(item.path.toLowerCase(), index);
  });

  // 6. 解析目录（优先 EPUB 3 Nav -> 回退 EPUB 2 NCX）
  let toc: TocItem[] = [];
  const navItem = Array.from(manifestById.values()).find((item) => item.properties.has('nav'));
  if (navItem && zip.hasEntry(navItem.path)) {
    try {
      const navXml = await zip.readText(navItem.path);
      toc = parseNavToc(navXml, navItem.path, chapterPathToIndex);
    } catch {
      toc = [];
    }
  }

  if (toc.length === 0) {
    const spineTocId = spineEl?.getAttribute('toc')?.trim();
    const ncxItem =
      (spineTocId ? manifestById.get(spineTocId) : undefined) ??
      Array.from(manifestById.values()).find(
        (item) =>
          item.mediaType === 'application/x-dtbncx+xml' || item.path.toLowerCase().endsWith('.ncx'),
      );
    if (ncxItem && zip.hasEntry(ncxItem.path)) {
      try {
        const ncxXml = await zip.readText(ncxItem.path);
        toc = parseNcxToc(ncxXml, ncxItem.path, chapterPathToIndex);
      } catch {
        toc = [];
      }
    }
  }

  // 7. 章节元信息与按需渲染（同时建立 Blob URL 池以便 cleanup 统一释放）
  const blobUrlCache = new Map<string, string>();
  const createdBlobUrls: string[] = [];

  const resolveImageToBlobUrl = async (
    chapterPath: string,
    rawHref: string,
  ): Promise<string | null> => {
    const resolved = resolveRelativePath(chapterPath, rawHref);
    const cached = blobUrlCache.get(resolved);
    if (cached) return cached;
    if (!zip.hasEntry(resolved)) return null;

    try {
      const bytes = await zip.readBytes(resolved);
      const manifestEntry =
        manifestByPath.get(resolved) ?? manifestByPath.get(resolved.toLowerCase());
      const mime = normalizeImageMime(manifestEntry?.mediaType, resolved);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: mime });
      const url = URL.createObjectURL(blob);
      blobUrlCache.set(resolved, url);
      createdBlobUrls.push(url);
      return url;
    } catch {
      return null;
    }
  };

  // 将目录标题映射回章节名
  const tocTitleByChapter = new Map<number, string>();
  for (const tocItem of toc) {
    if (!tocTitleByChapter.has(tocItem.chapterIndex)) {
      tocTitleByChapter.set(tocItem.chapterIndex, tocItem.title);
    }
  }

  const chapters: Chapter[] = [];
  for (let i = 0; i < spineItems.length; i++) {
    const item = spineItems[i]!;
    let rawHtml = '';
    try {
      rawHtml = await zip.readText(item.path);
    } catch {
      rawHtml = '<p>（该章节内容读取失败）</p>';
    }
    const charCount = Math.max(1, extractPlainTextLength(rawHtml));
    const chapterTitle =
      tocTitleByChapter.get(i) ?? extractHeadingFromHtml(rawHtml) ?? `第 ${i + 1} 章`;

    let sanitizedCache: string | null = null;

    chapters.push({
      index: i,
      id: item.id,
      title: chapterTitle,
      href: item.path,
      charCount,
      getHtml: async () => {
        if (sanitizedCache !== null) return sanitizedCache;
        let freshRaw = rawHtml;
        try {
          freshRaw = await zip.readText(item.path);
        } catch {
          freshRaw = '<p>（该章节内容读取失败）</p>';
        }
        sanitizedCache = await sanitizeEpubHtml(freshRaw, {
          resolveResource: (rawSrc) => resolveImageToBlobUrl(item.path, rawSrc),
          resolveInternalHref: (rawHref) => {
            const { pathPart, anchor } = splitHrefAndAnchor(rawHref);
            const targetPath = pathPart ? resolveRelativePath(item.path, pathPart) : item.path;
            const targetIndex =
              chapterPathToIndex.get(targetPath) ??
              chapterPathToIndex.get(targetPath.toLowerCase());
            if (targetIndex === undefined) return null;
            return anchor ? `${targetIndex}#${anchor}` : `${targetIndex}`;
          },
        });
        return sanitizedCache;
      },
    });
  }

  // 若目录依然为空，按章节生成默认目录
  if (toc.length === 0) {
    toc = chapters.map((ch) => ({
      title: ch.title,
      chapterIndex: ch.index,
      level: 0,
    }));
  }

  return {
    title,
    author,
    coverDataUrl,
    chapters,
    toc,
    cleanup: () => {
      for (const url of createdBlobUrls) {
        URL.revokeObjectURL(url);
      }
      createdBlobUrls.length = 0;
      blobUrlCache.clear();
    },
  };
}
