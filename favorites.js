// 관심 공연 상태 정의·검증·병합. 웹사이트(web_site/favorites-store.js)에 같은 규칙의 사본이 있으므로 함께 수정한다.
export const FAVORITES_STORAGE_KEY = "favoritePerformances";
export const FAVORITES_STATE_VERSION = 1;
export const FAVORITE_SYNC_ALLOWED_ORIGINS = Object.freeze([
  "http://localhost:5501",
  "http://127.0.0.1:5501"
]);
export const FAVORITE_SYNC_MESSAGE_TYPE = "TICKETPICK_FAVORITES_SYNC";
export const FAVORITE_CHANGED_MESSAGE_TYPE = "TICKETPICK_FAVORITES_CHANGED";
export const FAVORITE_SYNC_PORT_NAME = "ticketpick-favorites";
export const FAVORITE_UPDATE_MESSAGE_TYPE = "UPDATE_FAVORITE_PERFORMANCE";
export const FAVORITE_HEARTBEAT_MESSAGE_TYPE = "TICKETPICK_FAVORITES_HEARTBEAT";
export const MAX_FAVORITES = 500;
export const MAX_REMOVED_FAVORITES = 1000;
export const REMOVED_FAVORITE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const FUTURE_TIMESTAMP_ALLOWANCE_MS = 5 * 60 * 1000;
const MAX_ID_LENGTH = 100;
const MAX_TITLE_LENGTH = 200;
const MAX_VENUE_LENGTH = 200;
const MAX_PERIOD_LENGTH = 100;
const MAX_GENRE_LENGTH = 50;
const MAX_URL_LENGTH = 2048;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function createValidationError(message) {
  const error = new Error(message);
  error.name = "FavoritesValidationError";
  return error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeFavoriteId(value) {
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

function normalizeFavoriteItem(value, nowMs) {
  if (!isPlainObject(value)) {
    throw createValidationError("관심 공연 항목 형식이 올바르지 않습니다.");
  }

  return {
    id: normalizeFavoriteId(value.id),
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
    id: normalizeFavoriteId(value.id),
    removedAt: normalizeTimestamp(value.removedAt, nowMs)
  };
}

export function createEmptyFavoritesState() {
  return { version: FAVORITES_STATE_VERSION, items: [], removed: [] };
}

export function isAllowedFavoriteSyncOrigin(origin) {
  return typeof origin === "string" && FAVORITE_SYNC_ALLOWED_ORIGINS.includes(origin);
}

export function isFavoriteSyncMessage(message) {
  return isPlainObject(message)
    && message.type === FAVORITE_SYNC_MESSAGE_TYPE
    && message.version === FAVORITES_STATE_VERSION;
}

export function isFavoriteHeartbeatMessage(message) {
  return isPlainObject(message)
    && Object.keys(message).length === 2
    && message.type === FAVORITE_HEARTBEAT_MESSAGE_TYPE
    && message.version === FAVORITES_STATE_VERSION;
}

// 같은 공연 ID는 마지막 추가 시각과 마지막 삭제 시각을 비교해 늦은 쪽을 따른다. 같으면 삭제가 이긴다.
export function mergeFavoritesStates(states, nowMs) {
  const latestItems = new Map();
  const latestRemovals = new Map();

  for (const state of states) {
    for (const item of state.items) {
      const current = latestItems.get(item.id);
      if (!current || item.addedAt > current.addedAt) {
        latestItems.set(item.id, item);
      }
    }

    for (const entry of state.removed) {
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
      version: FAVORITES_STATE_VERSION,
      items: items.slice(0, MAX_FAVORITES),
      removed: removed.slice(0, MAX_REMOVED_FAVORITES)
    },
    droppedItemCount: Math.max(0, items.length - MAX_FAVORITES)
  };
}

export function normalizeFavoritesState(value, nowMs) {
  if (!isPlainObject(value) || value.version !== FAVORITES_STATE_VERSION) {
    throw createValidationError("관심 공연 데이터 버전이 올바르지 않습니다.");
  }

  if (!Array.isArray(value.items) || value.items.length > MAX_FAVORITES) {
    throw createValidationError(`관심 공연 목록은 최대 ${MAX_FAVORITES}개까지 저장할 수 있습니다.`);
  }

  if (!Array.isArray(value.removed) || value.removed.length > MAX_REMOVED_FAVORITES) {
    throw createValidationError("관심 공연 삭제 기록 형식이 올바르지 않습니다.");
  }

  return mergeFavoritesStates([{
    items: value.items.map((item) => normalizeFavoriteItem(item, nowMs)),
    removed: value.removed.map((entry) => normalizeRemovedEntry(entry, nowMs))
  }], nowMs).state;
}

// 공연 목록 API 응답에서 저장할 필드만 고른다. 긴 값은 자르고, 안전하지 않은 주소는 비운다.
export function createFavoriteFromPerformance(performance) {
  if (!isPlainObject(performance)) {
    throw createValidationError("관심 공연으로 저장할 공연 정보가 올바르지 않습니다.");
  }

  const toText = (value, maxLength) =>
    typeof value === "string" ? value.trim().slice(0, maxLength) : "";

  return {
    id: normalizeFavoriteId(performance.id),
    title: toText(performance.title, MAX_TITLE_LENGTH),
    venue: toText(performance.venue, MAX_VENUE_LENGTH),
    period: toText(performance.period, MAX_PERIOD_LENGTH),
    poster: toSafeHttpUrl(performance.poster),
    detailUrl: toSafeHttpUrl(performance.detailUrl),
    genre: toText(performance.genre, MAX_GENRE_LENGTH) || null
  };
}

export function addFavorite(state, performance, nowMs) {
  const favorite = createFavoriteFromPerformance(performance);
  const isAlreadyFavorite = state.items.some((item) => item.id === favorite.id);
  if (!isAlreadyFavorite && state.items.length >= MAX_FAVORITES) {
    throw createValidationError(`관심 공연은 최대 ${MAX_FAVORITES}개까지 저장할 수 있습니다.`);
  }

  const previousRemoval = state.removed.find((entry) => entry.id === favorite.id);
  const addedAt = Math.max(nowMs, (previousRemoval?.removedAt ?? 0) + 1);

  return mergeFavoritesStates([{
    items: [...state.items.filter((item) => item.id !== favorite.id), { ...favorite, addedAt }],
    removed: state.removed.filter((entry) => entry.id !== favorite.id)
  }], nowMs).state;
}

export function removeFavorite(state, favoriteId, nowMs) {
  const id = normalizeFavoriteId(favoriteId);
  const existingItem = state.items.find((item) => item.id === id);
  const previousRemoval = state.removed.find((entry) => entry.id === id);
  const removedAt = Math.max(nowMs, existingItem?.addedAt ?? 0, previousRemoval?.removedAt ?? 0);

  return mergeFavoritesStates([{
    items: state.items.filter((item) => item.id !== id),
    removed: [...state.removed.filter((entry) => entry.id !== id), { id, removedAt }]
  }], nowMs).state;
}
