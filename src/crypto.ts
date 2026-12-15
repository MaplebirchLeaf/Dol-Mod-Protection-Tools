export const TOKEN_PREFIX = 'maplebirch-auth';

export type CredentialPeriod = 'day' | 'month';

export interface AuthPayload {
  subject: string;
  key: string;
  password: string;
  date?: string;
  expiresAt?: number;
}

export interface AuthConfig {
  key: string;
  subject?: string;
  name?: string;
  publicKey: JsonWebKey | string;
  prompt?: {
    title?: string;
    label?: string;
    placeholder?: string;
    hint?: string;
  };
  date?: {
    period?: CredentialPeriod;
    timezone?: string;
    graceDays?: number;
  };
}

export interface CredentialParts {
  payload: AuthPayload;
  valid?: boolean;
}

export async function generateKeyPair(): Promise<{
  publicKey: JsonWebKey;
  privateKey: JsonWebKey;
  publicKeySpki: string;
  privateKeyPkcs8: string;
}> {
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKey: await crypto.subtle.exportKey('jwk', keyPair.publicKey),
    privateKey: await crypto.subtle.exportKey('jwk', keyPair.privateKey),
    publicKeySpki: encodeBase64(new Uint8Array(await crypto.subtle.exportKey('spki', keyPair.publicKey))),
    privateKeyPkcs8: encodeBase64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)))
  };
}

export async function signCredential(payload: AuthPayload, privateKeyInput: JsonWebKey | string): Promise<string> {
  const privateKey =
    typeof privateKeyInput === 'string'
      ? await crypto.subtle.importKey('pkcs8', Buffer.from(privateKeyInput, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
      : await crypto.subtle.importKey('jwk', privateKeyInput, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);

  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, payloadBytes));
  return `${TOKEN_PREFIX}.${encodeBase64Url(payloadBytes)}.${encodeBase64Url(signature)}`;
}

export async function parseCredential(credential: string, publicKeyInput?: JsonWebKey | string): Promise<CredentialParts> {
  const [prefix, payloadPart, signaturePart, extraPart] = credential.trim().split('.');
  if (extraPart !== undefined || prefix !== TOKEN_PREFIX || !payloadPart || !signaturePart) throw new Error(`凭证格式无效，应为 ${TOKEN_PREFIX}.<payload>.<signature>`);
  const payloadBytes = Buffer.from(payloadPart, 'base64url');
  const signatureBytes = Buffer.from(signaturePart, 'base64url');
  let payload: AuthPayload;

  try {
    const raw = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<AuthPayload>;

    if (typeof raw.subject !== 'string' || !raw.subject || typeof raw.key !== 'string' || !raw.key || typeof raw.password !== 'string' || !raw.password) {
      throw new Error();
    }

    if (raw.date !== undefined && typeof raw.date !== 'string') {
      throw new Error();
    }

    if (raw.expiresAt !== undefined && (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt))) {
      throw new Error();
    }

    payload = {
      subject: raw.subject,
      key: raw.key,
      password: raw.password
    };

    if (raw.date) payload.date = raw.date;
    if (raw.expiresAt !== undefined) payload.expiresAt = raw.expiresAt;
  } catch {
    throw new Error('凭证 payload 格式无效');
  }

  const result: CredentialParts = { payload };

  if (publicKeyInput) {
    const publicKey =
      typeof publicKeyInput === 'string'
        ? await crypto.subtle.importKey('spki', Buffer.from(publicKeyInput, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
        : await crypto.subtle.importKey('jwk', publicKeyInput, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);

    result.valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signatureBytes, payloadBytes);
  }

  return result;
}

export function randomPassword(bytes = 24): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function credentialDate(timezone = 'UTC', period: CredentialPeriod = 'day'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const year = parts.find(part => part.type === 'year')?.value;
  const month = parts.find(part => part.type === 'month')?.value;
  if (period === 'month') return `${year}-${month}`;
  const day = parts.find(part => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function parseCredentialPeriod(value?: string): CredentialPeriod | undefined {
  if (!value || value === 'none') return undefined;
  if (value === 'day' || value === '日') return 'day';
  if (value === 'month' || value === '月') return 'month';
  throw new Error('凭证刷新周期必须是 none、day 或 month');
}

export async function readKeyFile(path: string): Promise<JsonWebKey | string> {
  const raw = (await Bun.file(path).text()).trim();
  try {
    return JSON.parse(raw) as JsonWebKey;
  } catch {
    return raw;
  }
}

interface KeyFile {
  publicKey?: JsonWebKey;
  publicKeySpki?: string;
}

export async function readPublicKeyFile(path: string): Promise<JsonWebKey | string> {
  const value = await readKeyFile(path);
  if (typeof value === 'string') return value;
  const file = value as KeyFile;
  const key = file.publicKey || file.publicKeySpki || value;
  if (typeof key !== 'string' && key.d) throw new Error('请提供公钥，不能使用私钥。');
  return key;
}

export function encodeBase64(value: Uint8Array): string {
  return Buffer.from(value).toString('base64');
}

function encodeBase64Url(value: Uint8Array): string {
  return Buffer.from(value).toString('base64url');
}
