import AdmZip from 'adm-zip';
import { Credentials, type KeyOptions } from './credential';
import { encodeBase64, parseCredential, randomPassword, readPublicKeyFile, type AuthConfig } from './crypto';
import { ModPack } from './modpack';

export interface InjectOptions extends KeyOptions {
  input: string;
  credential?: string;
  keys?: string;
  encryptionPassword?: string;
  noCredentialPassword?: boolean;
  auth?: string;
  authFile?: string;
  publicKey?: string;
  injectFile?: string;
  autoAuth?: boolean;
  maplebirchVersion?: string;
  chunkSize?: number;
}

interface Boot {
  name: string;
  version: string;
  nickName?: unknown;
  alias?: string[];
  dependenceInfo?: { modName: string; version: string }[];
  addonPlugin?: { modName: string; addonName: string; params?: { auth?: { file?: string } } }[];
}

export class Protection {
  static async pack(options: InjectOptions) {
    const source = Buffer.from(await Bun.file(options.input).arrayBuffer());
    const zip = new AdmZip(source);
    if (!zip.getEntry('boot.json')) throw new Error('ZIP 根目录缺少 boot.json。');
    const boot: Boot = JSON.parse(zip.readAsText('boot.json'));
    if (!boot.name || typeof boot.name !== 'string') throw new Error('请检查 ZIP 根目录的 boot.json 和 name 字段。');
    const addon = boot.addonPlugin?.find(item => item.modName === 'maplebirch' && item.addonName === 'maplebirchAddon');
    const authFile = (options.authFile || addon?.params?.auth?.file || 'auth.json').replace(/\\/g, '/');
    const loader = options.injectFile || 'maplebirch-auth-loader.js';
    if ([authFile, loader].includes('boot.json')) throw new Error('配置和加载脚本不能覆盖 boot.json。');

    const size = options.chunkSize ?? 768 * 1024;
    if (!Number.isSafeInteger(size) || size < 64 * 1024) throw new Error('分片大小必须是至少 65536 的整数字节数。');
    const { auth, password, generated } = await this.authorize(options, zip, authFile, boot.name);
    const update = auth && (options.auth || !zip.getEntry(authFile));
    if (update) zip.addFile(authFile, Buffer.from(`${JSON.stringify(auth, null, 2)}\n`));
    const encrypted = await this.encrypt(auth, update ? zip.toBuffer() : source, password);

    const prefix = boot.name.replace(/[<>:"/\\|?*\s]+/g, '_');
    const files = new Map<string, Buffer>();
    for (let offset = 0; offset < encrypted.data.length; offset += size) {
      const path = `${prefix}.${String(files.size).padStart(3, '0')}.crypt`;
      files.set(path, encrypted.data.subarray(offset, offset + size));
    }
    if (files.has(loader)) throw new Error('加载脚本与加密分片重名。');
    const chunks = [...files.keys()];
    const dependenceInfo = boot.dependenceInfo || [];
    const version = options.maplebirchVersion || '>=3.0.0';
    const existing = dependenceInfo.find(dep => dep.modName.toLowerCase() === 'maplebirch');
    const patched = !existing?.version;
    if (existing) existing.version ||= version;
    else dependenceInfo.push({ modName: 'maplebirch', version });

    const shell = {
      name: boot.name,
      version: boot.version,
      nickName: boot.nickName,
      alias: boot.alias,
      styleFileList: [],
      scriptFileList: [],
      tweeFileList: [],
      imgFileList: [],
      additionFile: [],
      scriptFileList_earlyload: [loader],
      additionBinaryFile: chunks,
      dependenceInfo
    };
    const prompt = { ...auth?.prompt, name: auth?.name || boot.name };
    files.set(loader, Buffer.from(this.loader(boot.name, chunks, prompt, encrypted, options.noCredentialPassword ? password : undefined)));
    files.set('boot.json', Buffer.from(`${JSON.stringify(shell, null, 2)}\n`));
    const report = {
      changedFiles: ['boot.json', loader, ...chunks],
      boot: { scriptFileListEarlyloadAdded: loader, addonAuthPatched: false, dependenceInfoPatched: patched },
      auth: { found: Boolean(auth), file: auth && authFile, generated: Boolean(generated) }
    };
    return { pack: new ModPack(boot.name, files), generated, report };
  }

  private static async authorize(options: InjectOptions, zip: AdmZip, authFile: string, name: string) {
    const embedded = options.noCredentialPassword;
    if (options.encryptionPassword && !embedded) throw new Error('指定内嵌密码需同时使用 --no-credential-password。');
    let auth = await this.readAuth(options, zip, authFile, name);
    let credential = options.credential;
    if (options.keys) {
      if (credential || embedded || options.autoAuth) throw new Error('沿用作者密钥时不能同时指定其他授权模式。');
      const keys = await Credentials.read(options.keys);
      if (!auth && (keys.subject || keys.name) !== (options.subject || name)) throw new Error('密钥与模组名称不匹配。自定义标识请通过 --subject 指定。');
      auth ??= Credentials.config(keys);
      credential = await Credentials.issue(keys);
    }
    if (embedded) {
      if (options.credential) throw new Error('内嵌密码模式不能同时使用凭证。');
      return { auth, password: options.encryptionPassword || randomPassword() };
    }
    if (auth) {
      if (!credential) throw new Error('已找到授权配置，请提供对应的凭证文件。');
      const { valid, payload } = await parseCredential(credential, auth.publicKey);
      if (!valid) throw new Error('凭证签名无效。');
      if (payload.subject !== (auth.subject || name) || payload.key !== auth.key) throw new Error('凭证与授权配置不匹配。');
      return { auth, password: payload.password };
    }

    if (!options.autoAuth || credential) throw new Error('缺少授权配置。请提供 --auth 或使用 --auto-auth 新建。');
    const bundle = await Credentials.create({ ...options, name: options.name || name, subject: options.subject || name });
    const generated = { keys: bundle.keys, credential: await Credentials.issue(bundle.keys) };
    return { auth: bundle.auth, password: bundle.keys.password, generated };
  }

  private static async readAuth(options: InjectOptions, zip: AdmZip, file: string, name: string): Promise<AuthConfig | undefined> {
    if (options.auth || zip.getEntry(file)) {
      const raw = options.auth ? await Bun.file(options.auth).text() : zip.readAsText(file);
      const auth = JSON.parse(raw);
      if (!auth.key || !auth.publicKey || auth.privateKey || auth.privateKeyPkcs8 || auth.password || auth.publicKey.d) throw new Error('请使用仅含公开验证信息的 auth.json，不能打包私钥或密码。');
      return auth;
    }
    if (!options.publicKey) return;
    if (!options.key) throw new Error('使用 --public-key 时请同时指定 --key。');
    return { key: options.key, subject: options.subject || name, name: options.name, publicKey: await readPublicKeyFile(options.publicKey) };
  }

  private static async encrypt(auth: AuthConfig | undefined, zip: Buffer, password: string) {
    const iterations = 210000;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const header = Buffer.from(JSON.stringify(auth ?? null));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(header.length);
    const material = await crypto.subtle.importKey('raw', Buffer.from(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const data = Buffer.from(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.concat([length, header, zip])));
    return { salt: encodeBase64(salt), iv: encodeBase64(iv), iterations, data };
  }

  // 由 ModLoader 在 earlyload 求值，返回的 Promise 让它等待框架完成加载。
  private static loader(name: string, chunks: string[], prompt: AuthConfig['prompt'], { salt, iv, iterations }: { salt: string; iv: string; iterations: number }, password?: string) {
    return `(async () => {
  const modName = ${JSON.stringify(name)};
  const chunks = ${JSON.stringify(chunks)};
  const password = ${JSON.stringify(password)};
  const utils = window.modUtils;
  const addon = utils.getAddonPluginManager().getAddonPlugin('maplebirch', 'maplebirchAddon');
  if (!addon?.loadCrypt) {
    console.warn('[maplebirch]', modName, '需要启用 CredentialVault');
    return false;
  }
  const zip = utils.getModLoader().getModZip(modName).zip;
  const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  return addon.loadCrypt({
    modName, password,
    prompt: ${JSON.stringify(prompt)},
    cache: password ? undefined : { subject: 'maplebirch-encrypted:' + modName, key: 'payload' },
    async decrypt(secret) {
      const parts = await Promise.all(chunks.map(path => zip.file(path).async('uint8array')));
      const cipher = await new Blob(parts).arrayBuffer();
      const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: bytes('${salt}'), iterations: ${iterations}, hash: 'SHA-256' },
        material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
      );
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes('${iv}') }, key, cipher);
      const end = 4 + new DataView(plain).getUint32(0, true);
      const auth = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, end - 4)));
      return { auth, data: new Uint8Array(plain, end) };
    }
  });
})();`;
  }
}
