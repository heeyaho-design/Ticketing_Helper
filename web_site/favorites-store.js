"use strict";

// 관심 공연 저장과 확장 프로그램 동기화. 검증·병합 규칙은 확장의 favorites.js와 같아야 한다.
(function initializeTicketPickFavorites(global) {
  const EXTENSION_ID = "mdfdekoddllflcngedooalholkajhjnh";
  const LOCAL_STORAGE_KEY = "ticketpick.favorites.v1";
  const STATE_VERSION = 1;
  const SYNC_MESSAGE_TYPE = "TICKETPICK_FAVORITES_SYNC";
  const CHANGED_MESSAGE_TYPE = "TICKETPICK_FAVORITES_CHANGED";
  const SYNC_PORT_NAME = "ticketpick-favorites";
  const HEARTBEAT_MESSAGE_TYPE = "TICKETPICK_FAVORITES_HEARTBEAT";
  // 확장 서비스 워커는 약 30초 동안 할 일이 없으면 멈추고 연결이 끊긴다. 그보다 짧은 간격으로 보낸다.
  const HEARTBEAT_INTERVAL_MS = 20 * 1000;
  const AUTO_RECONNECT_MIN_INTERVAL_MS = 10 * 1000;
  const MAX_FAVORITES = 500;
  const MAX_REMOVED_FAVORITES = 1000;
  const REMOVED_FAVORITE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
  const FUTURE_TIMESTAMP_ALLOWANCE_MS = 5 * 60 * 1000;
  const MAX_ID_LENGTH = 100;
  const MAX_TITLE_LENGTH = 200;
  const MAX_VENUE_LENGTH = 200;
  const MAX_PERIOD_LENGTH = 100;
  const MAX_GENRE_LENGTH = 50;
  const MAX_URL_LENGTH = 2048;
  const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
  const STATUS_MESSAGES = Object.freeze({
    local: "확장 프로그램 미연결 · 이 브라우저에만 저장됩니다.",
    connected: "확장 프로그램과 관심 공연을 동기화했습니다.",
    syncFailed: "확장 프로그램과 동기화하지 못했습니다 · 이 브라우저에만 저장됩니다.",
    storageUnavailable: "이 브라우저에 관심 공연을 저장할 수 없습니다.",
    storageCorrupted: "저장된 관심 공연을 읽지 못해 새로 시작합니다."
  });

  let state = createEmptyState();
  // 연결 상태 문구와 저장 오류·제한 안내는 따로 보관해 서로 덮어쓰지 않게 한다.
  let connection = "local";
  let connectionMessage = "";
  let noticeMessage = "";
  let port = null;
  let heartbeatTimerId = null;
  let lastAutoReconnectAtMs = 0;
  let syncPromise = null;
  let isSyncRequestedAgain = false;
  let isInitialized = false;
  const changeListeners = new Set();

  function createValidationError(message) {
    const error = new Error(message);
    error.name = "FavoritesValidationError";
    return error;
  }

  function createEmptyState() {
    return { version: STATE_VERSION, items: [], removed: [] };
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function normalizeId(value) {
    const id = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
    if (
      typeof id !== "string"
      || !id.trim()
      || id.length > MAX_ID_LENGTH
      || CONTROL_CHARACTER_PATTERN.test(id)
    ) {
      throw createValidationError("관심 공연 ID가 올바르지 않습니다.");
    }
    return id;
  }

  function normalizeText(value, maxLength, fieldName) {
    if (value === undefined || value === null) {
      return "";
    }
    if (typeof value !== "string" || value.length > maxLength) {
      throw createValidationError(`관심 공연의 ${fieldName} 값이 올바르지 않습니다.`);
    }
    return value.trim();
  }

  function normalizeHttpUrl(value, fieldName) {
    if (value === undefined || value === null || value === "") {
      return null;
    }
    if (typeof value !== "string" || value.length > MAX_URL_LENGTH) {
      throw createValidationError(`관심 공연의 ${fieldName} 주소가 올바르지 않습니다.`);
    }

    let url;
    try {
      url = new URL(value);
    } catch {
      throw createValidationError(`관심 공연의 ${fieldName} 주소가 올바르지 않습니다.`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw createValidationError(`관심 공연의 ${fieldName} 주소는 HTTP 또는 HTTPS여야 합니다.`);
    }
    return url.href;
  }

  function toSafeHttpUrl(value) {
    try {
      return normalizeHttpUrl(value, "링크");
    } catch {
      return null;
    }
  }

  function normalizeTimestamp(value, nowMs) {
    if (
      !Number.isSafeInteger(value)
      || value <= 0
      || value > nowMs + FUTURE_TIMESTAMP_ALLOWANCE_MS
    ) {
      throw createValidationError("관심 공연 변경 시각이 올바르지 않습니다.");
    }
    return value;
  }

  function normalizeItem(value, nowMs) {
    if (!isPlainObject(value)) {
      throw createValidationError("관심 공연 항목 형식이 올바르지 않습니다.");
    }
    return {
      id: normalizeId(value.id),
      title: normalizeText(value.title, MAX_TITLE_LENGTH, "공연명"),
      venue: normalizeText(value.venue, MAX_VENUE_LENGTH, "장소"),
      period: normalizeText(value.period, MAX_PERIOD_LENGTH, "기간"),
      poster: normalizeHttpUrl(value.poster, "포스터"),
      detailUrl: normalizeHttpUrl(value.detailUrl, "상세"),
      genre: normalizeText(value.genre, MAX_GENRE_LENGTH, "장르") || null,
      addedAt: normalizeTimestamp(value.addedAt, nowMs)
    };
  }

  function normalizeRemovedEntry(value, nowMs) {
    if (!isPlainObject(value)) {
      throw createValidationError("관심 공연 삭제 기록 형식이 올바르지 않습니다.");
    }
    return {
      id: normalizeId(value.id),
      removedAt: normalizeTimestamp(value.removedAt, nowMs)
    };
  }

  // 같은 공연 ID는 마지막 추가 시각과 마지막 삭제 시각을 비교해 늦은 쪽을 따른다. 같으면 삭제가 이긴다.
  function mergeStates(states, nowMs) {
    const latestItems = new Map();
    const latestRemovals = new Map();

    for (const source of states) {
      for (const item of source.items) {
        const current = latestItems.get(item.id);
        if (!current || item.addedAt > current.addedAt) {
          latestItems.set(item.id, item);
        }
      }
      for (const entry of source.removed) {
        const current = latestRemovals.get(entry.id);
        if (current === undefined || entry.removedAt > current) {
          latestRemovals.set(entry.id, entry.removedAt);
        }
      }
    }

    const items = [];
    for (const [id, item] of latestItems) {
      const removedAt = latestRemovals.get(id);
      if (removedAt === undefined || item.addedAt > removedAt) {
        items.push({ ...item });
      }
    }

    const removed = [];
    for (const [id, removedAt] of latestRemovals) {
      const item = latestItems.get(id);
      const isOverriddenByLaterAdd = item && item.addedAt > removedAt;
      const isExpired = nowMs - removedAt > REMOVED_FAVORITE_RETENTION_MS;
      if (!isOverriddenByLaterAdd && !isExpired) {
        removed.push({ id, removedAt });
      }
    }

    const byNewest = (timeKey) => (first, second) =>
      second[timeKey] - first[timeKey] || (first.id < second.id ? -1 : first.id > second.id ? 1 : 0);
    items.sort(byNewest("addedAt"));
    removed.sort(byNewest("removedAt"));

    return {
      state: {
        version: STATE_VERSION,
        items: items.slice(0, MAX_FAVORITES),
        removed: removed.slice(0, MAX_REMOVED_FAVORITES)
      },
      droppedItemCount: Math.max(0, items.length - MAX_FAVORITES)
    };
  }

  function normalizeState(value, nowMs) {
    if (!isPlainObject(value) || value.version !== STATE_VERSION) {
      throw createValidationError("관심 공연 데이터 버전이 올바르지 않습니다.");
    }
    if (!Array.isArray(value.items) || value.items.length > MAX_FAVORITES) {
      throw createValidationError(`관심 공연 목록은 최대 ${MAX_FAVORITES}개까지 저장할 수 있습니다.`);
    }
    if (!Array.isArray(value.removed) || value.removed.length > MAX_REMOVED_FAVORITES) {
      throw createValidationError("관심 공연 삭제 기록 형식이 올바르지 않습니다.");
    }
    return mergeStates([{
      items: value.items.map((item) => normalizeItem(item, nowMs)),
      removed: value.removed.map((entry) => normalizeRemovedEntry(entry, nowMs))
    }], nowMs).state;
  }

  function createFavoriteFromPerformance(performance) {
    if (!isPlainObject(performance)) {
      throw createValidationError("관심 공연으로 저장할 공연 정보가 올바르지 않습니다.");
    }
    const toText = (value, maxLength) =>
      typeof value === "string" ? value.trim().slice(0, maxLength) : "";
    return {
      id: normalizeId(performance.id),
      title: toText(performance.title, MAX_TITLE_LENGTH),
      venue: toText(performance.venue, MAX_VENUE_LENGTH),
      period: toText(performance.period, MAX_PERIOD_LENGTH),
      poster: toSafeHttpUrl(performance.poster),
      detailUrl: toSafeHttpUrl(performance.detailUrl),
      genre: toText(performance.genre, MAX_GENRE_LENGTH) || null
    };
  }

  function addFavorite(currentState, performance, nowMs) {
    const favorite = createFavoriteFromPerformance(performance);
    const isAlreadyFavorite = currentState.items.some((item) => item.id === favorite.id);
    if (!isAlreadyFavorite && currentState.items.length >= MAX_FAVORITES) {
      throw createValidationError(`관심 공연은 최대 ${MAX_FAVORITES}개까지 저장할 수 있습니다.`);
    }
    const previousRemoval = currentState.removed.find((entry) => entry.id === favorite.id);
    const addedAt = Math.max(nowMs, (previousRemoval ? previousRemoval.removedAt : 0) + 1);
    return mergeStates([{
      items: [...currentState.items.filter((item) => item.id !== favorite.id), { ...favorite, addedAt }],
      removed: currentState.removed.filter((entry) => entry.id !== favorite.id)
    }], nowMs).state;
  }

  function removeFavorite(currentState, favoriteId, nowMs) {
    const id = normalizeId(favoriteId);
    const existingItem = currentState.items.find((item) => item.id === id);
    const previousRemoval = currentState.removed.find((entry) => entry.id === id);
    const removedAt = Math.max(
      nowMs,
      existingItem ? existingItem.addedAt : 0,
      previousRemoval ? previousRemoval.removedAt : 0
    );
    return mergeStates([{
      items: currentState.items.filter((item) => item.id !== id),
      removed: [...currentState.removed.filter((entry) => entry.id !== id), { id, removedAt }]
    }], nowMs).state;
  }

  function notifyChange() {
    for (const listener of changeListeners) {
      try {
        listener();
      } catch (error) {
        console.error("관심 공연 화면을 갱신하지 못했습니다.", error);
      }
    }
  }

  // 바뀐 것이 없으면 화면을 다시 그리지 않는다. 다시 그리면 누르고 있던 하트 버튼이 교체되어 클릭이 사라진다.
  function setConnection(nextConnection, message) {
    if (connection === nextConnection && connectionMessage === message) {
      return;
    }
    connection = nextConnection;
    connectionMessage = message;
    notifyChange();
  }

  function setNotice(message) {
    if (noticeMessage === message) {
      return;
    }
    noticeMessage = message;
    notifyChange();
  }

  function readLocalState() {
    let rawValue;
    try {
      rawValue = global.localStorage.getItem(LOCAL_STORAGE_KEY);
    } catch (error) {
      console.error("localStorage를 사용할 수 없습니다.", error);
      return { state: createEmptyState(), errorMessage: STATUS_MESSAGES.storageUnavailable };
    }

    if (rawValue === null) {
      return { state: createEmptyState(), errorMessage: "" };
    }

    try {
      return { state: normalizeState(JSON.parse(rawValue), Date.now()), errorMessage: "" };
    } catch (error) {
      console.error("저장된 관심 공연 데이터가 올바르지 않습니다.", error);
      return { state: createEmptyState(), errorMessage: STATUS_MESSAGES.storageCorrupted };
    }
  }

  function writeLocalState() {
    try {
      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (error) {
      console.error("관심 공연을 localStorage에 저장하지 못했습니다.", error);
      return false;
    }
  }

  function applyRemoteState(value) {
    const nowMs = Date.now();
    const remoteState = normalizeState(value, nowMs);
    const previousStateJson = JSON.stringify(state);
    state = mergeStates([state, remoteState], nowMs).state;
    writeLocalState();
    if (JSON.stringify(state) !== previousStateJson) {
      notifyChange();
    }
  }

  function getExtensionRuntime() {
    const runtime = global.chrome && global.chrome.runtime;
    return runtime
      && typeof runtime.sendMessage === "function"
      && typeof runtime.connect === "function"
      ? runtime
      : null;
  }

  function sendMessageToExtension(runtime, message) {
    return new Promise((resolve, reject) => {
      try {
        runtime.sendMessage(EXTENSION_ID, message, (response) => {
          const lastError = runtime.lastError;
          if (lastError) {
            reject(new Error(lastError.message || "확장 프로그램에 연결할 수 없습니다."));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function isPageVisible() {
    return global.document.visibilityState === "visible";
  }

  function stopHeartbeat() {
    if (heartbeatTimerId !== null) {
      global.clearInterval(heartbeatTimerId);
      heartbeatTimerId = null;
    }
  }

  function sendHeartbeat() {
    if (!port || !isPageVisible()) {
      stopHeartbeat();
      return;
    }

    try {
      port.postMessage({ type: HEARTBEAT_MESSAGE_TYPE, version: STATE_VERSION });
    } catch (error) {
      console.warn("확장 프로그램 연결 유지 메시지를 보내지 못했습니다.", error);
      port = null;
      stopHeartbeat();
    }
  }

  // 페이지가 보이고 연결이 열려 있을 때만 연결 유지 메시지를 보낸다. 숨겨지면 멈춰 서비스 워커가 쉬게 둔다.
  function updateHeartbeat() {
    if (port && isPageVisible()) {
      if (heartbeatTimerId === null) {
        heartbeatTimerId = global.setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
      }
    } else {
      stopHeartbeat();
    }
  }

  function connectPort(runtime) {
    if (port) {
      updateHeartbeat();
      return;
    }

    let newPort;
    try {
      newPort = runtime.connect(EXTENSION_ID, { name: SYNC_PORT_NAME });
    } catch (error) {
      console.error("확장 프로그램 변경 알림 연결을 열지 못했습니다.", error);
      return;
    }

    port = newPort;
    newPort.onMessage.addListener((message) => {
      if (!isPlainObject(message) || message.type !== CHANGED_MESSAGE_TYPE || message.version !== STATE_VERSION) {
        return;
      }
      try {
        applyRemoteState(message.state);
      } catch (error) {
        console.error("확장 프로그램이 보낸 관심 공연 데이터가 올바르지 않습니다.", error);
      }
    });
    newPort.onDisconnect.addListener(() => {
      // 페이지가 숨겨진 동안 서비스 워커가 쉬는 상태가 되면 끊긴다. lastError를 읽어 확인하지 않은 오류 경고를 막고,
      // 페이지가 보이는 동안 끊겼으면 한 번 다시 맞춘다. 반복 재연결을 막으려고 간격을 둔다.
      void runtime.lastError;
      if (port !== newPort) {
        return;
      }
      port = null;
      stopHeartbeat();
      const nowMs = Date.now();
      if (isPageVisible() && nowMs - lastAutoReconnectAtMs >= AUTO_RECONNECT_MIN_INTERVAL_MS) {
        lastAutoReconnectAtMs = nowMs;
        void syncWithExtension();
      }
    });
    updateHeartbeat();
  }

  async function runSync() {
    const runtime = getExtensionRuntime();
    if (!runtime) {
      setConnection("local", STATUS_MESSAGES.local);
      return;
    }

    let response;
    try {
      response = await sendMessageToExtension(runtime, {
        type: SYNC_MESSAGE_TYPE,
        version: STATE_VERSION,
        state
      });
    } catch (error) {
      console.warn("확장 프로그램에 연결하지 못했습니다.", error);
      setConnection("local", STATUS_MESSAGES.local);
      return;
    }

    try {
      if (!isPlainObject(response) || response.ok !== true) {
        throw new Error(
          isPlainObject(response) && typeof response.message === "string" && response.message
            ? response.message
            : "확장 프로그램이 관심 공연 동기화를 거부했습니다."
        );
      }
      applyRemoteState(response.state);
    } catch (error) {
      console.error("확장 프로그램과 관심 공연을 동기화하지 못했습니다.", error);
      setConnection("error", STATUS_MESSAGES.syncFailed);
      return;
    }

    const droppedItemCount = Number.isSafeInteger(response.droppedItemCount) ? response.droppedItemCount : 0;
    setConnection(
      "connected",
      droppedItemCount > 0
        ? `${STATUS_MESSAGES.connected} 최대 ${MAX_FAVORITES}개를 넘은 오래된 관심 공연 ${droppedItemCount}개는 제외했습니다.`
        : STATUS_MESSAGES.connected
    );
    connectPort(runtime);
  }

  function syncWithExtension() {
    if (syncPromise) {
      isSyncRequestedAgain = true;
      return syncPromise;
    }

    syncPromise = (async () => {
      do {
        isSyncRequestedAgain = false;
        await runSync();
      } while (isSyncRequestedAgain);
    })().finally(() => {
      syncPromise = null;
    });
    return syncPromise;
  }

  function has(favoriteId) {
    return state.items.some((item) => item.id === String(favoriteId));
  }

  function toggle(performance) {
    const nowMs = Date.now();
    try {
      const favoriteId = normalizeId(performance && performance.id);
      state = has(favoriteId)
        ? removeFavorite(state, favoriteId, nowMs)
        : addFavorite(state, performance, nowMs);
    } catch (error) {
      console.error("관심 공연을 변경하지 못했습니다.", error);
      setNotice(error.message);
      return false;
    }

    // 하트 상태가 바뀌었으므로 안내 문구가 같아도 화면을 갱신한다.
    noticeMessage = writeLocalState() ? "" : STATUS_MESSAGES.storageUnavailable;
    notifyChange();
    void syncWithExtension();
    return true;
  }

  function init(options) {
    if (isInitialized) {
      return syncPromise || Promise.resolve();
    }
    isInitialized = true;

    if (options && typeof options.onChange === "function") {
      changeListeners.add(options.onChange);
    }

    const localResult = readLocalState();
    state = localResult.state;
    setNotice(localResult.errorMessage);

    global.document.addEventListener("visibilitychange", () => {
      if (isPageVisible()) {
        void syncWithExtension();
      } else {
        stopHeartbeat();
      }
    });
    global.addEventListener("focus", () => {
      void syncWithExtension();
    });

    return syncWithExtension();
  }

  global.TicketPickFavorites = Object.freeze({
    init,
    has,
    toggle,
    getItems: () => state.items.map((item) => ({ ...item })),
    getCount: () => state.items.length,
    getStatus: () => ({
      connection,
      message: [noticeMessage, connectionMessage].filter(Boolean).join(" ")
    }),
    syncNow: syncWithExtension
  });
})(window);
