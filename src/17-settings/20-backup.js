// 言 · 备份：导出与导入
// 本文件是 support.js 的一段，由桥接按文件名顺序拼进同一个闭包；无需模块系统
const BACKUP_STREAM_MIN_BYTES = 128 * MB;
const BACKUP_CHUNK_BYTES = 4 * MB;
const BACKUP_BASE64_CHUNK = 3 * 1024 * 1024;
/** @param {Uint8Array} bytes */
function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x4000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return btoa(binary);
}
// 64–256 MB 附件走 /api/files/raw 流式读，按 3 MB 分块编 base64 直接拼进 Blob，避免整份拼成一个超大字符串
/** @param {string} id @param {Record<string, any>} ref @param {() => boolean} sameRoot */
async function attachmentBackupParts(id, ref, sameRoot) {
  const meta = (await getAttachmentMeta(id).catch(() => null)) || ref;
  if (!sameRoot() || !meta?.id) return null;
  const rawBlob = await attachmentBody(id);
  if (!sameRoot() || !rawBlob) return null;
  const mime = meta.mime || rawBlob.type || "application/octet-stream",
    isText = meta.kind === "text",
    { data: _data, rawData: _rawData, ...rest } = meta;
  const base = { ...rest, ...(isText ? { data: "" } : {}) },
    field = isText ? "rawData" : "data",
    dataHead = JSON.stringify(`data:${mime};base64,`).slice(1, -1),
    parts = [`${JSON.stringify(base).slice(0, -1)},"${field}":"${dataHead}`];
  for (let offset = 0; offset < rawBlob.size; offset += BACKUP_BASE64_CHUNK) {
    const chunk = new Uint8Array(await rawBlob.slice(offset, offset + BACKUP_BASE64_CHUNK).arrayBuffer());
    if (!sameRoot()) return null;
    if (chunk.length) parts.push(bytesToBase64(chunk));
  }
  parts.push('"}');
  return parts;
}
async function exportData(includeFiles) {
  const scope = bootstrap.store,
    sameRoot = () => bootstrap.store === scope;
  // 备份不带密钥：模型与专司（审查、生图）的 API Key，MCP 配置里的环境变量与请求头（令牌多在这两处）；可选带上附件原件
  // 另存出去的行迹（见 01-store/35-cold.js）接在副本上：备份是整份的，不带 cold 记号——换一台机器导入，
  // 那边没有这些另存的文件。接在副本上、不接回 store，导出就不会把整库冷行迹变成这一页此后一直占着的内存。
  const conversations = [];
  let unwarmed = 0;
  for (const c of store.conversations) {
    const { copy, messages } = trailCopies(c),
      // 与 warmTrails 同一口径：手上已接回的不算缺（收尾那一刻 coldify 就把内容留在原对象上了）
      wanting = messages.filter(m => m.cold?.key && !warmMessages.has(m)).length;
    if (wanting) unwarmed += wanting - (await warmTrails(copy, messages));
    if (!sameRoot()) return toast(t("存储位置已变化，请刷新页面后重试"));
    conversations.push(copy);
  }
  const whole = (/** @type {string} */ key, /** @type {any} */ value) => (key === "cold" ? undefined : value);
  const mcpServers = Object.fromEntries(
    Object.entries(store.settings.mcpServers).map(([name, config]) => {
      // 复用 mcpReportMask 一并遮蔽 url/args 里的令牌；环境变量与请求头整段不入备份
      const masked = typeof mcpReportMask === "function" ? mcpReportMask(config, false) : config || {};
      const { env, headers, ...rest } = masked;
      return [name, rest];
    })
  );
  /** @type {Store & { exportedAt: string, attachments?: Attachment[] }} */
  const safeStore = {
    ...store,
    conversations,
    settings: {
      ...store.settings,
      mcpServers,
      dutyReview: { ...store.settings.dutyReview, apiKey: "" },
      dutyImage: { ...store.settings.dutyImage, apiKey: "" }
    },
    profiles: store.profiles.map(profile => ({ ...profile, apiKey: "" })),
    exportedAt: now()
  };
  let blob,
    files = 0;
  const missing = [];
  if (includeFiles) {
    // 附件原件只带仍在用的那几件：存储目录与浏览器里的暂存都翻，谁有取谁。原件合起来可能上 GB，
    // 拼成一个大字符串会超出浏览器的字符串上限、点了没反应——一件一件接进 Blob，内存里只过一件
    toast(t("正在收拢附件原件…"));
    blob = new Blob([`${JSON.stringify(safeStore, whole).slice(0, -1)},"attachments":[`], { type: "application/json" });
    // 清单和缺件名与写入备份的引用同取一份副本。cold 记号不入备份；已取回的附件随行迹步骤计入。
    const refs = new Map();
    for (const items of [conversationAttachments(safeStore.conversations, { includeCold: false }), draftAttachments(safeStore.drafts)])
      for (const file of items)
        if (file?.id && (!refs.has(file.id) || (!refs.get(file.id).name && "name" in file && file.name))) refs.set(file.id, file);
    for (const [id, ref] of refs) {
      if (!sameRoot()) return toast(t("存储位置已变化，请刷新页面后重试"));
      let record = null,
        parts = null;
      try {
        record = await getAttachment(id, { scoped: true });
      } catch (error) {
        if (!sameRoot() || attachmentStoreMoved(error)) return toast(t("存储位置已变化，请刷新页面后重试"));
        if (error?.status === 413) parts = await attachmentBackupParts(id, ref, sameRoot);
      }
      if (!sameRoot()) return toast(t("存储位置已变化，请刷新页面后重试"));
      if (!record && !parts) {
        // 取不到的原件照样略过，但要照实说：不能让人以为备份是完整的（与冷行迹取不回来时的提示同一个原则）
        missing.push(ref.name || id);
        continue;
      }
      blob = new Blob(parts ? [blob, files ? "," : "", ...parts] : [blob, files ? "," : "", JSON.stringify(record)], {
        type: "application/json"
      });
      uncacheAttachment(id);
      files += 1;
    }
    // 没能取回的冷行迹里单独记着的附件原件，不能静默遗漏在缺件提示之外
    const coldOnlyMissing = new Set();
    for (const c of safeStore.conversations)
      for (const m of everyMessage(c))
        if (m.cold?.key && !warmMessages.has(m))
          for (const file of coldFiles(m))
            if (file?.id && !refs.has(file.id) && !coldOnlyMissing.has(file.id)) {
              coldOnlyMissing.add(file.id);
              missing.push(("name" in file && file.name) || file.id);
            }
    blob = new Blob([blob, "]}"], { type: "application/json" });
  } else blob = new Blob([JSON.stringify(safeStore, whole, 2)], { type: "application/json" });
  if (!sameRoot()) return toast(t("存储位置已变化，请刷新页面后重试"));
  downloadHref(URL.createObjectURL(blob), t`言-备份-${localISO().slice(0, 10)}.json`, true);
  // 成功的提示与「缺了哪些」并成一条：提示位只有一个，先后弹会把缺的那条盖掉——人只看见
  // 「备份已导出」，就以为备份是完整的。缺件时延长显示。
  const parts = [includeFiles ? t`备份已导出（含 ${files} 件附件原件）；不含 API Key` : t("备份已导出；不含 API Key")];
  if (missing.length)
    parts.push(t`${missing.length} 件附件原件未能取到：${missing.slice(0, 3).join("、")}${missing.length > 3 ? "…" : ""}`);
  if (unwarmed) parts.push(t`${unwarmed} 答另存的行迹没能取回，备份里缺它们的思绪与帮手经过`);
  toast(parts.join(t("；")), parts.length > 1 ? 8000 : undefined);
}
// 大备份里附件数组的读法：从 `,"attachments":[` 之后逐字节走，花括号配平了才解码并交出一件。
// 走到末尾还要核对确实收了口：数组的 `]`、顶层的 `}` 都在，其后只有空白。复制、下载断在中途的备份不能当完整的，
// 否则尾部原件会悄悄不见；importData 单独报告未能读完，已读到的部分仍各按实际保存结果报告。
/** @param {AsyncIterable<Uint8Array> | Uint8Array[]} chunks */
function readAttachmentChunks(chunks) {
  const decoder = new TextDecoder(),
    blank = b => b === 32 || b === 9 || b === 10 || b === 13;
  return (async function* () {
    let depth = 0,
      inString = false,
      escaped = false,
      closed = false,
      sawRootClose = false,
      next = "first",
      /** @type {Uint8Array[]} */
      parts = [],
      partBytes = 0;
    const malformed = () => Error(t("备份文件格式不正确"));
    const finishObject = () => {
      let bytes;
      if (parts.length === 1) bytes = parts[0];
      else {
        bytes = new Uint8Array(partBytes);
        let offset = 0;
        for (const part of parts) {
          bytes.set(part, offset);
          offset += part.length;
        }
      }
      parts = [];
      partBytes = 0;
      return JSON.parse(decoder.decode(bytes));
    };
    for await (const chunk of chunks) {
      let start = depth > 0 ? 0 : -1;
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i];
        if (closed) {
          if (blank(b)) continue;
          if (!sawRootClose && b === 125) {
            sawRootClose = true;
            continue;
          }
          throw Object.assign(Error(t("备份文件不完整，尾部在复制或下载时断掉了")), { code: "truncated" });
        }
        if (inString) {
          if (escaped) escaped = false;
          else if (b === 92) escaped = true;
          else if (b === 34) inString = false;
          continue;
        }
        if (depth === 0) {
          if (blank(b)) continue;
          if (b === 93 && next !== "object") {
            closed = true;
            continue;
          }
          if (b === 44 && next === "comma") {
            next = "object";
            continue;
          }
          if (b !== 123 || next === "comma") throw malformed();
          start = i;
          depth = 1;
          continue;
        }
        if (b === 34) inString = true;
        else if (b === 123) depth += 1;
        else if (b === 125 && --depth === 0) {
          const slice = chunk.subarray(start, i + 1);
          parts.push(slice);
          partBytes += slice.length;
          start = -1;
          yield finishObject();
          next = "comma";
        }
      }
      if (depth > 0 && start >= 0 && start < chunk.length) {
        const slice = chunk.slice(start);
        parts.push(slice);
        partBytes += slice.length;
      }
    }
    if (!closed || !sawRootClose || inString || depth !== 0)
      throw Object.assign(Error(t("备份文件不完整，尾部在复制或下载时断掉了")), { code: "truncated" });
  })();
}
/** @param {Uint8Array} bytes @param {number} from 数组内容的起点 */
function attachmentReader(bytes, from) {
  return readAttachmentChunks([bytes.subarray(from)]);
}
/** @param {{ size: number, slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> } }} file @param {number} from @param {number} [chunkSize] */
function attachmentStreamReader(file, from, chunkSize = BACKUP_CHUNK_BYTES) {
  return readAttachmentChunks(
    (async function* () {
      for (let offset = from; offset < file.size; offset += chunkSize)
        yield new Uint8Array(await file.slice(offset, Math.min(file.size, offset + chunkSize)).arrayBuffer());
    })()
  );
}
// 从文件末尾分块倒扫标记，留出重叠窗口兜住跨块命中的情况
/** @param {{ size: number, slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> } }} file @param {Uint8Array} marker @param {number} [chunkSize] */
async function findMarkerFromEnd(file, marker, chunkSize = BACKUP_CHUNK_BYTES) {
  const overlap = marker.length - 1;
  for (let end = file.size; end > 0; ) {
    const start = Math.max(0, end - chunkSize),
      readEnd = Math.min(file.size, end + overlap),
      chunk = new Uint8Array(await file.slice(start, readEnd).arrayBuffer());
    if (chunk.length >= marker.length) {
      for (let i = chunk.lastIndexOf(marker[0], chunk.length - marker.length); i >= 0; i = i > 0 ? chunk.lastIndexOf(marker[0], i - 1) : -1)
        if (marker.every((b, k) => chunk[i + k] === b)) return start + i;
    }
    end = start;
  }
  return -1;
}
// 读备份：小的整份解析；带着上百 MB 附件原件的，整份读成一个字符串会超出浏览器的上限——按块倒找末尾的附件数组，
// 前面的记录照常解析，原件按块流式解出来交给调用者，内存里只过一块与当前这一件
/** @param {Blob} file @param {number} [streamThreshold] @param {number} [chunkSize] */
async function readBackup(file, streamThreshold = BACKUP_STREAM_MIN_BYTES, chunkSize = BACKUP_CHUNK_BYTES) {
  if (file.size < streamThreshold) {
    const data = JSON.parse(await readFile(file, "text"));
    return {
      data,
      attachments: (async function* () {
        yield* Array.isArray(data.attachments) ? data.attachments : [];
      })()
    };
  }
  const marker = new TextEncoder().encode(',"attachments":[');
  // 兼容只提供 arrayBuffer 的测试桩，复用同一套倒扫与流式解析逻辑
  let source = file;
  if (typeof file.slice !== "function") {
    const bytes = new Uint8Array(await file.arrayBuffer()),
      decoder = new TextDecoder();
    source = /** @type {any} */ ({
      size: bytes.length,
      slice: (start, end) => ({
        arrayBuffer: async () => bytes.slice(start, end).buffer,
        text: async () => decoder.decode(bytes.subarray(start, end))
      })
    });
  }
  const at = await findMarkerFromEnd(source, marker, chunkSize);
  if (at < 0)
    return {
      data: JSON.parse(source === file ? await readFile(file, "text") : await source.slice(0, source.size).text()),
      attachments: (async function* () {})()
    };
  const data = JSON.parse(`${await source.slice(0, at).text()}}`);
  // 末尾的收口在 readAttachmentChunks 里核对：读到半截即抛，前面已读出的照旧交出
  data.attachments = true;
  return { data, attachments: attachmentStreamReader(source, at + marker.length, chunkSize) };
}
// 导入采用合并策略：按 id 跳过已存在的对话 / 模型 / 分组 / 预设，MCP 服务按名字跳过，附件原件只在本机缺失时写入。
// 分组与预设要随对话一起回来：对话里记着 groupId、presetId，定义不在，组织方式与提示词就丢了
async function importData(file) {
  const scope = bootstrap.store,
    filesHome = bootstrap.work?.files || "";
  let backup, incoming;
  try {
    backup = await readBackup(file);
    const { data } = backup;
    if (!data || !Number.isInteger(data.version) || data.version < 1 || data.version > STORE_VERSION || !Array.isArray(data.conversations))
      throw Error(t("不是言的备份文件，或版本不兼容"));
    // 与开页共用迁移和规整，不把半成品压缩分隔等旧数据留到下一次刷新。
    incoming = normalizeStoreData(data);
  } catch (error) {
    toast(t`导入失败：${String(error.message || error).slice(0, 80)}`);
    return;
  }
  const rootChanged = () => toast(t("导入期间存储位置已变化，请检查已保存的内容"), 8000);
  const sameRoot = () => {
    if (bootstrap.store === scope) return true;
    rootChanged();
    return false;
  };
  if (!sameRoot()) return;
  const known = new Set(store.conversations.map(c => c.id));
  const conversations = [];
  let added = 0,
    drafts = 0,
    deleting = 0,
    lostTimers = 0;
  for (const c of incoming.conversations)
    if (c?.id && !known.has(c.id) && Array.isArray(c.messages)) {
      if (chatDeletePending(c.id)) {
        deleting += 1;
        continue;
      }
      // 备份不带约（约.json 只在桥接的存储目录里）：这几答挂着的定时没有跟着回来，也不能照编号重设——
      // 重设会改掉原定的时刻，还可能跟本机另一段对话里同号的约混作一条。标成未恢复，开页核对就不会把它错认成叫过了。
      for (const message of everyMessage(c))
        for (const step of message.steps || [])
          if (step.timer?.state === "waiting") {
            step.timer.state = "missing";
            step.result = `${step.timer.id} · 未恢复`;
            lostTimers += 1;
          }
      store.conversations.push(c);
      markDirty(c.id);
      conversations.push(c.id);
      known.add(c.id);
    }
  const profileIds = new Set(profiles().map(p => p.id));
  for (const p of incoming.profiles)
    if (p?.id && !profileIds.has(p.id)) {
      store.profiles.push({ ...p, apiKey: p.apiKey || "" });
      added += 1;
    }
  const groupIds = new Set(store.settings.groups.map(g => g.id)),
    presetIds = new Set(store.settings.presets.map(p => p.id));
  let groups = 0,
    presets = 0,
    servers = 0;
  for (const g of incoming.settings.groups)
    if (g?.id && !groupIds.has(g.id)) {
      store.settings.groups.push(g);
      groups += 1;
    }
  for (const p of incoming.settings.presets)
    if (p?.id && !presetIds.has(p.id)) {
      store.settings.presets.push(p);
      presets += 1;
    }
  // 备份里的 MCP 服务不带环境变量与请求头（令牌多在那里），导入后要用到密钥的需自己补上；同时拒绝原型键、保留名与非法配置
  const mcpCandidates = {};
  for (const [name, config] of Object.entries(incoming.settings.mcpServers || {})) {
    if (FORBIDDEN_PROTO_KEYS.has(name) || Object.hasOwn(store.settings.mcpServers, name)) continue;
    if (!config || typeof config !== "object" || Array.isArray(config)) continue;
    const { env, headers, ...rest } = config;
    mcpCandidates[name] = rest;
  }
  const skippedServers = [];
  for (const [name, config] of Object.entries(mcpCandidates)) {
    try {
      if (typeof mcpValidateServers === "function") mcpValidateServers({ [name]: config }, {});
      store.settings.mcpServers[name] = config;
      servers += 1;
    } catch {
      // 跳过不合规、含保留名或因备份脱敏掩码无法还原凭据的服务条目，并在末尾提示用户
      skippedServers.push(name);
    }
  }
  for (const [key, draft] of Object.entries(incoming.drafts))
    if (!FORBIDDEN_PROTO_KEYS.has(key) && !Object.hasOwn(store.drafts, key) && (draft.text || draft.attachments.length || draft.quote)) {
      store.drafts[key] = draft;
      drafts += 1;
    }
  // 记忆一类一项：同名一类的全文接上去（一字不差的行不重接，见 normalizeMemory），没有的类添上。
  const memoryWas = new Map(store.memory.items.map(item => [item.category, item.text]));
  store.memory = normalizeMemory({ ...store.memory, items: [...store.memory.items, ...incoming.memory.items] });
  const memories = store.memory.items.filter(item => memoryWas.get(item.category) !== item.text);
  const activeBefore = store.settings.activeProfileId;
  if (!profiles().some(p => p.id === activeBefore)) store.settings.activeProfileId = profiles()[0]?.id || "";
  const otherConfig = !!(added || groups || presets || servers || drafts || activeBefore !== store.settings.activeProfileId),
    configChanged = otherConfig || !!memories.length;

  // 大备份一件一件读。无法写入的原件不计成已恢复，也不挡住后面的原件。
  const files = [];
  let attachmentError = "",
    unreadable = "",
    failed = 0;
  try {
    for await (const record of backup.attachments) {
      if (!sameRoot()) return;
      try {
        if (!record?.id || record.data == null) throw Error(t("缺少附件内容"));
        if (await getAttachment(record.id, { scoped: true })) continue;
        if (!sameRoot()) return;
        files.push(await putAttachment(record, null, filesHome, { onlyIfMissing: true }));
      } catch (error) {
        if (attachmentStoreMoved(error)) return rootChanged();
        failed += 1;
        attachmentError ||= String(error.message || error).slice(0, 80);
      }
    }
  } catch (error) {
    unreadable = String(error.message || error).slice(0, 80);
  }
  if (!sameRoot()) return;

  // 配置和对话分开确认；排入写队列不算写成。只等本批对话，别把无关的长答也算进来。
  if (configChanged) writeMeta();
  const [diskConfig, chats] = await Promise.all([
    configChanged && flushConfig().catch(() => false),
    flushImportedConversations(conversations)
  ]);
  if (!sameRoot()) return;
  // 同类记忆落盘冲突仍以磁盘为准；不能把被合并舍弃的备份正文计入成功。
  const memoryNow = new Map(store.memory.items.map(item => [item.category, item.text])),
    lostMemories = memories.filter(item => memoryNow.get(item.category) !== item.text).length,
    configKept = otherConfig || memories.length > lostMemories,
    browserConfig = configKept && !diskConfig && writeMeta();
  render();
  if (!$("#settingsModal").classList.contains("hidden")) renderSettings();
  const parts = [];
  const present = new Set(store.conversations.map(c => c.id)),
    chatReceipts = chats.map((where, i) => (present.has(conversations[i]) ? where || "page" : null));
  for (const where of ["disk", "browser", "page"]) {
    const n = chatReceipts.filter(item => item === where).length,
      m = files.filter(item => item === where).length,
      config = (diskConfig ? "disk" : browserConfig ? "browser" : "page") === where && configKept;
    const items = [n ? t`${n} 段对话` : "", m ? t`${m} 件附件原件` : "", config ? t("配置（含模型、分组、预设、草稿等）") : ""].filter(
      Boolean
    );
    if (!items.length) continue;
    const names = items.join(t("、"));
    parts.push(
      where === "disk"
        ? t`已写入存储目录：${names}`
        : where === "browser"
          ? t`已在此浏览器暂存：${names}`
          : t`只留在本页：${names}。请先别关闭页面`
    );
  }
  const removed = chatReceipts.filter(where => !where).length;
  if (removed) parts.push(t`${removed} 段对话已不在本页，未能确认保存`);
  if (lostMemories) parts.push(t`${lostMemories} 类记忆与存储目录里的版本冲突，未并入`);
  if (deleting) parts.push(t`${deleting} 段对话尚在等删除确认，未导入`);
  if (lostTimers) parts.push(t`${lostTimers} 条定时未随备份恢复（备份不带桥接里的约）`);
  if (failed) parts.push(t`${failed} 件附件原件未能恢复：${attachmentError}`);
  if (unreadable) parts.push(t`未能读完备份：${unreadable}；已读到的部分按上述结果保存`);
  if (!backup.data.attachments && conversations.length) parts.push(t("备份不含附件原件，缺失的旧附件会显示为不可用"));
  if (servers) parts.push(t("MCP 服务的密钥需重填"));
  if (skippedServers.length) parts.push(t`${skippedServers.length} 个 MCP 服务未导入（${skippedServers.join("、")}），请手动补配`);
  const skippedDuties = [];
  if (incoming.settings.dutyReview?.on) skippedDuties.push(t("审查"));
  if (incoming.settings.dutyImage?.on) skippedDuties.push(t("生图"));
  if (skippedDuties.length) parts.push(t`专司配置（${skippedDuties.join(t("、"))}）未随备份恢复，请手动补配`);
  toast(parts.length ? parts.join(t("；")) : t("备份中没有需要并入的新内容"), 8000);
}
