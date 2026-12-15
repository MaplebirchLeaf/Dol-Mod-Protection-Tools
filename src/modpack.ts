import AdmZip from 'adm-zip';

const MAGIC = Buffer.from('JeremieModLoader');
const BLOCK = 64;

interface FileMeta {
  b: number;
  e: number;
  l: number;
}

interface FileTree {
  [name: string]: FileTree | true;
}

// ModLoader 的元数据和文件树只用到 BSON 文档、字符串、布尔值和 int32。
class Bson {
  static encode(document: object): Buffer {
    const parts: Buffer[] = [];
    for (const [key, value] of Object.entries(document)) {
      const name = Buffer.from(`${key}\0`);
      switch (typeof value) {
        case 'string': {
          const text = Buffer.from(`${value}\0`);
          parts.push(Buffer.from([0x02]), name, this.int(text.length), text);
          break;
        }
        case 'object':
          parts.push(Buffer.from([0x03]), name, this.encode(value));
          break;
        case 'boolean':
          parts.push(Buffer.from([0x08]), name, Buffer.from([Number(value)]));
          break;
        case 'number':
          parts.push(Buffer.from([0x10]), name, this.int(value));
          break;
        default:
          throw new Error(`不支持写入 BSON 字段 "${key}"`);
      }
    }
    const length = parts.reduce((sum, part) => sum + part.length, 5);
    return Buffer.concat([this.int(length), ...parts, Buffer.from([0])], length);
  }

  private static int(value: number) {
    const bytes = Buffer.alloc(4);
    bytes.writeInt32LE(value);
    return bytes;
  }
}

export class ModPack {
  constructor(
    private readonly name: string,
    private readonly files: Map<string, Buffer>
  ) {}

  zip(): Buffer {
    const zip = new AdmZip();
    for (const [path, data] of this.files) zip.addFile(path, data);
    return zip.toBuffer();
  }

  // 文件块相对数据区起点编号，空文件也占一块。先算偏移，再一次分配整个包。
  build(): Buffer {
    const files = new Map<number, Buffer>();
    let blocks = 0;
    const append = (data: Buffer): FileMeta => {
      const b = blocks;
      files.set(b * BLOCK, data);
      blocks += Math.max(1, Math.ceil(data.length / BLOCK));
      return { b, e: blocks - 1, l: data.length };
    };

    const boot = this.files.get('boot.json');
    if (!boot) throw new Error('ZIP 根目录缺少 boot.json');
    const bootJsonFile = append(boot);
    const tree: FileTree = Object.create(null);
    const fileMeta: Record<string, FileMeta> = Object.create(null);
    for (const path of [...this.files.keys()].sort()) {
      if (path === 'boot.json') continue;
      fileMeta[path] = append(this.files.get(path)!);
      let node = tree;
      for (const part of path.split('/')) node = (node[part] ??= Object.create(null)) as FileTree;
      node._f_ = true;
    }
    const fileTreeBlock = append(Bson.encode(tree));
    const meta = Bson.encode({ magicNumber: MAGIC.toString('base64url'), name: this.name, protocolVersion: 1, blockSize: BLOCK, bootJsonFile, fileTreeBlock, fileMeta });

    // 前两块分别存标识和三个绝对地址，末尾 8 字节为小端 xxHash64。
    const start = 2 * BLOCK;
    const dataStart = start + Math.ceil(meta.length / BLOCK) * BLOCK;
    const output = Buffer.alloc(dataStart + blocks * BLOCK + 8);
    MAGIC.copy(output);
    output.writeBigUInt64LE(BigInt(start), BLOCK);
    output.writeBigUInt64LE(BigInt(start + meta.length), BLOCK + 8);
    output.writeBigUInt64LE(BigInt(dataStart), BLOCK + 16);
    meta.copy(output, start);
    for (const [offset, file] of files) file.copy(output, dataStart + offset);
    const end = output.length - 8;
    output.writeBigUInt64LE(Bun.hash.xxHash64(output.subarray(0, end)), end);
    return output;
  }
}
