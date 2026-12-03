export type ZipErrorCode =
  | 'INVALID_ZIP'
  | 'ENCRYPTED'
  | 'UNSUPPORTED_COMPRESSION'
  | 'CORRUPTED'
  | 'NOT_FOUND';

export class ZipError extends Error {
  readonly code: ZipErrorCode;

  constructor(code: ZipErrorCode, message: string) {
    super(message);
    this.name = 'ZipError';
    this.code = code;
  }
}

export interface ZipEntryInfo {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  flags: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_LOCAL_FILE = 0x04034b50;

function normalizeZipPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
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

function decodeFileName(bytes: Uint8Array, isUtf8: boolean): string {
  if (isUtf8) {
    return new TextDecoder('utf-8').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ZipError(
      'UNSUPPORTED_COMPRESSION',
      '当前浏览器不支持原生 DecompressionStream，无法解压 EPUB 文件',
    );
  }
  try {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const writePromise = writer.write(copy).then(() => writer.close());

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLength = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      totalLength += value.byteLength;
    }

    await writePromise;

    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  } catch (err) {
    throw new ZipError(
      'CORRUPTED',
      `EPUB 压缩数据已损坏，无法解压：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export class ZipArchive {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly entries = new Map<string, ZipEntryInfo>();
  private readonly lowerCaseIndex = new Map<string, string>();

  private constructor(bytes: Uint8Array, entries: ZipEntryInfo[]) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const entry of entries) {
      const normalized = normalizeZipPath(entry.name);
      this.entries.set(normalized, { ...entry, name: normalized });
      const lower = normalized.toLowerCase();
      if (!this.lowerCaseIndex.has(lower)) {
        this.lowerCaseIndex.set(lower, normalized);
      }
    }
  }

  static parse(buffer: ArrayBuffer | Uint8Array): ZipArchive {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.byteLength < 22) {
      throw new ZipError('INVALID_ZIP', '文件不是有效的 ZIP/EPUB 归档（长度不足）');
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocdOffset = findEocdOffset(bytes, view);
    if (eocdOffset < 0) {
      throw new ZipError('INVALID_ZIP', '未找到 ZIP 目录结束标识，文件可能已损坏或格式不正确');
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const centralDirSize = view.getUint32(eocdOffset + 12, true);
    const centralDirOffset = view.getUint32(eocdOffset + 16, true);

    if (
      centralDirOffset === 0xffffffff ||
      centralDirSize === 0xffffffff ||
      totalEntries === 0xffff
    ) {
      throw new ZipError('INVALID_ZIP', '暂不支持 ZIP64 扩展格式的归档文件');
    }

    if (centralDirOffset + centralDirSize > bytes.byteLength) {
      throw new ZipError('CORRUPTED', 'ZIP 中央目录区域越界，文件可能已损坏');
    }

    const entries: ZipEntryInfo[] = [];
    let cursor = centralDirOffset;
    const end = centralDirOffset + centralDirSize;

    for (let i = 0; i < totalEntries && cursor < end; i++) {
      if (cursor + 46 > bytes.byteLength) {
        throw new ZipError('CORRUPTED', 'ZIP 中央目录项截断，文件可能已损坏');
      }
      const sig = view.getUint32(cursor, true);
      if (sig !== SIG_CENTRAL_DIR) {
        throw new ZipError('CORRUPTED', 'ZIP 中央目录签名无效，文件可能已损坏');
      }

      const flags = view.getUint16(cursor + 8, true);
      const compressionMethod = view.getUint16(cursor + 10, true);
      const compressedSize = view.getUint32(cursor + 20, true);
      const uncompressedSize = view.getUint32(cursor + 24, true);
      const fileNameLength = view.getUint16(cursor + 28, true);
      const extraFieldLength = view.getUint16(cursor + 30, true);
      const commentLength = view.getUint16(cursor + 32, true);
      const localHeaderOffset = view.getUint32(cursor + 42, true);

      const nameStart = cursor + 46;
      const nameEnd = nameStart + fileNameLength;
      if (nameEnd + extraFieldLength + commentLength > bytes.byteLength) {
        throw new ZipError('CORRUPTED', 'ZIP 条目元信息越界');
      }

      const isUtf8 = (flags & 0x0800) !== 0;
      const name = decodeFileName(bytes.subarray(nameStart, nameEnd), isUtf8);

      entries.push({
        name,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        flags,
      });

      cursor = nameEnd + extraFieldLength + commentLength;
    }

    return new ZipArchive(bytes, entries);
  }

  listEntries(): string[] {
    return Array.from(this.entries.keys());
  }

  hasEntry(path: string): boolean {
    return this.resolveEntry(path) !== undefined;
  }

  private resolveEntry(path: string): ZipEntryInfo | undefined {
    const normalized = normalizeZipPath(path);
    const exact = this.entries.get(normalized);
    if (exact) return exact;
    const lowerKey = this.lowerCaseIndex.get(normalized.toLowerCase());
    if (lowerKey) return this.entries.get(lowerKey);
    return undefined;
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const entry = this.resolveEntry(path);
    if (!entry) {
      throw new ZipError('NOT_FOUND', `ZIP 归档中未找到条目：${path}`);
    }

    if ((entry.flags & 0x0001) !== 0) {
      throw new ZipError('ENCRYPTED', '暂不支持加密的 ZIP/EPUB 文件');
    }

    const offset = entry.localHeaderOffset;
    if (offset + 30 > this.bytes.byteLength) {
      throw new ZipError('CORRUPTED', `条目本地文件头越界：${entry.name}`);
    }

    const sig = this.view.getUint32(offset, true);
    if (sig !== SIG_LOCAL_FILE) {
      throw new ZipError('CORRUPTED', `条目本地文件头签名无效：${entry.name}`);
    }

    const localNameLen = this.view.getUint16(offset + 26, true);
    const localExtraLen = this.view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > this.bytes.byteLength) {
      throw new ZipError('CORRUPTED', `条目数据区越界：${entry.name}`);
    }

    const compressed = this.bytes.subarray(dataStart, dataEnd);

    if (entry.uncompressedSize === 0 && entry.compressedSize === 0) {
      return new Uint8Array(0);
    }

    if (entry.compressionMethod === 0) {
      return compressed.slice();
    }

    if (entry.compressionMethod === 8) {
      return inflateRaw(compressed);
    }

    throw new ZipError(
      'UNSUPPORTED_COMPRESSION',
      `不支持的 ZIP 压缩方式（method=${entry.compressionMethod}）：${entry.name}`,
    );
  }

  async readText(path: string): Promise<string> {
    const data = await this.readBytes(path);
    return new TextDecoder('utf-8').decode(data);
  }
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.byteLength - 22 - 65535);
  let fallbackOffset = -1;

  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.byteLength) {
        return i;
      }
      // 宽松兜底：部分真实 EPUB 末尾带冗余空字节或尾注
      if (fallbackOffset < 0) {
        const cdSize = view.getUint32(i + 12, true);
        const cdOffset = view.getUint32(i + 16, true);
        if (
          cdOffset + cdSize <= i &&
          (cdSize === 0 || (cdOffset + 4 <= bytes.byteLength && view.getUint32(cdOffset, true) === SIG_CENTRAL_DIR))
        ) {
          fallbackOffset = i;
        }
      }
    }
  }
  return fallbackOffset;
}
