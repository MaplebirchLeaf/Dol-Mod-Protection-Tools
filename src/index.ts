#!/usr/bin/env bun

import { parseArgs } from 'node:util';
import { version } from '../package.json';
import { Tools, type Action, type Options } from './tools';

const title = `DoL Mod Protection Tools v${version}`;
const help = `${title}

  bun start                                       进入交互菜单
  bun run keygen --name MyMod --out keys.json --auth-out auth.json
  bun run credential issue --keys keys.json --out credential.txt
  bun run credential parse --credential-file credential.txt [--public-key auth.json]
  bun run modpack mod.zip --auto-auth [--zip-out test.zip]
  bun run inject mod.zip --auth auth.json --credential-file credential.txt

  --credential-period none|day|month   刷新周期，默认不限制日期
  --timezone Asia/Shanghai             指定时区，默认 UTC
  --no-credential-password             密码随包分发，无需凭证
  --out 路径                           指定主输出
  --force                              确认覆盖已有文件，包括密钥
  --version                            显示工具版本
  --help                               更多参数见 README.md`;

const actions: Action[] = ['keygen', 'issue', 'parse', 'inject', 'modpack'];
const strings = [
  'input',
  'out',
  'key',
  'name',
  'subject',
  'password',
  'credential-period',
  'period',
  'timezone',
  'keys',
  'private-key',
  'date',
  'expires-at',
  'credential',
  'credential-file',
  'public-key',
  'auth',
  'auth-file',
  'auth-out',
  'inject-file',
  'zip-out',
  'keys-out',
  'credential-out',
  'report',
  'chunk-size',
  'encryption-password',
  'maplebirch-version'
] as const;

try {
  const args = Bun.argv.slice(2);
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...(Object.fromEntries(strings.map(key => [key, { type: 'string' }])) as Record<(typeof strings)[number], { type: 'string' }>),
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean' },
      force: { type: 'boolean' },
      'auto-auth': { type: 'boolean' },
      'no-credential-password': { type: 'boolean' }
    }
  });
  const command = positionals.shift();
  const task = command === 'credential' ? positionals.shift() : command;
  const action = actions.find(item => item === task);
  if (values.version) {
    console.log(version);
  } else if (values.help || task === 'help') {
    console.log(help);
  } else if (args.length === 0 || (args.length === 1 && (command === 'credential' || action))) {
    if (process.stdin.isTTY && process.stdout.isTTY) {
      const { Menu } = await import('./menu');
      await new Menu().start(title, command === 'credential' ? 'issue' : action);
    } else console.log(help);
  } else {
    if (!action || (command === 'credential' && action !== 'issue' && action !== 'parse')) throw new Error('未知命令，请运行 bun start --help。');
    const opts: Options = Object.fromEntries(Object.entries(values).map(([key, value]) => [key.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), value]));
    opts.keys ??= values['private-key'];
    opts.credentialPeriod ??= values.period;
    if (values['chunk-size'] !== undefined) opts.chunkSize = Number(values['chunk-size']);
    if (action === 'parse' && !opts.credential) opts.credential = positionals.shift();
    if ((action === 'modpack' || action === 'inject') && !opts.input) opts.input = positionals.shift();
    if (positionals.length) throw new Error('多余的位置参数，请检查路径是否已加引号。');

    const job = new Tools(opts);
    const info = await job.run(action);
    await job.save(values.force);
    if (info && !opts.out) console.log(JSON.stringify(info, null, 2));
    if (info?.valid === false) process.exitCode = 1;
    for (const path of job.files.keys()) console.log(`已写入 · ${path}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
