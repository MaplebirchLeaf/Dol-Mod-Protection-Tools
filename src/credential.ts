import {
  credentialDate,
  generateKeyPair,
  parseCredential,
  parseCredentialPeriod,
  randomPassword,
  readKeyFile,
  readPublicKeyFile,
  signCredential,
  type AuthConfig,
  type CredentialPeriod
} from './crypto';

export interface KeyOptions {
  name?: string;
  subject?: string;
  key?: string;
  password?: string;
  credentialPeriod?: string;
  timezone?: string;
}

interface KeyBundle extends KeyOptions {
  privateKey: JsonWebKey | string;
  publicKey?: JsonWebKey | string;
  publicKeySpki?: string;
  credentialPeriod?: CredentialPeriod;
}

export class Credentials {
  static async create(options: KeyOptions) {
    const { name = options.subject || 'my-mod', subject = name, key = 'main', password = randomPassword() } = options;
    const credentialPeriod = parseCredentialPeriod(options.credentialPeriod);
    const timezone = credentialPeriod ? options.timezone || 'UTC' : undefined;
    if (timezone) new Intl.DateTimeFormat('en', { timeZone: timezone });
    const pair = await generateKeyPair();
    const keys = { ...pair, name, subject, key, password, credentialPeriod, timezone };
    return { keys, auth: this.config(keys) };
  }

  static config(keys: KeyBundle): AuthConfig {
    const { name, subject = name, key, credentialPeriod, timezone } = keys;
    const publicKey = keys.publicKeySpki || keys.publicKey;
    if (!subject || !key || !publicKey) throw new Error('请提供包含模组标识、授权 key 和公钥的作者密钥文件。');
    const auth: AuthConfig = { name, subject, key, publicKey };
    if (credentialPeriod) auth.date = { period: credentialPeriod, timezone };
    return auth;
  }

  static async read(path: string): Promise<KeyBundle> {
    const value = await readKeyFile(path);
    if (typeof value === 'string') return { privateKey: value };
    const bundle = value as Partial<KeyBundle> & { privateKeyPkcs8?: string };
    return { ...bundle, privateKey: bundle.privateKey || bundle.privateKeyPkcs8 || value };
  }

  static issue(keys: KeyBundle, options: KeyOptions & { date?: string; expiresAt?: string } = {}) {
    const subject = options.subject || keys.subject || keys.name;
    const key = options.key || keys.key;
    const password = options.password || keys.password;
    if (!subject || !key || !password) throw new Error('签发需要模组标识、授权 key 和原加密密码，请检查密钥文件。');

    const period = parseCredentialPeriod(options.credentialPeriod ?? keys.credentialPeriod);
    let date = options.date;
    if (date === 'none' || options.credentialPeriod === 'none') date = undefined;
    else if (date === 'today' || (!date && period)) date = credentialDate(options.timezone || keys.timezone, period);
    else if (date && !/^\d{4}-\d{2}(-\d{2})?$/.test(date)) throw new Error('日期应为 YYYY-MM、YYYY-MM-DD、today 或 none。');

    let expiresAt;
    if (options.expiresAt) {
      expiresAt = /^\d+$/.test(options.expiresAt) ? Number(options.expiresAt) : Date.parse(options.expiresAt);
      if (!Number.isFinite(expiresAt)) throw new Error('到期时间无效。');
    }
    return signCredential({ subject, key, password, date, expiresAt }, keys.privateKey);
  }

  static async inspect(token: string, publicKey?: string) {
    const { payload, valid } = await parseCredential(token, publicKey ? await readPublicKeyFile(publicKey) : undefined);
    const { subject, key, date, expiresAt } = payload;
    return { payload: { subject, key, date, expiresAt, password: '[已隐藏]' }, valid };
  }
}
