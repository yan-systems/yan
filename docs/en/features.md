# Yan features

[← Docs](README.md) · [Home](../../README.en.md) · [中文](../features.md)

## Task graphs and verification

A plan lists actions. A task graph (called **Intent** in Yan) records what must be true for a project to meet its goal. Work that fits in one response needs no graph.

**Example: a data report.** “Check the spreadsheet” is an action. “The monthly totals in the report match the source spreadsheet” is a claim that can be verified. If the spreadsheet is registered as evidence and replaced while the project is active, the change affects the graph as follows:

| Claim | Before replacement | After replacement |
| --- | --- | --- |
| Monthly totals match the spreadsheet | Verified | Needs recheck against the new sheet |
| All sources are cited | Verified | Still verified if its evidence is unchanged |
| The report is ready for delivery | Layout review pending | Both the layout and the monthly totals need review |

A change in evidence calls for another check. It does not establish that the new figures are wrong. Yan checks dependencies and detects changes in evidence. The model reassesses the claim against its acceptance criteria. When a task is complete, Yan retains the record but stops checking its evidence. Requirements that must remain in force can be recorded separately as project rules.

[Intent and evidence](work.md#intent) · [Research design](research.md#core-mechanisms)

## Parallel work and asynchronous coordination

**Delegation.** The main model can assign independent tasks such as fact-checking and data processing to separate subagents. Each receives an assignment and can consult project materials. It does not automatically inherit the full conversation. Each activity log shows progress, tools used and the final report.

**Resuming work.** A subagent processing data can start a long calculation and pause. When the calculation finishes, the result returns to that subagent first. It can investigate anomalies and summarize the data before reporting to the main model. Meanwhile, the main model can continue other work. If its response has ended, the report can trigger a new one.

**Runtime limits.** Closing or refreshing the page interrupts active subagents. Stopping the local bridge terminates the background commands it manages. Scheduled reminders are stored separately and can be delivered after a restart if they fell due in the meantime.

[Subagents and follow-up assignments](work.md#subagents) · [Background commands and timers](work.md#waits)

## Permissions and recovery

| Mechanism | Scope |
| --- | --- |
| Permissions and sandbox | The selected level and rules determine which operations can proceed, require approval or must be refused. |
| Independent review | When enabled in Auto-review, a separate model assesses flagged actions. Neither the main model's explanation nor tool output counts as authorization. |
| Project rules (Keep) | A rule can require a test or approval before an operation, or prohibit the operation. A task-specific rule can expire with its task. |
| File checks | To overwrite an existing file in full with the file tools, the model must first read it in full. Yan rejects the write if the file has changed since that read. |
| Checkpoints | In Agent mode, Yan records the folder before the first operation in a response that could make changes. It lists affected files before a restore. |

**A checkpoint restores the state of the folder.** Restoring it can also undo manual edits made since the checkpoint. Ignored files and actions taken on external services are outside its scope.

[Permissions and sandbox](sandbox.md) · [Project rules](work.md#intent) · [Checkpoint coverage](work.md#checkpoints)

## Nonlinear conversations

A single passage can lead to several discussions. The choice of action determines where new information goes and how the original conversation is preserved.

| Purpose | Action | Effect on context |
| --- | --- | --- |
| Refer to an earlier passage | Quote | The next question includes the passage and a link back to the original. |
| Check a claim separately | Side thread | The thread inherits context up to the selected passage. Further exchanges stay in the thread. |
| Redirect ongoing work | Follow-up | New instructions normally enter at the end of a sentence, paragraph or tool operation. Existing output remains. |
| Compare answers under different assumptions | Versions | Editing a question or regenerating a response creates a branch. The original version and the discussion that followed remain available. |

**Side threads and versions.** A side thread supports multiple exchanges and read-only tools for checking sources. It cannot directly edit project files. Each thread stays with its version of the passage and reappears when that version is selected.

**Summaries and past conversations.** Summaries reduce the history sent with later requests. The original exchanges remain available to expand and read. Yan can also search other conversations by keyword, retrieve the relevant exchanges and list their sources.

[Side threads and quotes](chat.md#sessions-and-input) · [Follow-ups and versions](chat.md#generation-and-versions) · [Searching past conversations](memory.md)

## Shared workspace

**Web pages.** The Browser panel records the page, the marked region and any selected text, along with an annotated screenshot. The citation retains its source. Yan and the user operate the same page, so the user can take over to sign in or select a file.

**Local files.** The Workspace can preview documents, edit text and some spreadsheet content, and open originals in local applications. If another application changes a file during editing, Yan retains the draft rather than overwriting the newer version.

**Files and working folders.** Without a working folder, Chat saves its output in Files for use in other conversations. With a working folder, Agent works on the project files in place, without a separate upload.

[Browser and annotations](stage.md#usage) · [Workspace](stage.md#workspace) · [Attachments and Files](files.md)

## Interactive work and export

A data analysis can include the discussion of the method, an editable report and charts that readers can explore themselves.

| Format | Contents |
| --- | --- |
| Standalone HTML | Page code, theme and any built-in chart libraries used by the work. The file runs directly in a browser. |
| Markdown with accompanying HTML | The current main conversation, source code for embedded work and relative links to the standalone files. Keep their relative paths intact when sharing. |
| Local files | Documents, spreadsheets and slides in their original formats, ready for further editing in the corresponding applications. |

Standalone export is for self-contained work. A conversation export is not a full backup: it does not bundle ordinary attachments, other versions or side threads with the main text.

[Rendering](chat.md#rendering) · [Output and Files](files.md) · [Storage and backup](storage.md#backup)

## Custom agents

A translation project illustrates which settings can be reused across projects and which belong to a particular manuscript.

| Information | Where it belongs | Scope |
| --- | --- | --- |
| Translation style, tools and model | Preset | Reusable across projects. Can restrict the tools and services available to the agent. |
| Manuscript folder and preferred preset | Chat group | Defaults for new chats in the group. Users can override them. |
| Agreed translations and location of the glossary | Folder memory | Shared by chats in the same folder. Other projects do not inherit these conventions automatically. |
| Preferred format for annotations | Personal memory | Available across conversations. |
| Original discussion of a translation | Past conversations | Searchable when a decision needs to be revisited. |

A preset determines instructions and available tools. It does not create an isolated runtime for each project.

[Presets](presets.md) · [Groups](chat.md#sessions-and-input) · [Personal memory](memory.md) · [Folder memory](work.md#memory)
