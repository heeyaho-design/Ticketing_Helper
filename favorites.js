import { getSiteForUrl } from "./server-time.js";

export const FAVORITES_STORAGE_KEY = "favoritePerformances";
export const MANUAL_FAVORITE_ID_PREFIX = "manual-";
export const MANUAL_FAVORITE_SOURCE = "manual";
const MANUAL_TITLE_MAX_LENGTH = 150;
const MANUAL_VENUE_MAX_LENGTH = 100;
const MANUAL_URL_MAX_LENGTH = 2000;
const POSTER_MAX_DATA_URL_LENGTH = 200000;
const POSTER_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const LEGACY_FAVORITES_STATE_VERSION = 1;

let pendingWrite = Promise.resolve();

function isValidBookingLink(link) {
  return Boolean(link)
    && typeof link.name === "string"
    && typeof link.url === "string"
    && /^https?:\/\//.test(link.url);
}

// 이전 버전은 { version: 1, items, removed } 형식으로 저장했고 항목에 예매처 목록이 없었다.
// 그 데이터가 남아 있어도 관심 공연을 잃지 않도록 현재 배열 형식으로 바꿔 읽는다.
function convertLegacyFavoriteState(value) {
  if (!value || typeof value !== "object" || value.version !== LEGACY_FAVORITES_STATE_VERSION
    || !Array.isArray(value.items)) {
    return null;
  }
  return value.items.map((item) => (
    item && typeof item === "object" && !Array.isArray(item.bookingLinks)
      ? { ...item, bookingLinks: [] }
      : item
  ));
}

export function validateFavoriteList(value) {
  if (value === undefined) {
    return [];
  }
  const list = Array.isArray(value) ? value : convertLegacyFavoriteState(value);
  if (!list) {
    throw new Error("저장된 관심공연 데이터가 올바르지 않습니다.");
  }

  return list.filter((favorite) => (
    favorite
    && typeof favorite.id === "string"
    && favorite.id
    && typeof favorite.title === "string"
    && Array.isArray(favorite.bookingLinks)
    && favorite.bookingLinks.every(isValidBookingLink)
  ));
}

export async function getFavorites() {
  const stored = await chrome.storage.local.get(FAVORITES_STORAGE_KEY);
  return validateFavoriteList(stored[FAVORITES_STORAGE_KEY]);
}

// 홈페이지와 사이드 패널의 요청이 겹쳐도 서로의 변경을 덮어쓰지 않도록 쓰기를 순서대로 처리한다.
function updateFavorites(updater) {
  const write = pendingWrite.then(async () => {
    const nextFavorites = updater(await getFavorites());
    await chrome.storage.local.set({ [FAVORITES_STORAGE_KEY]: nextFavorites });
    return nextFavorites;
  });
  pendingWrite = write.catch(() => {});
  return write;
}

export function createFavoriteFromDetail(detail) {
  return {
    id: detail.id,
    title: detail.title,
    genre: detail.genre,
    venue: detail.venue,
    period: detail.period,
    poster: detail.poster,
    bookingLinks: detail.bookingLinks,
    addedAt: new Date().toISOString()
  };
}

function isValidIsoDate(value) {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

function getHttpUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > MANUAL_URL_MAX_LENGTH) {
    return null;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function getManualPoster(value) {
  if (!value) {
    return null;
  }
  if (typeof value === "string" && value.startsWith("data:")) {
    if (value.length > POSTER_MAX_DATA_URL_LENGTH || !POSTER_DATA_URL_PATTERN.test(value)) {
      throw new Error("포스터 이미지가 너무 크거나 형식이 올바르지 않습니다.");
    }
    return value;
  }
  const url = getHttpUrl(value);
  if (!url) {
    throw new Error("포스터 이미지 주소가 올바르지 않습니다.");
  }
  return url;
}

// 기간은 KOPIS와 같은 "2026.12.01 ~ 2027.01.31" 형식으로 저장해 공연 종료 판단을 함께 쓴다.
function formatManualPeriod(startDate, endDate) {
  const toDots = (isoDate) => isoDate.replaceAll("-", ".");
  if (!startDate && !endDate) {
    return "";
  }
  return `${startDate ? toDots(startDate) : "미정"} ~ ${endDate ? toDots(endDate) : "미정"}`;
}

// 사이드 패널에서 직접 입력한 공연. KOPIS 정보가 없으므로 입력값만 검증해 저장한다.
export function createManualFavorite(input) {
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  const venue = typeof input?.venue === "string" ? input.venue.trim() : "";
  const startDate = typeof input?.startDate === "string" ? input.startDate : "";
  const endDate = typeof input?.endDate === "string" ? input.endDate : "";
  const bookingUrlText = typeof input?.bookingUrl === "string" ? input.bookingUrl.trim() : "";

  if (!title) {
    throw new Error("공연명을 입력해 주세요.");
  }
  if (title.length > MANUAL_TITLE_MAX_LENGTH || venue.length > MANUAL_VENUE_MAX_LENGTH) {
    throw new Error(`공연명은 ${MANUAL_TITLE_MAX_LENGTH}자, 장소는 ${MANUAL_VENUE_MAX_LENGTH}자 이하로 입력해 주세요.`);
  }
  if ((startDate && !isValidIsoDate(startDate)) || (endDate && !isValidIsoDate(endDate))) {
    throw new Error("공연 기간 날짜가 올바르지 않습니다.");
  }
  if (startDate && endDate && startDate > endDate) {
    throw new Error("공연 종료일은 시작일과 같거나 이후여야 합니다.");
  }
  const bookingUrl = bookingUrlText ? getHttpUrl(bookingUrlText) : null;
  if (bookingUrlText && !bookingUrl) {
    throw new Error("예매처 주소는 http:// 또는 https://로 시작하는 주소여야 합니다.");
  }

  return {
    id: `${MANUAL_FAVORITE_ID_PREFIX}${crypto.randomUUID()}`,
    source: MANUAL_FAVORITE_SOURCE,
    title,
    genre: null,
    venue,
    period: formatManualPeriod(startDate, endDate),
    poster: getManualPoster(input?.poster),
    bookingLinks: bookingUrl ? [{ name: getSiteForUrl(bookingUrl)?.name || "예매처", url: bookingUrl }] : [],
    addedAt: new Date().toISOString()
  };
}

export function addFavorite(favorite) {
  return updateFavorites((favorites) => [
    ...favorites.filter((item) => item.id !== favorite.id),
    favorite
  ]);
}

export function removeFavorite(performanceId) {
  return updateFavorites((favorites) => favorites.filter((item) => item.id !== performanceId));
}
