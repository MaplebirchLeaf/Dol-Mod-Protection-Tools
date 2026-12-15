import { CANCEL_SYMBOL, confirm, intro, isCancel, log, note, outro, password, select, text } from '@clack/prompts';
import { Tools, type Action, type Options } from './tools';

export class Menu {
  private keys = 'keys.json';
  private auth = 'auth.json';
  private credential = 'credential.txt';
  private input = '';

  async start(title: string, first?: Action) {
    intro(`秋枫白桦  /  ${title}`);
    log.info('↑ ↓ 选择   Enter 确认   Esc 返回');
    while (true) {
      const action =
        first ??
        (await select<Action | 'exit'>({
          message: '要做什么？',
          showInstructions: false,
          options: [
            { value: 'modpack', label: '打包模组', hint: 'ZIP → .modpack' },
            { value: 'inject', label: '生成测试包', hint: 'ZIP + 检查报告' },
            { value: 'keygen', label: '创建密钥', hint: '作者密钥与公开配置' },
            { value: 'issue', label: '签发凭证', hint: '沿用原密码与刷新周期' },
            { value: 'parse', label: '查看凭证', hint: '隐藏密码，可验证签名' },
            { value: 'exit', label: '退出' }
          ]
        }));
      if (isCancel(action) || action === 'exit') break;
      first = undefined;
      try {
        const options = await this.configure(action);
        const job = new Tools(options);
        const info = await job.run(action);
        if (info) {
          const { subject, key, date, expiresAt } = info.payload;
          const lines = [`模组    ${subject}`, `授权    ${key}`, `日期    ${date || '未绑定'}`];
          if (expiresAt !== undefined) lines.push(`到期    ${new Date(expiresAt).toLocaleString()}`);
          note(lines.join('\n'), '凭证信息');
          if (info.valid === undefined) log.info('未验证签名');
          else if (info.valid) log.success('签名有效');
          else log.error('签名无效');
          continue;
        }
        if (job.conflicts.length) {
          log.warn(`以下文件已存在，覆盖密钥可能导致旧包无法续签\n${job.conflicts.join('\n')}`);
          if (!this.answer(await confirm({ active: '是', inactive: '否', message: '确认覆盖？', initialValue: false }))) continue;
        }
        await job.save(true);
        if (options.input) this.input = options.input;
        if (options.auth) this.auth = options.auth;
        if (options.credentialFile) this.credential = options.credentialFile;
        if (options.keys) this.keys = options.keys;
        if (action === 'keygen') {
          this.keys = options.out!;
          this.auth = options.authOut!;
        }
        if (action === 'issue') {
          this.credential = options.out!;
        }
        if (options.keysOut && job.files.has(options.keysOut)) {
          this.keys = options.keysOut;
          this.credential = options.credentialOut!;
        }
        note([...job.files.keys()].join('\n'), '已写入');
        if (job.files.has(this.keys)) log.warn('请单独备份作者密钥，切勿随包分发。');
      } catch (error) {
        if (isCancel(error)) log.info('已返回菜单');
        else log.error(error instanceof Error ? error.message : String(error));
      }
    }
    outro('已退出');
  }

  private answer<T>(value: T | typeof CANCEL_SYMBOL): T {
    if (isCancel(value)) throw CANCEL_SYMBOL;
    return value;
  }

  private async field(message: string, fallback?: string) {
    const value = this.answer(
      await text({
        message,
        placeholder: fallback,
        defaultValue: fallback,
        validate: value => (!fallback && !value?.trim() ? '请填写此项' : undefined)
      })
    );
    return value.trim().replace(/^(['"])(.*)\1$/, '$2');
  }

  private async policy(): Promise<Options> {
    const key = await this.field('授权 key', 'main');
    const credentialPeriod = this.answer(
      await select({
        message: '凭证刷新周期',
        showInstructions: false,
        options: [
          { value: 'none', label: '不限日期' },
          { value: 'day', label: '按日' },
          { value: 'month', label: '按月' }
        ]
      })
    );
    const timezone = credentialPeriod === 'none' ? undefined : await this.field('时区', Intl.DateTimeFormat().resolvedOptions().timeZone);
    return { key, credentialPeriod, timezone };
  }

  private async configure(action: Action): Promise<Options> {
    if (action === 'keygen') {
      const name = await this.field('模组标识，与 boot.json 的 name 一致');
      const policy = await this.policy();
      const secret = this.answer(await password({ message: '加密密码，留空随机生成' }));
      const out = await this.field('作者密钥路径', this.keys);
      const authOut = await this.field('公开配置路径', this.auth);
      return { name, ...policy, password: secret || undefined, out, authOut };
    }
    if (action === 'issue') {
      const keys = await this.field('作者密钥文件', this.keys);
      const date = await this.field('凭证日期，回车沿用密钥配置，或填写 YYYY-MM-DD / YYYY-MM', '自动');
      const out = await this.field('凭证输出路径', this.credential);
      return { keys, date: date === '自动' ? undefined : date, out };
    }
    if (action === 'parse') {
      const credentialFile = await this.field('凭证文件', this.credential);
      const verify = this.answer(await confirm({ active: '是', inactive: '否', message: '验证签名？' }));
      const publicKey = verify ? await this.field('公开配置或作者密钥文件', this.keys) : undefined;
      return { credentialFile, publicKey };
    }

    const input = await this.field('原始模组 ZIP 路径', this.input);
    const base = input.replace(/\.zip$/i, '');
    const mode = this.answer(
      await select({
        message: '如何授权？',
        showInstructions: false,
        options: [
          { value: 'new', label: '首次打包', hint: '创建密钥并签发凭证' },
          { value: 'keys', label: '沿用作者密钥', hint: '更新模组，保留原密码' },
          { value: 'auth', label: '已有配置和凭证', hint: '从 ZIP 或外部读取 auth.json' },
          { value: 'embedded', label: '无需凭证', hint: '密码随包分发，任何人都能打开' }
        ]
      })
    );
    const opts: Options = { input };
    if (mode === 'new') {
      Object.assign(opts, await this.policy());
      opts.autoAuth = true;
      opts.keysOut = await this.field('作者密钥路径', `${base}.keys.json`);
      opts.credentialOut = await this.field('凭证输出路径', `${base}.credential.txt`);
    } else if (mode === 'keys') {
      opts.keys = await this.field('作者密钥文件', this.keys);
    } else if (mode === 'auth') {
      const internal = this.answer(await confirm({ active: '是', inactive: '否', message: '配置已在 ZIP 内？', initialValue: false }));
      if (!internal) opts.auth = await this.field('外部授权配置', this.auth);
      opts.credentialFile = await this.field('凭证文件', this.credential);
    } else {
      opts.noCredentialPassword = true;
      opts.encryptionPassword = this.answer(await password({ message: '内嵌密码，留空随机生成' })) || undefined;
    }
    if (action === 'inject') {
      opts.out = await this.field('测试 ZIP 路径', `${base}.injected.zip`);
      opts.report = await this.field('报告路径', `${base}.inject-report.json`);
    } else {
      opts.out = await this.field('模组输出路径', `${base}.modpack`);
      if (this.answer(await confirm({ active: '是', inactive: '否', message: '同时输出测试 ZIP？', initialValue: false }))) opts.zipOut = await this.field('测试 ZIP 路径', `${base}.injected.zip`);
    }
    return opts;
  }
}
