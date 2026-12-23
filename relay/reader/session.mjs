// 一签一席。历史项只记房号，票据只在本签的 sessionStorage；另开同址不等于刷新。
const slot = "yan-reader-v1";

export function readerSession(win, restore) {
  let store, raw, saved, release;
  function clear() {
    try {
      if (store && store.getItem(slot) === raw) store.removeItem(slot);
    } catch {}
    store = raw = saved = undefined;
  }
  try {
    store = win.sessionStorage;
    raw = store.getItem(slot);
    if (restore) {
      const q = JSON.parse(raw);
      if (q?.room && q.room === win.history.state?.[slot]) saved = q;
      else clear();
    } else {
      // 有新邀请就不回落到旧房，即使新邀请无效。
      store.removeItem(slot);
      raw = null;
    }
  } catch {
    clear();
  }

  function write(record) {
    if (!store) return;
    try {
      if (store.getItem(slot) !== raw) return clear();
      if (raw === null) win.history.replaceState({ ...win.history.state, [slot]: record.room }, "");
      const next = JSON.stringify(record);
      store.setItem(slot, next);
      raw = next;
      saved = record;
    } catch {
      // 配额不足时也不能留下缺了待查编号的旧票。
      clear();
    }
  }
  return {
    get saved() {
      return saved;
    },
    // 复制标签可能连历史项和存储一起复制。原签活着时，副本不得用同席拨号挤掉它。
    async claim(room) {
      if (!store) return !restore;
      try {
        const locks = win.navigator.locks;
        if (!locks) throw Error();
        return await new Promise((resolve, reject) => {
          locks
            .request("yan-reader:" + room, { ifAvailable: true }, lock => {
              if (!store) return resolve(false);
              resolve(!!lock);
              if (lock) return new Promise(done => (release = done));
            })
            .catch(reject);
        });
      } catch {
        clear();
        return !restore;
      }
    },
    remember({ origin, room, view, until, seat, resume }) {
      write({ origin, room, view, until, seat, resume, pending: saved?.pending });
    },
    track(pending) {
      if (saved) write({ ...saved, pending });
    },
    close(leave) {
      if (!leave) clear();
      store = raw = saved = undefined;
      release?.();
    }
  };
}
