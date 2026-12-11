export interface ZipBuildEntry {
  name: string;
  content: string | Uint8Array;
  compress?: boolean;
  encryptedFlag?: boolean;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const writeDone = writer.write(copy).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writeDone;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function buildZip(entries: ZipBuildEntry[]): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes =
      typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const checksum = crc32(rawBytes);

    const method = entry.compress ? 8 : 0;
    const payload = entry.compress ? await deflateRaw(rawBytes) : rawBytes;
    const flags = 0x0800 | (entry.encryptedFlag ? 0x0001 : 0);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, payload);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDirSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);

  const totalSize = offset + centralDirSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out.buffer;
}

/** 1x1 蓝色 PNG 样本 */
export const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0x60, 0x60, 0xf8, 0x0f,
  0x00, 0x01, 0x04, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

export async function buildEpub2Sample(): Promise<ArrayBuffer> {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>山林旧事</dc:title>
    <dc:creator>林深</dc:creator>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png"/>
    <item id="scene-img" href="images/scene.png" media-type="image/png"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>第一章 清晨雾起</text></navLabel>
      <content src="text/ch1.xhtml"/>
    </navPoint>
    <navPoint id="np-2" playOrder="2">
      <navLabel><text>第二章 远山钟声</text></navLabel>
      <content src="text/ch2.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;

  const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章</title></head>
  <body>
    <h1>第一章 清晨雾起</h1>
    <p style="color: red; text-align: center;" onclick="alert(1)">山间薄雾缓缓散开，竹叶上挂着晨露。</p>
    <script>window.__xss = true;</script>
    <iframe src="https://evil.example"></iframe>
    <a href="javascript:alert(2)">危险链接</a>
    <a href="ch2.xhtml#bell">跳转第二章</a>
    <img src="../images/scene.png" alt="山林晨雾" onerror="alert(3)"/>
    <p>${'清晨的山路安静而悠长，石阶上还留着昨夜的细雨痕迹。'.repeat(24)}</p>
  </body>
</html>`;

  const ch2 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章</title></head>
  <body>
    <h1 id="bell">第二章 远山钟声</h1>
    <p>暮色四合时，远处的古寺传来沉静的钟声。</p>
    <p>${'风穿过松林，带来淡淡的松脂清香与远方的回响。'.repeat(24)}</p>
  </body>
</html>`;

  return buildZip([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'OEBPS/content.opf', content: opfXml, compress: true },
    { name: 'OEBPS/toc.ncx', content: tocNcx, compress: true },
    { name: 'OEBPS/images/cover.png', content: TINY_PNG_BYTES, compress: false },
    { name: 'OEBPS/images/scene.png', content: TINY_PNG_BYTES, compress: false },
    { name: 'OEBPS/text/ch1.xhtml', content: ch1, compress: true },
    { name: 'OEBPS/text/ch2.xhtml', content: ch2, compress: true },
  ]);
}

export async function buildEpub3Sample(): Promise<ArrayBuffer> {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>星河手记</dc:title>
    <dc:creator>周远</dc:creator>
    <dc:creator>陈明</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>
    <item id="c1" href="%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body>
    <nav epub:type="toc">
      <ol>
        <li>
          <a href="%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml">第一卷 启程</a>
          <ol>
            <li><a href="%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml#sec-1">第一节 星图</a></li>
          </ol>
        </li>
        <li><a href="chapter2.xhtml">第二卷 归途</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const ch1 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一卷 启程</h1><h2 id="sec-1">第一节 星图</h2><p>在无尽的夜空中，微光连成了古老的航线。</p></body></html>`;
  const ch2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第二卷 归途</h1><p>当飞船越过最后一道星云，母星的蓝光终于出现。</p></body></html>`;

  return buildZip([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'EPUB/package.opf', content: opfXml, compress: true },
    { name: 'EPUB/nav.xhtml', content: navXhtml, compress: true },
    { name: 'EPUB/cover.png', content: TINY_PNG_BYTES, compress: false },
    { name: 'EPUB/第一章.xhtml', content: ch1, compress: true },
    { name: 'EPUB/chapter2.xhtml', content: ch2, compress: true },
  ]);
}

export async function buildDrmEpubSample(): Promise<ArrayBuffer> {
  const encryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
  </enc:EncryptedData>
</encryption>`;

  return buildZip([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/encryption.xml', content: encryptionXml, compress: true },
  ]);
}

export async function buildRichTableEpubSample(): Promise<ArrayBuffer> {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>表格与代码样本</dc:title>
    <dc:creator>排版测试</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`;

  const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <h1>第一章 参数对照</h1>
    <p>这一句是普通的开场导语，用来引出下方的数据表格。</p>
    <table>
      <tr><th>指标</th><th>说明</th></tr>
      <tr><td>画幅比例</td><td>3:4 画册留白</td></tr>
    </table>
    <pre><code>const mode = 'cards';</code></pre>
  </body>
</html>`;

  return buildZip([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'OEBPS/content.opf', content: opfXml, compress: true },
    { name: 'OEBPS/ch1.xhtml', content: ch1, compress: true },
  ]);
}

/**
 * 模拟真实世界中常见的复杂 EPUB：
 * - 带 ./ 前导 ZIP 路径与文件末尾冗余空字节
 * - 通过 EPUB 2 guide[type="cover"] + SVG <image xlink:href> 嵌入封面
 * - 正文含 XHTML 自闭合 <a id="..." /> 与 <div class="sep" /> 标签
 * - EPUB 3 nav 含 <span><a> 嵌套与多级分组
 */
export async function buildComplexRealWorldEpubSample(): Promise<ArrayBuffer> {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>复杂排版实测卷</dc:title>
    <dc:creator>实战测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-page" href="text/cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="notes" href="text/notes.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover-art" href="images/front-art.png" media-type="image/png"/>
  </manifest>
  <spine>
    <itemref idref="cover-page"/>
    <itemref idref="ch1"/>
    <itemref idref="notes"/>
  </spine>
  <guide>
    <reference type="cover" title="封面" href="text/cover.xhtml"/>
  </guide>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body>
    <nav epub:type="toc">
      <ol>
        <li>
          <span><a href="text/ch1.xhtml">第一章 自闭合与插图</a></span>
          <ol>
            <li><a href="text/ch1.xhtml#after-self-close">自闭合锚点之后</a></li>
          </ol>
        </li>
        <li><a href="text/notes.xhtml">注释附录</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const coverXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">
  <body>
    <div class="cover">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800" width="600" height="800">
        <image width="600" height="800" xlink:href="../images/front-art.png"/>
      </svg>
    </div>
  </body>
</html>`;

  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <h1>第一章 自闭合与插图</h1>
    <a id="after-self-close" />
    <div class="sep" />
    <p class="normal-para">自闭合锚点后面的正文必须是普通段落，不能被错误包裹在链接标签中。</p>
    <p>查阅脚注：<a href="notes.xhtml#fn1">[1]</a></p>
    <p><img src="../images/front-art.png" alt="插图样本" width="1200" height="1600" /></p>
  </body>
</html>`;

  const notesXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <h1>注释附录</h1>
    <p id="fn1">[1] 这是跨章脚注正文内容。<a href="ch1.xhtml#after-self-close">返回正文</a></p>
  </body>
</html>`;

  const zipBuf = await buildZip([
    { name: './mimetype', content: 'application/epub+zip', compress: false },
    { name: './META-INF/container.xml', content: containerXml, compress: true },
    { name: './OEBPS/content.opf', content: opfXml, compress: true },
    { name: './OEBPS/nav.xhtml', content: navXhtml, compress: true },
    { name: './OEBPS/text/cover.xhtml', content: coverXhtml, compress: true },
    { name: './OEBPS/text/ch1.xhtml', content: ch1Xhtml, compress: true },
    { name: './OEBPS/text/notes.xhtml', content: notesXhtml, compress: true },
    { name: './OEBPS/images/front-art.png', content: TINY_PNG_BYTES, compress: false },
  ]);

  // 在 ZIP 末尾追加 8 字节冗余空数据，模拟非规范工具打包的真实 EPUB
  const padded = new Uint8Array(zipBuf.byteLength + 8);
  padded.set(new Uint8Array(zipBuf), 0);
  return padded.buffer;
}

export function encodeUtf16LeWithBom(text: string): ArrayBuffer {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes[2 + i * 2] = code & 0xff;
    bytes[2 + i * 2 + 1] = code >>> 8;
  }
  return bytes.buffer;
}

export function encodeUtf16BeWithBom(text: string): ArrayBuffer {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes[2 + i * 2] = code >>> 8;
    bytes[2 + i * 2 + 1] = code & 0xff;
  }
  return bytes.buffer;
}

/** 构造平铺单卷漫画（含自然排序乱序文件名、__MACOSX 与隐藏文件） */
export async function buildFlatComicSample(): Promise<ArrayBuffer> {
  return buildZip([
    { name: '__MACOSX/._01.png', content: TINY_PNG_BYTES, compress: false },
    { name: '.DS_Store', content: 'junk', compress: false },
    { name: 'page10.png', content: TINY_PNG_BYTES, compress: false },
    { name: 'page2.png', content: TINY_PNG_BYTES, compress: false },
    { name: 'page1.png', content: TINY_PNG_BYTES, compress: false },
    { name: 'readme.txt', content: 'ignore me', compress: true },
  ]);
}

/** 构造带公共根目录、多话子目录与 ComicInfo.xml 的漫画 CBZ */
export async function buildMultiChapterComicSample(): Promise<ArrayBuffer> {
  const comicInfoXml = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo>
  <Series>风之旅人</Series>
  <Title>初遇荒漠</Title>
  <Writer>星海画室</Writer>
</ComicInfo>`;

  return buildZip([
    { name: '风之旅人/ComicInfo.xml', content: comicInfoXml, compress: true },
    { name: '风之旅人/第10话/02.png', content: TINY_PNG_BYTES, compress: false },
    { name: '风之旅人/第10话/01.png', content: TINY_PNG_BYTES, compress: false },
    { name: '风之旅人/第2话/03.png', content: TINY_PNG_BYTES, compress: false },
    { name: '风之旅人/第2话/01.png', content: TINY_PNG_BYTES, compress: false },
    { name: '风之旅人/第2话/02.png', content: TINY_PNG_BYTES, compress: false },
    { name: '风之旅人/第1话/02.png', content: TINY_PNG_BYTES, compress: false },
    { name: '风之旅人/第1话/01.png', content: TINY_PNG_BYTES, compress: false },
  ]);
}
