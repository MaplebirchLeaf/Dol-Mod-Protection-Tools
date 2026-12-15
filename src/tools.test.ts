import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import AdmZip from 'adm-zip';
import { Credentials } from './credential';
import { parseCredential } from './crypto';
import { Protection } from './inject';
import { Tools } from './tools';

const dir = mkdtempSync(join(tmpdir(), 'dol tools '));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const input = join(dir, '示例.zip');
const zip = new AdmZip();
zip.addFile('boot.json', Buffer.from(JSON.stringify({ name: 'Probe', version: '1.0.0', dependenceInfo: [{ modName: 'maplebirch', version: '>=5.0.0' }] })));
zip.addFile('文本/说明.txt', randomBytes(144000));
zip.writeZip(input);

test('续签保留原密码、时区和周期，查看凭证时隐藏密码', async () => {
  const { keys, auth } = await Credentials.create({ name: 'Probe', key: 'demo', credentialPeriod: 'month', timezone: 'Asia/Shanghai' });
  const path = join(dir, 'auth.json');
  await Bun.write(path, JSON.stringify(auth));
  expect(auth).not.toHaveProperty('password');
  expect(auth).not.toHaveProperty('privateKey');
  expect(auth.date).toEqual({ period: 'month', timezone: 'Asia/Shanghai' });
  const token = await Credentials.issue(keys);
  const info = await Credentials.inspect(token, path);
  expect(info.valid).toBe(true);
  expect(info.payload.date).toMatch(/^\d{4}-\d{2}$/);
  expect(JSON.stringify(info)).not.toContain(keys.password);
  expect((await parseCredential(token)).payload.password).toBe(keys.password);
  const other = await Credentials.create({ name: 'Probe', key: 'demo' });
  expect((await parseCredential(token, other.auth.publicKey)).valid).toBe(false);
  await expect(Protection.pack({ input, auth: path, credential: await Credentials.issue(other.keys) })).rejects.toThrow('签名无效');
});

test('正式包和测试 ZIP 共用分片，保留原依赖，校验和匹配', async () => {
  const { pack, generated, report } = await Protection.pack({ input, autoAuth: true, chunkSize: 65536, key: 'release' });
  expect(generated?.keys.key).toBe('release');
  expect(report.boot.dependenceInfoPatched).toBe(false);
  const shell = new AdmZip(pack.zip());
  const boot = JSON.parse(shell.readAsText('boot.json'));
  expect(boot.dependenceInfo).toEqual([{ modName: 'maplebirch', version: '>=5.0.0' }]);
  expect(boot.additionBinaryFile).toHaveLength(3);
  expect(shell.getEntry('auth.json')).toBeNull();
  expect(shell.readAsText(boot.scriptFileList_earlyload[0])).not.toContain(generated!.keys.password);
  const binary = pack.build();
  expect(binary.subarray(0, 16).toString()).toBe('JeremieModLoader');
  expect(binary.readBigUInt64LE(binary.length - 8)).toBe(Bun.hash.xxHash64(binary.subarray(0, -8)));
  const start = Number(binary.readBigUInt64LE(80));
  expect(binary.subarray(start, start + shell.readFile('boot.json')!.length)).toEqual(shell.readFile('boot.json')!);
  for (const path of boot.additionBinaryFile) expect(binary.includes(shell.readFile(path)!)).toBe(true);
});

test('内嵌密码模式不创建多余密钥', async () => {
  const job = new Tools({ input, noCredentialPassword: true, autoAuth: true });
  await job.run('inject');
  expect(job.files.size).toBe(2);
  expect([...job.files.keys()].some(name => name.endsWith('.keys.json'))).toBe(false);
});

test('一项输出冲突时整批停止，强制模式也不能覆盖输入', async () => {
  const out = join(dir, 'new.keys.json');
  const authOut = join(dir, 'exists.json');
  await Bun.write(authOut, 'keep');
  const job = new Tools({ name: 'Probe', out, authOut });
  await job.run('keygen');
  await expect(job.save()).rejects.toThrow('已存在');
  expect(await Bun.file(out).exists()).toBe(false);
  expect(await Bun.file(authOut).text()).toBe('keep');
  await expect(new Tools({ input, out: input, noCredentialPassword: true }).run('modpack')).rejects.toThrow('路径重复');
});

test('命令行可以用原密钥更新同一模组，不覆盖原凭证', () => {
  const run = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, 'index.ts'), ...args], { cwd: dir });
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    return result.stdout.toString();
  };
  run('modpack', input, '--auto-auth', '--credential-period', 'day');
  run('inject', input, '--keys', '示例.keys.json');
  run('credential', 'issue', '--keys', '示例.keys.json', '--out', 'new.txt');
  const info = JSON.parse(run('credential', 'parse', '--credential-file', 'new.txt', '--public-key', '示例.keys.json'));
  expect(info.valid).toBe(true);
  expect(info.payload.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
