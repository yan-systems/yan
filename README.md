<div align="center">

<img src="web/icon.svg" alt="一笔言" width="84" height="84">

<h1>言 · Yan</h1>

<strong>面向长程协作的个人智能体</strong>

[下载 Windows / macOS 便携包](https://github.com/yan-systems/yan/releases/latest) · [使用文档](docs/README.md) · [English](README.en.md)

</div>

言是一款运行在个人电脑上的通用智能体，将对话、浏览器与本地文件整合在同一工作空间，支持资料检索、数据分析、内容创作与软件开发。

日常**对谈**无需建立项目，文档与作品可直接保存至卷宗。为对话指定工作目录后，言即转入**执事**，保留已有的讨论，在原有项目中编辑文件、执行指令并验证结果。

**长程任务的进度与依据随项目保存。** 在同一工作目录下另开对话，言仍可依据原有的任务图继续工作。哪些结论已经成立、哪些前提发生了变化、哪些事项尚待定夺，均可在图中查阅。

<p align="center">
  <img src="assets/yan-home.png" alt="言的实际界面" width="100%">
</p>

## <img src="assets/readme/seal-core.svg" width="40" height="40" align="middle" alt=""> 长程协作

### [任务图与结论复核](docs/features.md#任务图与结论复核)

任务图以**结论**为基本单位。每项结论都有验收条件，可注明所依赖的前提与支持该结论的凭据。界面呈现的项目进度与模型接续工作时读取的任务状态，来自同一份记录。

任务进行期间，言核对已登记的文件、目录、指令输出与测试结果。发现凭据变化时，言将相关结论标为「待复核」，并沿依赖关系标出受影响的上层结论。

### [并行分工与异步协作](docs/features.md#并行分工与异步协作)

言可差遣多名帮手并行工作。帮手各有独立的上下文与执行记录，共用工作目录，遵循同一套项目约束。主模型可在执行期间调整分工，也可将后续工作交由原来的帮手继续处理。

等待期间无需持续调用模型。定时提醒、后台指令的执行结果与帮手的回报，均可触发后续作答。帮手也能独立等待后台任务，核验结果后再向主模型汇报。

### [执行约束与回退](docs/features.md#执行约束与回退)

**权限与审查**　对话可选「问而后行」「审而后行」或「径行」。在「审而后行」中启用独立审查后，审查模型依据用户原话、项目目标与约束评估规则标记的操作，不接收主模型的解释或工具输出。

**项目约束**　「守」规定特定操作的执行条件。例如，发布前须通过测试并取得用户批准。这类规则对主模型与帮手同样有效。

**检查点**　执事模式下，言在每次作答中首次执行可能产生改动的操作前记录工作目录的状态。用户可核对文件差异，确认恢复范围后退回至该检查点，无需 Git。

## <img src="assets/readme/seal-yan.svg" width="40" height="40" align="middle" alt=""> 对谈与创作

### [非线性对话](docs/features.md#非线性对话)

**旁注**依附于原文，沿用当时的上下文。围绕选段展开的追问与查证只保存在旁注中，不进入主线。**补言**则将新增信息送入正在进行的作答，允许用户中途调整任务方向。

修改旧问或重新生成答复时，原有问答及后续讨论一并保留为独立版本。长对话中，模型可依据撮要继续工作，原文仍按问答次序保留，供随时回阅。

### [共享工作空间](docs/features.md#共享工作空间)

「游目」将言操作的浏览器置于对话一侧。用户可随时接管浏览器，亦可圈点网页，将选中内容连同出处引入对话。

工作区支持文件预览、原稿编辑与改动对照。同一目录下切换对话时，目录树、文件页签与终端保留原状，改动记录则随对话切换。

### [交互作品与交付](docs/features.md#交互作品与交付)

交互图表与网页可直接嵌入答复。对于不依赖外部资源的作品，言可将源码和所用的内置图表库封装为独立的 HTML 文件。接收者无需安装言，离线亦可操作。

对话可导出为可编辑的 Markdown 文档，文中保留源码，并附有指向配套 HTML 文件的链接。

## [构建专用智能体](docs/features.md#构建专用智能体)

一套预设可指定工作要求、模型、指令权限、内置工具与外部服务。将预设与工作目录关联至对话分组，组内新建的对话便可沿用同一套配置。

个人记忆与项目记忆按适用范围分别保存。写作偏好可用于多段对话，译名约定、测试方法等项目资料则随目录保留。需要追溯某项决定时，言可检索旧谈，回查原始问答。

## <img src="assets/readme/seal-design.svg" width="40" height="40" align="middle" alt=""> 纸墨设计

以正文为主，旁注附于原文，成品列于答末。检索、差遣与文件改动依次记入行迹，作答结束后收为一行，展开即可逐项查阅。

纸色随四时微变。墨历一日一点，用量愈多，墨色愈深。

## <img src="assets/readme/seal-start.svg" width="40" height="40" align="middle" alt=""> 开始使用

[下载最新便携包](https://github.com/yan-systems/yan/releases/latest)，解压后即可启动。两份便携包均自带 Node.js。

| 平台 | 便携包 | 启动方式 |
| --- | --- | --- |
| Windows x64 | `yan-<版本>-win-x64.zip` | 双击 `言.exe` |
| macOS（Apple 芯片） | `yan-<版本>-mac-arm64.zip` | 双击 `start.command` |

**从源码运行**　安装 Node.js 22.2 或更高版本，在项目目录运行 `npm start`，无需 `npm install`。也可双击 `start.cmd`（Windows）或 `start.command`（macOS）。首次启动提示及其他运行方式见[启动与运行](docs/start.md)。

**模型与扩展**　浏览器打开 `http://127.0.0.1:8787` 后，在「设置 → 模型」中[接入模型](docs/models.md#接入模型)。支持硅基流动、OpenAI 兼容接口、Anthropic 与 ChatGPT 订阅，可按需配置 [MCP 服务](docs/mcp.md)与[技能](docs/skills.md)。

**[本机环境](docs/env.md)**　Windows 可按需下载数据处理、办公文档、图像、音视频与开发工具；macOS 使用本机已有的工具。

**[存储与迁移](docs/storage.md)**　对话、附件、卷宗与设置集中保存在本机，可迁移至其他目录。更新程序或更换浏览器后仍可沿用。发送给模型或外部工具的内容由相应服务处理。

### 合作伙伴

<a href="https://siliconflow.cn" title="硅基流动 SiliconFlow"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/powered-by-siliconflow-dark.png"><img src="assets/powered-by-siliconflow-light.png" alt="Powered by SiliconFlow" height="44"></picture></a>

言与 [硅基流动 SiliconFlow](https://siliconflow.cn) 合作，接入步骤见官方文档[《在言中使用硅基流动》](https://docs.siliconflow.cn/docs/usercases/use-siliconcloud-in-yan)。

## 研究与实践

言也是一项关于长程协作与递归自我改进（RSI）的个人研究。研究关注任务跨度与前提变化对模型行为的影响，以及任务图、凭据复核等机制能否减少遗漏与返工。

言参与自身的开发与评审，也用于其他开源项目的维护。

[研究设计与验证方法](docs/research.md) · [上游贡献记录](https://github.com/yan-systems/yan/blob/readme-contributions/assets/readme/contributions.md)

## 参与开发

欢迎提交 [Issue](https://github.com/yan-systems/yan/issues) 与 PR。开发环境、设计取舍与协作流程见[参与言的开发](CONTRIBUTING.md)。

## 许可与致谢

言以 [Apache-2.0](LICENSE) 许可发布。随项目分发的开源库有 marked、DOMPurify、highlight.js、KaTeX、Mermaid、Apache ECharts 与 PDF.js，许可全文见 [vendor](vendor/README.md)。
