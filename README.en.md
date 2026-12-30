<div align="center">

<img src="web/icon.svg" alt="Yan" width="84" height="84">

<h1>言 · Yan</h1>

<strong>A personal agent for long-running collaboration</strong>

[Download for Windows or macOS](https://github.com/yan-systems/yan/releases/latest) · [Docs](docs/en/README.md) · [中文](README.md)

</div>

Yan runs on a personal computer and brings conversations, a browser and local files into one workspace for research, data analysis, creative work and software development.

**Chat** requires no project setup. Yan can save documents and other work directly to **Files**. Assigning a working folder switches the conversation to **Agent** mode without losing the discussion. Yan can then edit project files, run commands and verify the results in place.

**The project retains both progress and the evidence behind it.** A new conversation in the same folder can continue from the existing task graph. The graph shows which conclusions hold, which prerequisites have changed and which decisions are still pending.

<p align="center">
  <img src="assets/yan-home.png" alt="Yan home screen" width="100%">
</p>

## <img src="assets/readme/seal-core.svg" width="40" height="40" align="middle" alt=""> Long-running collaboration

### [Task graphs and verification](docs/en/features.md#task-graphs-and-verification)

Each entry in a task graph is a **claim** with criteria for accepting it. Entries can also specify prerequisites and supporting evidence. The progress view and the model's working context draw on the same record.

While a task is active, Yan checks the files, folders, command output and test results registered as evidence. If the evidence changes, Yan flags the claim for review and traces the effect on other claims that depend on it.

### [Parallel work and asynchronous coordination](docs/en/features.md#parallel-work-and-asynchronous-coordination)

Yan can delegate work to several subagents. Each has its own context and activity log, but all share a working folder and follow the same project rules. The main model can revise an assignment in progress or send follow-up work to the original subagent.

Waiting requires no ongoing model calls. A timer, a completed command or a subagent's report can trigger a new response. A subagent can also wait for its own background job, check the results and report back.

### [Permissions and recovery](docs/en/features.md#permissions-and-recovery)

**Permissions and review.** Each conversation has a choice of **Ask first**, **Auto-review** and **Full auto**. With independent review enabled in Auto-review, a separate model assesses flagged actions against the user's instructions, project goals and constraints. It receives neither the main model's explanation nor tool output.

**Project rules.** For example, a project can require tests to pass and the user to approve a release before publication. These rules apply to the main model and its subagents alike.

**Checkpoints.** In Agent mode, Yan records the working folder before the first potentially modifying operation in each response. Users can inspect the differences, confirm which files would change and restore the checkpoint without Git.

## <img src="assets/readme/seal-yan.svg" width="40" height="40" align="middle" alt=""> Conversations and creative work

### [Nonlinear conversations](docs/en/features.md#nonlinear-conversations)

A **side thread** inherits the context at the selected passage. Questions and fact-checks stay with that passage, outside the main conversation. A **follow-up** goes into the response in progress and can redirect the work.

Editing a question or regenerating an answer preserves the original exchange and everything that followed as a separate version. In long conversations, the model can continue from a summary while the full text remains available to the reader.

### [Shared workspace](docs/en/features.md#shared-workspace)

The **Browser** panel shows the page Yan is operating beside the conversation. Users can take control, mark a region or quote a passage with its source.

The **Workspace** supports file previews, editing and side-by-side comparisons. Switching chats in the same folder preserves the file tree, open tabs and terminal. The changes view follows the selected chat.

### [Interactive work and export](docs/en/features.md#interactive-work-and-export)

Charts and interactive pages can run inside a response. For self-contained work, Yan packages the source and any built-in chart libraries it uses into a standalone HTML file. Recipients can use it offline in a browser without installing Yan.

A conversation can also be exported as editable Markdown with the source code and links to the accompanying HTML files.

## [Custom agents](docs/en/features.md#custom-agents)

A preset defines instructions, a model, command permissions, built-in tools and external services. A chat group can have a default preset and working folder so new conversations in the group start with the same setup.

Personal memory carries preferences across conversations. Folder memory keeps project conventions, such as agreed translations or testing procedures, with the project. Yan can search earlier conversations and retrieve the original exchange behind a decision.

## <img src="assets/readme/seal-design.svg" width="40" height="40" align="middle" alt=""> Paper and ink

The text occupies the main column, with side threads beside their passages and finished files at the end of the response. Searches, delegated work and file changes appear in an activity log that collapses to a single line after the response.

The paper tint varies subtly with the seasons. The usage calendar marks each day with a dot of ink, darker on days of heavier use.

## <img src="assets/readme/seal-start.svg" width="40" height="40" align="middle" alt=""> Getting started

[Download the latest portable package](https://github.com/yan-systems/yan/releases/latest) and extract it. Both packages include Node.js.

| Platform | Package | Launch |
| --- | --- | --- |
| Windows x64 | `yan-<version>-win-x64.zip` | Double-click `言.exe` |
| macOS (Apple silicon) | `yan-<version>-mac-arm64.zip` | Double-click `start.command` |

**From source.** With Node.js 22.2 or later, run `npm start` in the project folder. No `npm install` is required. Alternatively, double-click `start.cmd` (Windows) or `start.command` (macOS). See [Getting started](docs/en/start.md) for first-launch prompts and other ways to run Yan.

**Models and extensions.** Open `http://127.0.0.1:8787`, switch to English under **Settings → General → Language** and [connect a model](docs/en/models.md#connecting-models) under **Settings → Model**. Yan supports SiliconFlow, OpenAI-compatible APIs, Anthropic and ChatGPT subscriptions. Optional extensions include [MCP services](docs/en/mcp.md) and [skills](docs/en/skills.md).

**[Local tools](docs/en/env.md).** On Windows, Yan can download tools for data analysis, office documents, images, audio, video and software development as needed. On macOS, Yan uses tools already installed on the computer.

**[Storage and migration](docs/en/storage.md).** Conversations, attachments, Files and settings share a local storage folder. The folder can be moved or reused across upgrades and browsers. Content sent to a model or external tool is processed by the respective service.

### Partner

<a href="https://siliconflow.cn" title="SiliconFlow"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/powered-by-siliconflow-dark.png"><img src="assets/powered-by-siliconflow-light.png" alt="Powered by SiliconFlow" height="44"></picture></a>

Yan partners with [SiliconFlow](https://siliconflow.cn). See SiliconFlow's official [setup guide for Yan](https://docs.siliconflow.cn/docs/usercases/use-siliconcloud-in-yan) (in Chinese).

## Research and practice

Yan is also a personal research project on long-running collaboration and recursive self-improvement (RSI). It examines how task duration and changing prerequisites affect model behavior, and whether task graphs and evidence checks can reduce omissions and rework.

Yan assists with its own development and code reviews, as well as maintenance work on other open-source projects.

[Research design and evaluation](docs/en/research.md) · [Upstream contributions](https://github.com/yan-systems/yan/blob/readme-contributions/assets/readme/contributions.md)

## Contributing

[Issues](https://github.com/yan-systems/yan/issues) and pull requests are welcome. See [Contributing](CONTRIBUTING.en.md) for development setup, design decisions and workflow.

## License and acknowledgments

Yan is released under the [Apache License 2.0](LICENSE). It ships with marked, DOMPurify, highlight.js, KaTeX, Mermaid, Apache ECharts and PDF.js. See [vendor](vendor/README.md) for their licenses.
