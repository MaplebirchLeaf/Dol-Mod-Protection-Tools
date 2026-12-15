import { existsSync, lstatSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Credentials } from './credential';
import { Protection, type InjectOptions } from './inject';

export type Action = 'keygen' | 'issue' | 'parse' | 'inject' | 'modpack';

export interface Options extends Partial<InjectOptions> {
  out?: string;
  authOut?: string;
  keysOut?: string;
  credentialFile?: string;
  credentialOut?: string;
  zipOut?: string;
  report?: string;
  date?: string;
  expiresAt?: string;
}

export class Tools {
  readonly files = new Map<string, string | Buffer>();
  readonly conflicts: string[] = [];
  private readonly paths: Set<string>;

  constructor(private readonly options: Options) {
    const { input, auth, keys, credentialFile, publicKey } = options;
    this.paths = new Set([input, auth, keys, credentialFile, publicKey].filter((path): path is string => !!path).map(path => resolve(path)));
  }

  async run(action: Action) {
    const opts = this.options;
    if (action === 'keygen') {
      const { keys, auth } = await Credentials.create(opts);
      this.add(opts.out || 'keys.json', keys);
      if (opts.authOut) this.add(opts.authOut, auth);
      return;
    }
    if (action === 'issue') {
      const path = opts.keys || 'keys.json';
      this.paths.add(resolve(path));
      this.add(opts.out || 'credential.txt', await Credentials.issue(await Credentials.read(path), opts));
      return;
    }

    if (opts.credential && opts.credentialFile) throw new Error('凭证内容和凭证路径只需提供一种。');
    const credential = opts.credentialFile ? (await Bun.file(opts.credentialFile).text()).trim() : opts.credential;
    if (action === 'parse') {
      if (!credential) throw new Error('请提供 --credential-file 或 --credential。');
      const info = await Credentials.inspect(credential, opts.publicKey);
      if (opts.out) this.add(opts.out, info);
      return info;
    }

    const { input } = opts;
    if (!input) throw new Error('请指定输入 ZIP 文件。');
    const base = input.replace(/\.zip$/i, '');
    const { pack, generated, report } = await Protection.pack({ ...opts, input, credential });
    if (generated) {
      this.add(opts.keysOut || `${base}.keys.json`, generated.keys);
      this.add(opts.credentialOut || `${base}.credential.txt`, generated.credential);
    }
    if (action === 'inject') {
      this.add(opts.out || `${base}.injected.zip`, pack.zip());
      this.add(opts.report || `${base}.inject-report.json`, report);
    } else {
      this.add(opts.out || `${base}.modpack`, pack.build());
      if (opts.zipOut) this.add(opts.zipOut, pack.zip());
    }
  }

  // 先检查整批路径，避免打包完成后才发现密钥会覆盖旧文件。
  private add(path: string, value: string | Buffer | object) {
    const full = resolve(path);
    if (this.paths.has(full)) throw new Error(`输入或输出路径重复 · ${path}`);
    this.paths.add(full);
    if (existsSync(path)) {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink > 1) throw new Error(`无法覆盖目录或链接 · ${path}`);
      this.conflicts.push(path);
    }
    this.files.set(path, Buffer.isBuffer(value) ? value : (typeof value === 'string' ? value : JSON.stringify(value, null, 2)) + '\n');
  }

  async save(force = false) {
    if (this.conflicts.length && !force) throw new Error(`文件已存在，请换路径或确认后加 --force\n${this.conflicts.join('\n')}`);
    for (const [path, data] of this.files) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { flag: this.conflicts.includes(path) ? 'w' : 'wx', mode: 0o600 });
    }
  }
}
