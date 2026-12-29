// 言 · 存储根作用域与落盘钩子：各领域就近注册换根清理（onRootReset）与对话落盘确认（onChatPersisted），
// 不再往 switchStoreRoot 或 30-chats.js 手工堆叠跨域变量与逐项 flush*Acks 调用
// 本文件是 support.js 的一段，由桥接按文件名顺序拼进同一个闭包；无需模块系统
/** @type {Set<() => void>} */
const rootResetHooks = new Set();
/** @type {Set<(id: string) => void>} */
const chatPersistedHooks = new Set();
let rootScopeRef = null,
  rootScopeController = new AbortController();

/** @param {() => void} hook */
function onRootReset(hook) {
  rootResetHooks.add(hook);
  return () => rootResetHooks.delete(hook);
}
function resetRootScope() {
  const prev = rootScopeController;
  rootScopeController = new AbortController();
  rootScopeRef = bootstrap.store;
  prev.abort(new DOMException("存储位置已变化", "AbortError"));
  // 单个钩子抛错不能挡住其余领域的换根清理
  for (const hook of rootResetHooks) {
    try {
      hook();
    } catch (error) {
      console.warn("换根清理钩子失败：", error);
    }
  }
}
// 兜住直接改写 bootstrap.store 的路径（如单测）：首次见到根只记下身份，之后引用变了才自动触发取消与清理
function syncRootScope() {
  if (rootScopeRef === bootstrap.store) return;
  if (rootScopeRef === null) {
    rootScopeRef = bootstrap.store;
    return;
  }
  resetRootScope();
}
function currentRootSignal() {
  syncRootScope();
  return rootScopeController.signal;
}
function isRootCurrent(scope) {
  return bootstrap.store === scope;
}

/** @param {(id: string) => void} hook */
function onChatPersisted(hook) {
  chatPersistedHooks.add(hook);
  return () => chatPersistedHooks.delete(hook);
}
/** @param {string} id */
function notifyChatPersisted(id) {
  for (const hook of chatPersistedHooks) void hook(id);
}
