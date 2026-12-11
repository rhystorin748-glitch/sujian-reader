import { listBooks } from '../storage/book-store.js';
import { importBookFiles } from './importer.js';

export const SAMPLES_SEEDED_STORAGE_KEY = 'local-ebook-reader:samples-seeded:v1';

export interface StoreZipEntry {
  name: string;
  data: Uint8Array | string;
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

/** 零依赖 Store 模式 ZIP 打包器（UTF-8 文件名支持） */
export function buildStoreZip(entries: StoreZipEntry[]): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const payload = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const checksum = crc32(payload);
    const flags = 0x0800; // UTF-8 filename

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, 0, true); // store
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, payload.length, true);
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
    cv.setUint16(10, 0, true); // store
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, payload.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out.buffer;
}

// 1x1 合法 PNG（用于无 Canvas 2D 环境如 jsdom 的安全降级）
const FALLBACK_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xf7, 0xf2, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

const EPUB_COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800" width="600" height="800">
  <rect width="600" height="800" fill="#f7f6f2"/>
  <rect x="36" y="36" width="528" height="728" fill="#ffffff" stroke="#deddd7" stroke-width="2"/>
  <text x="72" y="96" fill="#777770" font-size="18" letter-spacing="4" font-family="-apple-system,sans-serif">SUJIAN EDITION · NO. 01</text>
  <line x1="72" y1="120" x2="528" y2="120" stroke="#e8e7e2" stroke-width="1.5"/>
  <rect x="136" y="182" width="328" height="248" fill="#f5f4ef" stroke="#181817" stroke-width="1.5"/>
  <line x1="300" y1="182" x2="300" y2="430" stroke="#181817" stroke-width="1.2"/>
  <line x1="136" y1="306" x2="464" y2="306" stroke="#181817" stroke-width="1.2"/>
  <circle cx="384" cy="244" r="34" fill="#d97252" opacity="0.88"/>
  <path d="M136 400 Q220 356 300 388 T464 374 L464 430 L136 430 Z" fill="#181817" opacity="0.12"/>
  <text x="300" y="542" text-anchor="middle" fill="#161615" font-size="52" font-weight="600" letter-spacing="8" font-family="'Songti SC','Noto Serif SC',Georgia,serif">窗边三刻</text>
  <text x="300" y="594" text-anchor="middle" fill="#6b6b66" font-size="20" letter-spacing="2" font-family="'PingFang SC',sans-serif">给不爱长篇大论的人的三分钟轻读</text>
  <line x1="72" y1="684" x2="528" y2="684" stroke="#e8e7e2" stroke-width="1.5"/>
  <text x="72" y="726" fill="#6b6b66" font-size="18" font-family="'PingFang SC',sans-serif">素笺编辑部</text>
  <text x="528" y="726" text-anchor="end" fill="#999993" font-size="16" letter-spacing="3" font-family="-apple-system,sans-serif">EPUB SAMPLE</text>
</svg>`;

const ILLUST_MORNING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 480" width="720" height="480">
  <rect width="720" height="480" fill="#f7f6f2"/>
  <rect x="44" y="44" width="632" height="392" fill="#ffffff" stroke="#e2e1db" stroke-width="1.5"/>
  <circle cx="496" cy="154" r="52" fill="#e5c8a3" opacity="0.55"/>
  <line x1="120" y1="336" x2="600" y2="336" stroke="#181817" stroke-width="2"/>
  <rect x="276" y="256" width="96" height="80" rx="6" fill="none" stroke="#181817" stroke-width="2"/>
  <path d="M372 272 C402 272 402 316 372 316" fill="none" stroke="#181817" stroke-width="2"/>
  <path d="M304 234 Q314 214 304 196" fill="none" stroke="#8a8a82" stroke-width="1.6"/>
  <path d="M332 232 Q342 210 332 190" fill="none" stroke="#8a8a82" stroke-width="1.6"/>
  <rect x="148" y="106" width="108" height="164" fill="none" stroke="#cfcec7" stroke-width="1.5"/>
  <line x1="202" y1="106" x2="202" y2="270" stroke="#cfcec7" stroke-width="1.2"/>
  <line x1="148" y1="188" x2="256" y2="188" stroke="#cfcec7" stroke-width="1.2"/>
</svg>`;

const ILLUST_EVENING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 480" width="720" height="480">
  <rect width="720" height="480" fill="#181a1c"/>
  <rect x="44" y="44" width="632" height="392" fill="#1f2225" stroke="#31353a" stroke-width="1.5"/>
  <circle cx="520" cy="146" r="34" fill="#eceae2"/>
  <circle cx="534" cy="136" r="30" fill="#1f2225"/>
  <path d="M44 358 Q190 250 356 320 T676 296 L676 436 L44 436 Z" fill="#2b3036"/>
  <path d="M44 388 Q240 318 446 372 T676 350 L676 436 L44 436 Z" fill="#141618"/>
  <rect x="218" y="346" width="12" height="18" fill="#e5be7d"/>
  <rect x="242" y="352" width="10" height="14" fill="#e5be7d" opacity="0.78"/>
</svg>`;

function buildSampleEpubFile(): File {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">sujian-sample-window-moments-v1</dc:identifier>
    <dc:title>窗边三刻</dc:title>
    <dc:creator>素笺编辑部</dc:creator>
    <dc:language>zh-CN</dc:language>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="images/cover.svg" media-type="image/svg+xml" properties="cover-image"/>
    <item id="img-morning" href="images/morning.svg" media-type="image/svg+xml"/>
    <item id="img-evening" href="images/evening.svg" media-type="image/svg+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>目录</title></head>
<body>
  <nav epub:type="toc">
    <ol>
      <li><a href="ch1.xhtml">第一刻 · 清晨窗格</a></li>
      <li><a href="ch2.xhtml">第二刻 · 午后旧书店</a></li>
      <li><a href="ch3.xhtml">第三刻 · 晚风与灯火</a></li>
    </ol>
  </nav>
</body>
</html>`;

  const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第一刻 · 清晨窗格</title></head>
<body>
  <h1 id="ch1-top">第一刻 · 清晨窗格</h1>
  <p>很多人并不是讨厌故事，只是每次翻开厚厚一页密密麻麻的字，眼睛先替大脑喊了累。屏幕一满，连第一句的耐心也被磨掉了一半。</p>
  <p>所以这本小书没有长篇大论。你可以像翻看明信片一样，一次只读眼前这两三句话，读完一张，再轻轻滑向下一张。</p>
  <p>七点十分的阳光斜斜地落在书桌边缘，瓷杯里的热茶刚冒出细白的水汽。窗外的树叶被风翻出浅银色的背面，整条街才刚醒来一半。</p>
  <figure id="fig-morning">
    <img src="images/morning.svg" alt="晨光窗格与热茶"/>
    <figcaption>七点十分 · 桌角的一杯热茶与光影</figcaption>
  </figure>
  <p>楼下早餐铺的蒸汽顺着冷空气往上升，很快融进高处的薄云里。行人走过斑马线，每个人的衣领都还带着一点清早的凉意。</p>
  <p>如果今天只打算看五分钟，其实已经足够了。阅读原本就不是一场必须一口气跑完的长跑，而是在忙碌缝隙里给自己留出的一小片空白。</p>
  <p>遇到刚好击中你的那一句，可以点一下右下角的「保存卡片」，把这一刻的字与留白收进相册里，像留下一张随手拍下的晴天。</p>
</body>
</html>`;

  const ch2 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第二刻 · 午后旧书店</title></head>
<body>
  <h1 id="ch2-top">第二刻 · 午后旧书店</h1>
  <p>午后两点半，巷子深处的旧书店几乎听不到车声。木架上排着微微泛黄的平装本，空气里有很淡的松木和旧纸气味。</p>
  <p>老板总在柜台后面泡一壶乌龙茶，从不主动推销，只在玻璃门上贴了一张小纸条：“站着翻完两页也可以。”</p>
  <p>有时候我们之所以拿起一本书又迅速合上，是因为太在意“要把它全部读完”。其实只记住其中一两个让人心里一松的句子，这本书就已经值回票价。</p>
  <p>旧书的扉页偶尔留着前一位读者用铅笔写下的日期，字迹很轻，像是隔着几年时光朝你点了一下头，不打扰，却让人觉得这世界并不孤单。</p>
  <p>就像在美术馆里散步，不必站在每一幅画前抄写说明。走到让你停下脚步的那一张面前，多看十秒钟，就已经足够好。</p>
  <p>如果你想一口气连着往下看，随时可以在顶部把阅读模式切到「滚动」或「分页」；眼睛累了，再切回「轻笺」继续慢慢翻。</p>
</body>
</html>`;

  const ch3 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第三刻 · 晚风与灯火</title></head>
<body>
  <h1 id="ch3-top">第三刻 · 晚风与灯火</h1>
  <p>傍晚六点过后，天空从淡青慢慢沉成墨蓝。远山只剩下柔和的轮廓，山脚下零星亮起几扇暖黄色的窗，晚风吹过来，刚好带走白天的喧闹。</p>
  <figure id="fig-evening">
    <img src="images/evening.svg" alt="暮色远山与新月"/>
    <figcaption>晚风起时 · 远山与零星灯火</figcaption>
  </figure>
  <p>把主题切到深炭墨黑，屏幕立刻安静下来。晚上的阅读不需要太亮，刚好能看清字句的温润微光，配着窗外的夜色就刚刚好。</p>
  <p>很多好心情其实不需要宏大的安排：泡一杯温水，拉上薄窗帘，轻轻翻过十张安静的纸笺，紧绷了一整天的思绪就会慢慢松弛下来。</p>
  <p>翻到这里，你已经不知不觉读完一本小书了。合上页面之前，也许可以拖入一本你自己的电子书或漫画，继续你的下一段安静时光。</p>
</body>
</html>`;

  const buffer = buildStoreZip([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: containerXml },
    { name: 'OEBPS/content.opf', data: contentOpf },
    { name: 'OEBPS/nav.xhtml', data: navXhtml },
    { name: 'OEBPS/images/cover.svg', data: EPUB_COVER_SVG },
    { name: 'OEBPS/images/morning.svg', data: ILLUST_MORNING_SVG },
    { name: 'OEBPS/images/evening.svg', data: ILLUST_EVENING_SVG },
    { name: 'OEBPS/ch1.xhtml', data: ch1 },
    { name: 'OEBPS/ch2.xhtml', data: ch2 },
    { name: 'OEBPS/ch3.xhtml', data: ch3 },
  ]);

  return new File([buffer], '窗边三刻.epub', { type: 'application/epub+zip' });
}

interface ComicSceneSpec {
  path: string;
  code: string;
  caption: string;
  bg: string;
  accent: string;
  ink: string;
  motif: 'window' | 'path' | 'ridge' | 'cloud' | 'dusk' | 'lantern';
}

const COMIC_SCENES: ComicSceneSpec[] = [
  {
    path: '第1话 晨雾出发/01.png',
    code: 'SCENE 01 / MORNING WINDOW',
    caption: '推开窗，山风先一步进了屋。',
    bg: '#f7f6f2',
    accent: '#d97a54',
    ink: '#181817',
    motif: 'window',
  },
  {
    path: '第1话 晨雾出发/02.png',
    code: 'SCENE 02 / STONE PATH',
    caption: '沿着青石小路往山腰慢慢走。',
    bg: '#f4f3ee',
    accent: '#6f8776',
    ink: '#181817',
    motif: 'path',
  },
  {
    path: '第1话 晨雾出发/03.png',
    code: 'SCENE 03 / MISTY RIDGE',
    caption: '云雾刚好停在松树梢头。',
    bg: '#f1f2ee',
    accent: '#59748c',
    ink: '#181817',
    motif: 'ridge',
  },
  {
    path: '第2话 暮色归途/01.png',
    code: 'SCENE 04 / DRIFTING CLOUD',
    caption: '午后山脊上，风把云拉得很长。',
    bg: '#f6f1e7',
    accent: '#c98e52',
    ink: '#221d17',
    motif: 'cloud',
  },
  {
    path: '第2话 暮色归途/02.png',
    code: 'SCENE 05 / BLUE HOUR',
    caption: '日落以后，群山沉成安静的深蓝。',
    bg: '#1c2026',
    accent: '#e2bc7d',
    ink: '#e7e6df',
    motif: 'dusk',
  },
  {
    path: '第2话 暮色归途/03.png',
    code: 'SCENE 06 / HOME LIGHT',
    caption: '山下亮起一盏灯，散步刚好收尾。',
    bg: '#15171a',
    accent: '#e7b86f',
    ink: '#eae8e1',
    motif: 'lantern',
  },
];

async function renderComicScenePng(scene: ComicSceneSpec): Promise<Uint8Array> {
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
  ) {
    return FALLBACK_PNG_BYTES;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1200;

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return FALLBACK_PNG_BYTES;
  }
  if (!ctx || typeof canvas.toBlob !== 'function') {
    return FALLBACK_PNG_BYTES;
  }

  // 外层留白与极简画框
  ctx.fillStyle = scene.bg;
  ctx.fillRect(0, 0, 900, 1200);

  ctx.strokeStyle = scene.ink;
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 2;
  ctx.strokeRect(56, 56, 788, 1088);
  ctx.globalAlpha = 1;

  // 页眉编号
  ctx.fillStyle = scene.ink;
  ctx.globalAlpha = 0.58;
  ctx.font = '500 20px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(scene.code, 96, 114);
  ctx.textAlign = 'right';
  ctx.fillText('山风散步 · SUJIAN', 804, 114);
  ctx.globalAlpha = 1;

  // 画幅主体框
  const fx = 96;
  const fy = 152;
  const fw = 708;
  const fh = 760;
  ctx.strokeStyle = scene.ink;
  ctx.globalAlpha = 0.28;
  ctx.strokeRect(fx, fy, fw, fh);
  ctx.globalAlpha = 1;

  // 场景极简矢量构图
  if (scene.motif === 'window') {
    ctx.fillStyle = scene.accent;
    ctx.beginPath();
    ctx.arc(fx + 490, fy + 210, 74, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = scene.ink;
    ctx.lineWidth = 3;
    ctx.strokeRect(fx + 140, fy + 130, 428, 460);
    ctx.beginPath();
    ctx.moveTo(fx + 354, fy + 130);
    ctx.lineTo(fx + 354, fy + 590);
    ctx.moveTo(fx + 140, fy + 360);
    ctx.lineTo(fx + 568, fy + 360);
    ctx.stroke();
  } else if (scene.motif === 'path') {
    ctx.fillStyle = scene.accent;
    ctx.globalAlpha = 0.24;
    ctx.beginPath();
    ctx.moveTo(fx, fy + 540);
    ctx.quadraticCurveTo(fx + 260, fy + 340, fx + fw, fy + 480);
    ctx.lineTo(fx + fw, fy + fh);
    ctx.lineTo(fx, fy + fh);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.strokeStyle = scene.ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(fx + 260, fy + fh);
    ctx.quadraticCurveTo(fx + 370, fy + 560, fx + 410, fy + 410);
    ctx.moveTo(fx + 430, fy + fh);
    ctx.quadraticCurveTo(fx + 420, fy + 560, fx + 430, fy + 410);
    ctx.stroke();
  } else if (scene.motif === 'ridge') {
    ctx.fillStyle = scene.accent;
    ctx.globalAlpha = 0.26;
    ctx.beginPath();
    ctx.moveTo(fx, fy + 520);
    ctx.lineTo(fx + 240, fy + 260);
    ctx.lineTo(fx + 460, fy + 440);
    ctx.lineTo(fx + 620, fy + 290);
    ctx.lineTo(fx + fw, fy + 430);
    ctx.lineTo(fx + fw, fy + fh);
    ctx.lineTo(fx, fy + fh);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.strokeStyle = scene.ink;
    ctx.lineWidth = 2.5;
    for (let y = 470; y <= 550; y += 26) {
      ctx.beginPath();
      ctx.moveTo(fx + 80, fy + y);
      ctx.quadraticCurveTo(fx + 350, fy + y - 22, fx + 628, fy + y + 6);
      ctx.stroke();
    }
  } else if (scene.motif === 'cloud') {
    ctx.fillStyle = scene.accent;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(fx + 220, fy + 220, 62, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.strokeStyle = scene.ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(fx + 90, fy + 360);
    ctx.bezierCurveTo(fx + 230, fy + 290, fx + 420, fy + 420, fx + 620, fy + 320);
    ctx.moveTo(fx + 140, fy + 440);
    ctx.bezierCurveTo(fx + 290, fy + 380, fx + 450, fy + 490, fx + 610, fy + 410);
    ctx.stroke();
  } else if (scene.motif === 'dusk') {
    ctx.fillStyle = scene.accent;
    ctx.beginPath();
    ctx.arc(fx + 520, fy + 200, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = scene.bg;
    ctx.beginPath();
    ctx.arc(fx + 542, fy + 186, 50, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = scene.ink;
    ctx.globalAlpha = 0.14;
    ctx.beginPath();
    ctx.moveTo(fx, fy + 560);
    ctx.quadraticCurveTo(fx + 240, fy + 390, fx + 460, fy + 520);
    ctx.quadraticCurveTo(fx + 600, fy + 450, fx + fw, fy + 510);
    ctx.lineTo(fx + fw, fy + fh);
    ctx.lineTo(fx, fy + fh);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  } else {
    ctx.strokeStyle = scene.ink;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(fx + 354, fy + 120);
    ctx.lineTo(fx + 354, fy + 340);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = scene.accent;
    ctx.globalAlpha = 0.2;
    ctx.beginPath();
    ctx.arc(fx + 354, fy + 410, 128, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = scene.accent;
    ctx.fillRect(fx + 314, fy + 340, 80, 130);
    ctx.strokeStyle = scene.ink;
    ctx.lineWidth = 3;
    ctx.strokeRect(fx + 314, fy + 340, 80, 130);
  }

  // 底部画册图注
  ctx.fillStyle = scene.ink;
  ctx.font = '400 32px "Songti SC", "Noto Serif SC", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(scene.caption, 450, 1024);

  return new Promise<Uint8Array>((resolve) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        resolve(FALLBACK_PNG_BYTES);
        return;
      }
      try {
        resolve(new Uint8Array(await blob.arrayBuffer()));
      } catch {
        resolve(FALLBACK_PNG_BYTES);
      }
    }, 'image/png');
  });
}

async function buildSampleComicFile(): Promise<File> {
  const comicInfoXml = `<?xml version="1.0" encoding="UTF-8"?>
<ComicInfo>
  <Title>山风散步</Title>
  <Writer>素笺画册</Writer>
</ComicInfo>`;

  const entries: StoreZipEntry[] = [{ name: 'ComicInfo.xml', data: comicInfoXml }];
  for (const scene of COMIC_SCENES) {
    const pngBytes = await renderComicScenePng(scene);
    entries.push({ name: scene.path, data: pngBytes });
  }

  const buffer = buildStoreZip(entries);
  return new File([buffer], '山风散步.cbz', { type: 'application/vnd.comicbook+zip' });
}

export async function buildSampleBooksFiles(): Promise<File[]> {
  const epubFile = buildSampleEpubFile();
  const comicFile = await buildSampleComicFile();
  return [epubFile, comicFile];
}

function getStorage(): Storage | null {
  if (
    typeof window !== 'undefined' &&
    window.localStorage &&
    typeof window.localStorage.getItem === 'function'
  ) {
    return window.localStorage;
  }
  if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
    return localStorage;
  }
  return null;
}

function hasSeededSamples(): boolean {
  try {
    return getStorage()?.getItem(SAMPLES_SEEDED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markSamplesSeeded(): void {
  try {
    getStorage()?.setItem(SAMPLES_SEEDED_STORAGE_KEY, '1');
  } catch {
    // 忽略受限存储异常
  }
}

let inFlightSeedPromise: Promise<boolean> | null = null;

/** 仅在首次空库访问时自动写入 2 本原创体验样本；老用户或删空书架后绝不强制回塞 */
export async function ensureInitialSampleBooksSeeded(): Promise<boolean> {
  if (hasSeededSamples()) return false;
  if (inFlightSeedPromise) return inFlightSeedPromise;

  inFlightSeedPromise = (async () => {
    const existing = await listBooks();
    if (existing.length > 0) {
      markSamplesSeeded();
      return false;
    }

    const files = await buildSampleBooksFiles();
    const result = await importBookFiles(files, { defaultDuplicateStrategy: 'skip' });
    if (result.imported.length > 0 || result.skipped.length > 0) {
      markSamplesSeeded();
      return result.imported.length > 0;
    }
    return false;
  })().finally(() => {
    inFlightSeedPromise = null;
  });

  return inFlightSeedPromise;
}

/** 手动重新载入 2 本原创体验样本（自动跳过书架已存在的样本） */
export async function loadSampleBooksNow(): Promise<number> {
  markSamplesSeeded();
  const files = await buildSampleBooksFiles();
  const result = await importBookFiles(files, { defaultDuplicateStrategy: 'skip' });
  return result.imported.length;
}
