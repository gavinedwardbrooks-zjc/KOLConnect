# KOLConnect

KOLConnect 是一款面向海外达人营销团队的本地桌面工作台，帮助你集中管理达人资料、Campaign、邮件跟进、Agency 关系和跨平台公开数据。

数据默认保存在你的电脑上。只有在你主动配置飞书、Google Sheets 或邮箱等外部服务后，KOLConnect 才会连接对应服务。

## 主要功能

### 达人管理

- 集中管理达人及其 TikTok、Instagram、YouTube 账号。
- 搜索、筛选、归档、恢复和合并重复达人。
- 保存公开邮箱、账号数据、合作记录和备注。
- 达人详情中的内容分析按社媒账号分别保存。在“社媒账号”中切换账号后，“概览”“内容表现”“历史趋势”会显示该账号自己的资料、指标、近期视频和快照；某个账号没有数据时不会借用其他平台账号的数据，缺失的指标也不会显示为 0。
- 按需导出所选达人数据。

### Campaign 管理

- 创建 Campaign 并添加合作达人。
- 记录报价、币种、计划发布日期和实际发布内容。
- 跟踪 Brief、草稿、待发布、已完成等合作阶段。
- 汇总内容表现、成本和需要处理的事项。
- 在 Campaign 详情的“表现”中查看 CPM，可在近 12 小时、近 24 小时、近 3 天之间切换。CPM 按确认成本和可信播放计算，多币种不做自动换算。

### 邮件与跟进

- 通过标准 IMAP 同步收件箱和已发送邮件。
- 将邮件与已有达人账号进行匹配。
- 查看待回复、等待达人回复、稍后处理和停止跟进等状态。
- 邮件事实保存在本地，方便持续跟进。
- 在“邮件工作区”中使用邮件模板撰写草稿，也可以在你确认后让 AI 生成草稿候选。发送前需要先点击“生成最终预览”，勾选确认，再点击“确认并发送”，之后才会通过 SMTP 发出。KOLConnect 不会自动发送邮件。
- 网易邮箱（163、126 等）：用户名填写完整邮箱地址，密码填写邮箱的客户端授权码；163 邮箱使用 `imap.163.com:993` 和 `smtp.163.com:465`。连接网易邮箱时，KOLConnect 会在登录后、打开收件箱前按网易的要求发送客户端标识（IMAP ID）；Gmail 等其他邮箱不受影响。

### Agency 管理

- 管理 Agency、联系人和旗下达人。
- 维护机构资料、联系方式、负责人和合作状态。
- 将达人、Agency 与联系人关系集中到同一工作流中。

### AI 辅助

- 在“设置”中配置你自己的 AI 服务商、API Key 和模型（BYOK），可选 Grok、Claude、GPT、Gemini、DeepSeek、阿里云百炼 / 通义千问或自定义服务商。
- 达人详情中的“AI 合作判断”只有在你点击后才会调用所选服务商；判断结果不会修改达人、Campaign 等业务状态。
- AI 可以辅助生成邮件草稿候选。AI 不会自动发送邮件，也不会自动合并达人。
- “测试连接”只使用已保存的 AI 配置，测试会向服务商发送一个最小请求，可能产生少量费用。AI 调用费用由你选择的服务商收取。

### 飞书集成

- 在你手动操作时，将本机的达人和达人账号创建或更新到飞书多维表格。同步方向是本机到飞书；飞书中的修改不会写回本机，同步也不会删除飞书记录。
- 同步会按本机数据维护达人与账号的关联，本机已不再对应的关联可能会从飞书的关系字段中移除。
- 同步前可先验证连接，并使用“先预览再同步”查看将要新增、更新或移除的内容。
- 出错时界面会尽量显示飞书返回的错误码（例如 91402 表示找不到对应的 Base），便于排查。
- 可选启用飞书聊天助手。

首次配置请阅读 [飞书设置指南](docs/feishu_setup.md)。

### 浏览器采集与 Chrome 扩展

- 在 Instagram、YouTube 和 TikTok 达人页面查看公开资料并添加或更新账号。
- 支持 Instagram Reels 和 YouTube Shorts 的可用公开指标。
- 可将新平台账号明确关联到已有 Creator，减少重复记录。

Chrome 扩展需要与正在运行的 KOLConnect 桌面应用配合使用。

## 下载与安装

请前往 [KOLConnect v2.0.2 Releases](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/tag/v2.0.2) 下载与你设备匹配的文件。

> v2.0.2 Release 中的安装文件已于 2026-12-08 原地更新，版本号仍为 2.0.2。如果你之前下载过 v2.0.2，请重新下载，或用下方的 SHA256 校验文件确认手上的文件是否为更新后的版本。
>
> **平台说明：** 本次 v2.0.2 仍提供 Intel Mac 安装包。**以后**正式发布将只保留 Windows 版和 Mac Apple Silicon（M 系列芯片）版，不再出新的 Intel 包；Windows 与 Mac（Apple Silicon）都会继续正常更新。

| 文件 | 用途 |
| --- | --- |
| [`KOLConnect_v2.0.2_Windows_x64.zip`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_Windows_x64.zip) | Windows x64 桌面应用 |
| [`KOLConnect_v2.0.2_macOS_arm64.dmg`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_macOS_arm64.dmg) | Apple Silicon Mac 桌面应用（M1/M2/M3/M4 等） |
| [`KOLConnect_v2.0.2_macOS_x64.dmg`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_macOS_x64.dmg) | Intel Mac 桌面应用 |
| [`KOLConnect_Chrome_Extension_v2.0.2.zip`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_Chrome_Extension_v2.0.2.zip) | Chrome 扩展（扩展版本为 2.0.2） |
| [`KOLConnect_v2.0.2_SHA256SUMS.txt`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_SHA256SUMS.txt) | 以上文件的 SHA256 校验值 |

### Windows x64

下载：[`KOLConnect_v2.0.2_Windows_x64.zip`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_Windows_x64.zip)

1. 完整解压 ZIP，不要直接在压缩包内运行。
2. 保持 `KOLConnect_v2.0.2.exe` 与同目录的 `_internal` 文件夹在一起，不要只移动 EXE。
3. 双击 `KOLConnect_v2.0.2.exe` 启动。

Windows 安装包尚未进行代码签名。首次启动时，Windows 可能显示 SmartScreen 提示；请确认文件来自本项目的正式 Release 后再继续。

### 升级、卸载与数据位置

KOLConnect 的业务数据和设置保存在当前用户的数据目录中：

- Windows：`%APPDATA%\KOLConnect`（例如 `C:\Users\<用户名>\AppData\Roaming\KOLConnect`）
- macOS：`~/Library/Application Support/KOLConnect/`

- 升级时用新安装包替换旧的程序文件即可，卸载或覆盖安装都不会主动删除上述数据目录。升级前建议先备份数据目录。
- 从早期 Excel 数据版本升级时，请在“设置”中按“本地数据存储升级”提示完成备份、校验和人工确认；程序不会在发现旧数据时静默创建空数据库。
- SQLite 成为当前数据源后，请继续使用当前或更高版本。降级到不支持 SQLite 的旧版本不受支持；旧版无法读取当前数据库，并可能继续修改历史 Excel 副本。
- 遇到迁移中断时不要删除数据目录。重新打开当前版本，在迁移卡中执行恢复或重新检查；原 Excel 和迁移备份会保留。

### macOS Apple Silicon（M 系列）

适用于 M1、M2、M3、M4 等 Apple Silicon Mac，系统要求为 **macOS 14 或更高版本**。

下载：[`KOLConnect_v2.0.2_macOS_arm64.dmg`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_macOS_arm64.dmg)

打开 DMG，将 `KOLConnect.app` 拖入 `/Applications` 后再启动。

### macOS Intel

适用于 Intel 处理器 Mac，系统要求为 **macOS 14 或更高版本**。

下载：[`KOLConnect_v2.0.2_macOS_x64.dmg`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_v2.0.2_macOS_x64.dmg)

打开 DMG，将 `KOLConnect.app` 拖入 `/Applications` 后再启动。

> **以后说明：** 后续正式发布将不再提供新的 Intel Mac 安装包；本次 v2.0.2 仍可下载使用。Windows 与 Mac Apple Silicon 会继续更新。

### macOS 首次启动

当前 macOS 应用使用 ad-hoc 签名，尚未经过 Apple 公证。Gatekeeper 可能会阻止首次启动。

先将应用拖入 `/Applications`，确认文件来自本项目的正式 Release，然后打开“终端”并运行：

```bash
xattr -dr com.apple.quarantine /Applications/KOLConnect.app
open /Applications/KOLConnect.app
```

第一条命令用于移除下载文件的隔离标记，正常情况下不会显示输出；第二条命令用于启动应用。未来完成 Developer ID 签名和 Apple 公证后，将不再需要此操作。

### Chrome 扩展

下载：[`KOLConnect_Chrome_Extension_v2.0.2.zip`](https://github.com/gavinedwardbrooks-zjc/KOLConnect/releases/download/v2.0.2/KOLConnect_Chrome_Extension_v2.0.2.zip)

扩展版本号为 2.0.2，与 v2.0.2 桌面应用配套使用。请从 v2.0.2 Release 下载。

1. 解压 ZIP。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 开启“开发者模式”。
4. 选择“加载已解压的扩展程序”，并选择解压后的扩展目录。
5. 先启动 KOLConnect 桌面应用，再打开支持的达人主页。

## 快速开始

1. 启动 KOLConnect。
2. 在“达人库”中手动添加达人，或使用任务导入公开主页链接。
3. 创建 Campaign，并将达人加入合作流程。
4. 如需页面采集，安装 Chrome 扩展并保持桌面应用运行。
5. 如需邮箱、飞书或 Google Sheets，同步前先在“设置”中完成对应配置。

## 开源与自行开发

KOLConnect 是开源项目，源代码就在这个 GitHub 仓库中。你可以下载、Fork 或 Clone 项目，并使用能够读取本地项目文件夹的 AI 编程助手，在自己的电脑上继续开发。

正式 Release 安装包是日常使用的方式；Git 仓库或源码压缩包用于开发和修改，不建议用源码启动来做日常使用或产品演示。

项目使用 MIT License。修改和运行开发版本产生的结果由使用者自行负责；开始前请先备份本地数据，并将正式安装包与开发版本分开保存。

第一次接触源码，请阅读 [用 AI 继续开发 KOLConnect](docs/AI_LOCAL_DEVELOPMENT_GUIDE_ZH.md)。

## 数据与隐私

- KOLConnect 采用本地优先设计，主要业务数据保存在你的电脑上。
- 邮箱密码或授权码使用操作系统提供的安全凭据存储能力。
- 飞书、Google Sheets 和邮箱同步均为可选功能，未配置时不会连接这些服务。
- 请勿在 Issue、截图或聊天中公开密码、授权码、Token、Cookie 或其他敏感信息。

## 当前限制

- TikTok 页面分析可用，但 `TikTok Passive Capture V2` 尚不是正式生产功能，部分近期内容指标可能无法获取。
- 应用内不能自动拉取已发布内容的播放量，请使用 Chrome 扩展采集，或手动录入。
- 不支持 Outlook / Microsoft 365 邮箱，后续也不计划支持。
- 暂不提供自动实时汇率；汇率需要手动维护。
- 邮件只能在生成最终发送预览并由你明确确认后发送，KOLConnect 不会自动发送邮件。SMTP 服务器接受邮件不代表对方一定收到。
- Windows 安装包尚未进行代码签名，macOS 应用尚未经过 Apple 公证，首次启动可能需要按上方说明处理系统提示。
- 平台公开页面、登录状态或访问限制可能导致部分资料和内容指标缺失；KOLConnect 不会猜测或伪造缺失数据。

## 获取帮助

- 外部服务配置总指南：[docs/EXTERNAL_SYNC_SETUP_GUIDE_ZH.md](docs/EXTERNAL_SYNC_SETUP_GUIDE_ZH.md)
- 飞书设置：[docs/feishu_setup.md](docs/feishu_setup.md)
- 邮箱设置：[docs/mail_setup.md](docs/mail_setup.md)
- Google Sheets 设置：[docs/google_sheets_setup.md](docs/google_sheets_setup.md)
- 用 AI 继续开发 KOLConnect：[docs/AI_LOCAL_DEVELOPMENT_GUIDE_ZH.md](docs/AI_LOCAL_DEVELOPMENT_GUIDE_ZH.md)
- 问题反馈：[GitHub Issues](https://github.com/gavinedwardbrooks-zjc/KOLConnect/issues)

提交问题时，请描述操作步骤和错误提示，但不要附带密码、Token、Cookie 或个人数据。

## 许可证

KOLConnect 使用 [MIT License](LICENSE) 授权。
