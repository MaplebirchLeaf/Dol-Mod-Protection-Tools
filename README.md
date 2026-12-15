# DoL Mod Protection Tools

[秋枫白桦框架](https://github.com/MaplebirchLeaf/SCML-DOL-maplebirchFramework)的模组打包工具。作者在终端里创建密钥、签发凭证，把带有 `boot.json` 的模组 ZIP 转成 `.modpack`。玩家使用 ModLoader 和启用了 `CredentialVault` 的框架加载模组。

[首次打包](#首次打包) · [更新与续签](#更新与续签) · [命令行](#命令行) · [授权配置](#授权配置) · [更新日志](CHANGELOG.md)

## 启动

安装 [Bun](https://bun.sh/) 后，在仓库目录运行以下命令。当前验证版本为 Bun 1.4.5。

```sh
bun install --frozen-lockfile
bun start
```

用 ↑ ↓ 选择操作，Enter 确认。Esc 返回主菜单，在主菜单按 Esc 退出。一次会话里会记住刚用过的文件路径。每次运行只需执行 `bun start`，依赖变动后再安装一次。

## 首次打包

假设你要发布 `MyMod.zip`。打开压缩包，确认第一层能看到 `boot.json`，其中 `name` 是 `MyMod`。

1. 选 **打包模组**，填入原始 ZIP 路径。
2. 选 **首次打包**。授权 key 可保留 `main`。如果不希望玩家每月或每天更换凭证，选择 **不限日期**。
3. 确认输出路径。想先在本地测试，可以同时输出测试 ZIP。
4. 用 ModLoader 加载正式包或测试 ZIP，看到框架的授权窗口后粘贴凭证。两份包的模组名相同，每次只启用一个。

| 文件                   | 交给谁         | 用途                         |
| ---------------------- | -------------- | ---------------------------- |
| `MyMod.modpack`        | 玩家           | 正式包                       |
| `MyMod.credential.txt` | 获得授权的玩家 | 首次加载或刷新时输入         |
| `MyMod.keys.json`      | 仅作者         | 更新模组、续签、恢复公开配置 |
| `MyMod.injected.zip`   | 测试者         | 同一批分片生成的测试包       |

> [!WARNING]
> 作者密钥包含私钥和模组密码。请把它备份到模组源码目录之外，别放进原始 ZIP。签名只校验内容是否被改动，持有人能从凭证读取密码。请选择独立的随机密码。

> [!NOTE]
> **无需凭证** 会把密码写进随包分发的加载脚本，任何拿到包的人都能打开。此模式仍需要框架的加载服务，且不会生成作者密钥或凭证。

## 更新与续签

- **发布新版**　选 **打包模组 → 沿用作者密钥**，输入新版原始 ZIP 和保留的 `MyMod.keys.json`。模组标识、授权 key 和密码不变时，仍在有效期内的凭证可以继续使用。
- **到了下个月**　选 **签发凭证**，指定原密钥文件，日期留在“自动”。工具按密钥中记录的周期和时区签发，只需分发新凭证。
- **核对凭证**　选 **查看凭证**，提供凭证文件和对应的 `auth.json` 或密钥文件。工具会隐藏密码。签名有效仅代表签名与公钥匹配，游戏加载时还会检查模组标识、日期和到期时间。
- **已有自定义弹窗**　选 **已有配置和凭证**，读取 ZIP 中的 `auth.json` 或指定外部文件。更新版本时也要保留该配置。

> [!IMPORTANT]
> 不要用“首次打包”更新旧包。重新生成密钥会使旧凭证无法打开新包。遇到同名文件时，菜单默认取消覆盖。

## 命令行

脚本和菜单共用打包与签发逻辑。没有交互终端且没有传入参数时，工具会打印帮助。运行 `bun start --help` 可以查看常用命令。

### 创建并更新

```sh
# 首次打包，按上海时间每月刷新，同时输出一份测试 ZIP
bun run modpack MyMod.zip --auto-auth --credential-period month --timezone Asia/Shanghai --zip-out MyMod.injected.zip

# 用原密钥给新版本打包，原始 ZIP 的 boot.json.name 保持不变
bun run modpack MyMod-v2.zip --keys MyMod.keys.json

# 续签并使用本地公钥验签
bun run credential issue --keys MyMod.keys.json --out next.credential.txt
bun run credential parse --credential-file next.credential.txt --public-key MyMod.keys.json
```

### 分开管理公开配置和密钥

```sh
bun run keygen --name MyMod --key main --out keys.json --auth-out auth.json
bun run credential issue --keys keys.json --out credential.txt
bun run modpack MyMod.zip --auth auth.json --credential-file credential.txt
```

### 仅生成测试 ZIP 和报告

```sh
# 用已有凭证打包，配置来自 ZIP 内的 auth.json
bun run inject MyMod.zip --credential-file credential.txt

# 或者生成无需凭证的测试包，指定另外的输出路径
bun run inject MyMod.zip --no-credential-password --out local.injected.zip --report local.inject-report.json
```

### 常用参数

| 参数                                    | 用途                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `--input`、`--out`                      | 输入 ZIP 也可用位置参数。主输出默认与输入同目录，文件名根据输入推导。                                                    |
| `--auto-auth`                           | 缺少授权配置时创建密钥与凭证。已有配置须配合对应的密钥或凭证。                                                           |
| `--keys-out`、`--credential-out`        | 指定首次打包生成的作者密钥与凭证路径。                                                                                   |
| `--keys`                                | 打包或续签时复用作者密钥。独立签发默认读取 `keys.json`。                                                                 |
| `--name`、`--subject`、`--key`          | 指定显示名称、凭证绑定标识和授权 key。模组本身的名字始终取自 `boot.json.name`。                                          |
| `--credential-period`、`--timezone`     | 周期取 `none`、`day` 或 `month`。命令行新建时默认为 `none`，指定周期后默认时区为 UTC。                                   |
| `--date`、`--expires-at`                | 指定凭证日期或到期时间。日期支持 `today`、`none`、`YYYY-MM-DD` 和 `YYYY-MM`。到期时间可用带时区的 ISO 时间或毫秒时间戳。 |
| `--auth`、`--auth-file`                 | 前者是外部公开配置路径，后者是 ZIP 内路径，默认从框架插件配置或根目录 `auth.json` 读取。                                 |
| `--public-key`                          | 查看凭证时用于验签。打包时可配合 `--key` 提供公钥。                                                                      |
| `--credential-file`                     | 从文件读取凭证，避免凭证进入命令历史。                                                                                   |
| `--zip-out`、`--report`                 | `modpack` 可额外写测试 ZIP。`inject` 可指定报告路径。                                                                    |
| `--chunk-size`                          | 分片字节数，默认 786432，至少 65536。                                                                                    |
| `--inject-file`、`--maplebirch-version` | 指定加载脚本在包内的路径，以及缺少框架依赖版本时填入的版本范围。                                                         |
| `--force`                               | 允许覆盖已有输出，包括密钥。请先备份。输入路径和输出路径不能重复。                                                       |

## 授权配置

`auth.json` 只包含公开验证信息。手写配置时，最少提供 `key` 和 `publicKey`。建议先用 `keygen --auth-out auth.json` 生成，再按需要调整提示文字。

```json
{
  "key": "main",
  "subject": "MyMod",
  "name": "My Mod",
  "publicKey": "BASE64_SPKI_PUBLIC_KEY",
  "prompt": {
    "title": "模组授权",
    "label": "My Mod 凭证",
    "placeholder": "粘贴凭证",
    "hint": "请使用作者提供的当月凭证。"
  },
  "date": {
    "period": "month",
    "timezone": "Asia/Shanghai",
    "graceDays": 0
  }
}
```

`publicKey` 支持 Base64 编码的 SPKI 公钥和 WebCrypto JWK 公钥。省略 `subject` 时框架会使用模组名。`prompt` 可分别设置标题、输入框标签、占位文字和提示。

配置 `date` 后，凭证必须带有相应日期。`day` 使用 `YYYY-MM-DD`，`month` 使用 `YYYY-MM`。`graceDays` 表示框架允许的前后宽限天数。示例中的月凭证需要用相同周期和时区签发。

## 开发检查

```sh
bun run verify
```

这条命令依次运行类型检查、静态检查、格式检查和测试。测试在系统临时目录创建示例，不使用作者的真实密钥。
