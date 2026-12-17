import {
  TICKETING_SITES,
  getHostPermissionPattern,
  getPageIdentity,
  getSiteForUrl
} from "./server-time.js";
import {
  FAVORITES_STORAGE_KEY,
  MANUAL_FAVORITE_SOURCE,
  getFavorites,
  validateFavoriteList
} from "./favorites.js";
import {
  EXTRA_PHASE_ID_PREFIX,
  PHASE_KIND_LABELS,
  getKoreanDayNumber,
  getPhaseStatus,
  getScheduleOverview,
  isValidScheduleDate
} from "./schedule-phases.js";
import {
  createClockChimePlayer,
  getClockChimeEnabled,
  isClockChimeMoment,
  setClockChimeEnabled
} from "./clock-chime.js";

const HOMEPAGE_PATH = "web_site/index.html";
const RESYNC_INTERVAL_MS = 5 * 60 * 1000;
const COUNTDOWN_INTERVAL_MS = 1000;
const COUNTDOWN_DISPLAY_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const TICKETING_START_NOTICE_DURATION_MS = 10 * 1000;
const KOREAN_DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  dayBefore: true,
  sameDay9am: true,
  minutes10: true,
  minutes5: true,
  minutes3: true,
  minute1: true
});
const SCHEDULE_STATUS_LABELS = {
  upcoming: "예매 예정",
  "in-progress": "예매 진행 중",
  ended: "종료"
};
const SCHEDULE_OVERALL_LABELS = {
  upcoming: "예정",
  "in-progress": "예매중",
  ended: "예매종료"
};
const SERVER_TIME_STORAGE_KEY = "serverTimeMeasurements";
const SCHEDULES_STORAGE_KEY = "schedules";
const OTHER_SITE_ID = "other";
const WEB_SCHEDULE_SOURCE = "ticketpick";
// 직접 등록한 포스터는 저장 용량을 아끼려고 작은 JPEG 썸네일로 줄여 저장한다.
const SCHEDULE_POSTER_MAX_WIDTH = 160;
const SCHEDULE_POSTER_MAX_HEIGHT = 220;
const SCHEDULE_POSTER_JPEG_QUALITY = 0.82;
const SCHEDULE_POSTER_MAX_DATA_URL_LENGTH = 200000;
const SCHEDULE_POSTER_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const dateElement = document.querySelector("#korean-date");
const timeElement = document.querySelector("#korean-time");
const statusElement = document.querySelector("#panel-status");
const timeSyncButton = document.querySelector("#time-sync-button");
const clockChimeToggle = document.querySelector("#clock-chime-toggle");
const clockChimeNoticeElement = document.querySelector("#clock-chime-notice");
const CLOCK_CHIME_NOTICES = {
  enabled: "30분, 정각 알림이 켜져 있습니다.",
  blocked: "소리가 막혔어요. 패널을 한 번 눌러 주세요.",
  loadError: "알림음 설정을 불러오지 못했습니다.",
  saveError: "알림음 설정을 저장하지 못했습니다."
};
const clockChimePlayer = createClockChimePlayer();
// 표준시간 수동 동기화 후 다시 누를 수 있을 때까지의 대기 시간(연타 방지).
const MANUAL_SYNC_COOLDOWN_MS = 30 * 1000;
const SYNC_STATUS_INTERVAL_MS = 1000;
const serverSiteElement = document.querySelector("#server-time-site");
const serverTimeElement = document.querySelector("#server-time-clock");
const serverTimeNoteElement = document.querySelector("#server-time-note");
const serverStatusElement = document.querySelector("#server-time-status");
const serverLastMeasurementElement = document.querySelector("#server-time-last");
const serverMeasureButton = document.querySelector("#server-time-measure");
const siteShortcutButtons = document.querySelectorAll("[data-site-id]");
const homepageLinkButton = document.querySelector("#homepage-link");
const homepageLinkError = document.querySelector("#homepage-link-error");
const scheduleForm = document.querySelector("#schedule-form");
const scheduleTitleInput = document.querySelector("#schedule-title");
const scheduleSiteSelect = document.querySelector("#schedule-site");
const scheduleOtherSiteField = document.querySelector("#schedule-other-site-field");
const scheduleSiteUrlInput = document.querySelector("#schedule-site-url");
const scheduleGeneralPhaseContainer = document.querySelector("#schedule-general-phase");
const schedulePresalePhaseContainer = document.querySelector("#schedule-presale-phase");
const schedulePresaleCheckbox = document.querySelector("#schedule-presale-enabled");
const scheduleExtraCheckbox = document.querySelector("#schedule-extra-enabled");
const scheduleExtraElement = document.querySelector("#schedule-extra");
const scheduleExtraList = document.querySelector("#schedule-extra-list");
const scheduleExtraAddButton = document.querySelector("#schedule-extra-add");
const schedulePhaseTemplate = document.querySelector("#schedule-phase-template");
const scheduleMemoInput = document.querySelector("#schedule-memo");
const schedulePosterElement = document.querySelector("#schedule-poster");
const schedulePosterPreview = document.querySelector("#schedule-poster-preview");
const schedulePosterHint = document.querySelector("#schedule-poster-hint");
const schedulePosterFileInput = document.querySelector("#schedule-poster-file");
const schedulePosterRemoveButton = document.querySelector("#schedule-poster-remove");
const scheduleFormStatus = document.querySelector("#schedule-form-status");
const scheduleSubmitButton = document.querySelector("#schedule-submit");
const scheduleCancelButton = document.querySelector("#schedule-cancel");
const scheduleAddToggle = document.querySelector("#schedule-add-toggle");
const scheduleListElement = document.querySelector("#schedule-list");
const scheduleListEmptyElement = document.querySelector("#schedule-list-empty");
const scheduleStatusButtons = document.querySelectorAll("[data-schedule-status]");
const favoriteListStatus = document.querySelector("#favorite-list-status");
const favoriteListItems = document.querySelector("#favorite-list-items");
const favoriteAddToggle = document.querySelector("#favorite-add-toggle");
const favoriteForm = document.querySelector("#favorite-form");
const favoriteFormStatus = document.querySelector("#favorite-form-status");
const favoriteTitleInput = document.querySelector("#favorite-title");
const favoriteVenueInput = document.querySelector("#favorite-venue");
const favoriteStartDateInput = document.querySelector("#favorite-start-date");
const favoriteEndDateInput = document.querySelector("#favorite-end-date");
const favoriteBookingUrlInput = document.querySelector("#favorite-booking-url");
const favoriteSubmitButton = document.querySelector("#favorite-submit");
const favoriteCancelButton = document.querySelector("#favorite-cancel");
const PANEL_LIST_PAGE_SIZE = 5;
const FAVORITE_STATUS_LABELS = Object.freeze({ live: "공연 중", upcoming: "공연 예정", ended: "공연 종료" });
const favoriteStatusButtons = document.querySelectorAll("[data-favorite-status]");
let selectedFavoriteStatus = "all";
const favoriteListPager = { element: document.querySelector("#favorite-list-pager"), page: 1 };
const scheduleListPager = { element: document.querySelector("#schedule-list-pager"), page: 1 };
const panelPageButtons = document.querySelectorAll("[data-panel-page-target]");
const panelPageElements = document.querySelectorAll("[data-panel-page]");
const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long"
});
const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});
const scheduleDateTimeFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const scheduleInputFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const measurementDateFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});

let clockReference = null;
let serverTimeReference = null;
let selectedTab = null;
let selectedSite = null;
let siteRecord = null;
let animationFrameId = null;
let resyncIntervalId = null;
let countdownIntervalId = null;
let isVisible = false;
let isSyncing = false;
// 표준시간 동기화 표시 상태: "syncing" | "ok" | "fallback"(마지막 기준 사용) | "computer"(컴퓨터 시간)
let timeSyncState = "syncing";
let lastTimeSyncSuccessAtMs = null;
let manualSyncCooldownUntilMs = 0;
let syncStatusIntervalId = null;
let clockHighlightLevel = 0;
let isClockChimeEnabled = false;
let lastClockRenderUnixMs = null;
let lastClockChimeMark = null;
// null 또는 CLOCK_CHIME_NOTICES의 오류 키(blocked, loadError, saveError)
let clockChimeProblem = null;
let isRequestingMeasurement = false;
let requestError = null;
let schedules = [];
let editingScheduleId = null;
let isSavingSchedule = false;
let selectedScheduleStatus = "upcoming";
let favorites = [];
const pendingFavoriteIds = new Set();
const expandedFavoriteIds = new Set();
const expandedScheduleIds = new Set();
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const scheduleCountdownElements = new Map();
const scheduleStatuses = new Map();

function selectPanelPage(pageName) {
  const selectedPage = Array.from(panelPageElements)
    .find((page) => page.dataset.panelPage === pageName);
  if (!selectedPage) {
    console.error("사이드 패널 페이지를 찾을 수 없습니다.", pageName);
    return;
  }

  panelPageElements.forEach((page) => {
    page.hidden = page !== selectedPage;
  });
  panelPageButtons.forEach((button) => {
    button.setAttribute(
      "aria-current",
      button.dataset.panelPageTarget === pageName ? "page" : "false"
    );
  });
}

function getSafePerformanceImageUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function parsePeriodDayNumber(text) {
  const match = /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/.exec(text || "");
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

// 공연 기간("2026.11.01 ~ 2026.11.30")을 한국 날짜 기준 오늘과 비교한다.
// 종료일이 지났으면 ended, 시작 전이면 upcoming, 시작했으면 live.
// 시작일이 "미정"이거나 기간을 읽을 수 없으면 null(전체에서만 보임).
function getPerformanceStatus(period, nowMs) {
  if (typeof period !== "string" || !period.trim()) {
    return null;
  }
  const [startText, endText] = period.includes("~") ? period.split("~") : [period, period];
  const startDay = parsePeriodDayNumber(startText);
  const endDay = parsePeriodDayNumber(endText);
  const today = getKoreanDayNumber(nowMs);
  if (endDay !== null && today > endDay) {
    return "ended";
  }
  if (startDay === null) {
    return null;
  }
  return today < startDay ? "upcoming" : "live";
}

function createPerformanceListItem(performance, actionElements = [], isEnded = false) {
  const item = document.createElement("li");
  item.className = `performance-list__item${isEnded ? " is-ended" : ""}`;

  const poster = document.createElement("div");
  poster.className = "performance-list__poster";
  const imageUrl = getSafeSchedulePosterUrl(performance.poster);
  if (imageUrl) {
    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = `${performance.title || "공연"} 포스터`;
    image.loading = "lazy";
    image.addEventListener("error", () => {
      poster.textContent = "포스터 없음";
    }, { once: true });
    poster.append(image);
  } else {
    poster.textContent = "포스터 없음";
  }
  item.append(poster);

  const details = document.createElement("div");
  details.className = "performance-list__details";

  const title = document.createElement("h3");
  title.className = "performance-list__title";
  title.textContent = performance.title || "공연명 정보 없음";
  if (performance.source === MANUAL_FAVORITE_SOURCE) {
    const manualTag = document.createElement("span");
    manualTag.className = "performance-list__manual";
    manualTag.textContent = "직접 추가";
    details.append(manualTag);
  }
  if (isEnded) {
    const endedBadge = document.createElement("span");
    endedBadge.className = "performance-list__ended";
    endedBadge.textContent = "공연 종료";
    details.append(endedBadge);
  }
  details.append(title);

  if (typeof performance.genre === "string" && performance.genre.trim()) {
    const genre = document.createElement("p");
    genre.className = "performance-list__detail";
    genre.textContent = `장르: ${performance.genre.trim()}`;
    details.append(genre);
  }

  const venue = document.createElement("p");
  venue.className = "performance-list__detail";
  venue.textContent = `장소: ${performance.venue || "정보 없음"}`;
  details.append(venue);

  const period = document.createElement("p");
  period.className = "performance-list__detail";
  period.textContent = `기간: ${performance.period || "정보 없음"}`;
  details.append(period);

  if (actionElements.length > 0) {
    const actions = document.createElement("div");
    actions.className = "performance-list__actions";
    actions.append(...actionElements);
    details.append(actions);
  }

  item.append(details);
  return item;
}

function createHeartIcon() {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z");
  svg.append(path);
  return svg;
}

function createFavoriteRemoveButton(favorite) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "performance-list__favorite";
  button.setAttribute("aria-label", `${favorite.title} 관심 공연 해제`);
  button.setAttribute("aria-pressed", "true");
  button.disabled = pendingFavoriteIds.has(favorite.id);
  button.append(createHeartIcon());
  button.addEventListener("click", () => {
    void removeFavoriteFromPanel(favorite.id);
  });
  return button;
}

// 예매처 목록은 기본으로 접어 두고, 예매처 보기 버튼을 누를 때만 펼친다.
function createBookingToggle(favorite, panelId) {
  const isExpanded = expandedFavoriteIds.has(favorite.id);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "performance-list__action performance-list__toggle";
  button.textContent = isExpanded ? "예매처 닫기" : "예매처 보기";
  button.setAttribute("aria-expanded", String(isExpanded));
  button.setAttribute("aria-controls", panelId);
  button.addEventListener("click", () => {
    if (expandedFavoriteIds.has(favorite.id)) {
      expandedFavoriteIds.delete(favorite.id);
    } else {
      expandedFavoriteIds.add(favorite.id);
    }
    renderFavoriteList();
  });
  return button;
}

function createBookingPanel(favorite, panelId) {
  const panel = document.createElement("div");
  panel.className = "performance-list__booking";
  panel.id = panelId;
  panel.hidden = !expandedFavoriteIds.has(favorite.id);
  if (favorite.bookingLinks.length === 0) {
    const noBooking = document.createElement("p");
    noBooking.className = "performance-list__detail";
    noBooking.textContent = "KOPIS에 등록된 예매처 정보가 없습니다.";
    panel.append(noBooking);
  } else {
    panel.append(...favorite.bookingLinks.map(createBookingLink));
  }
  return panel;
}

function createNoBookingNote() {
  const note = document.createElement("span");
  note.className = "performance-list__no-booking";
  note.textContent = "예매처 주소 없음";
  return note;
}

function createBookingLink(bookingLink) {
  const link = document.createElement("a");
  link.className = "performance-list__action performance-list__action--booking";
  link.href = bookingLink.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = bookingLink.label || `${bookingLink.name} 예매 ↗`;
  return link;
}

function showFavoriteListStatus(message, state) {
  favoriteListStatus.textContent = message;
  favoriteListStatus.dataset.state = state || "";
  favoriteListStatus.hidden = !message;
}

// 목록을 5개씩 나눠 현재 페이지 항목만 돌려준다. 항목이 줄어 페이지가 사라지면 마지막 페이지로 맞춘다.
function getPagedItems(items, pager) {
  const totalPages = Math.max(1, Math.ceil(items.length / PANEL_LIST_PAGE_SIZE));
  pager.page = Math.min(Math.max(1, pager.page), totalPages);
  pager.element.hidden = totalPages <= 1;
  pager.element.querySelector(".list-pager__status").textContent = `${pager.page} / ${totalPages}`;
  pager.element.querySelector('[data-pager-step="-1"]').disabled = pager.page <= 1;
  pager.element.querySelector('[data-pager-step="1"]').disabled = pager.page >= totalPages;
  const start = (pager.page - 1) * PANEL_LIST_PAGE_SIZE;
  return items.slice(start, start + PANEL_LIST_PAGE_SIZE);
}

function bindListPager(pager, render, listElement) {
  pager.element.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pager-step]");
    if (!button || button.disabled) {
      return;
    }
    pager.page += Number(button.dataset.pagerStep);
    render();
    listElement.scrollIntoView({ block: "start", behavior: "smooth" });
  });
}

function renderFavoriteList() {
  // 최근에 담은 순서를 유지하되, 공연 기간이 끝난 공연은 맨 뒤로 보낸다.
  const nowMs = getCurrentUnixMs();
  const statuses = new Map(favorites.map((favorite) => [favorite.id, getPerformanceStatus(favorite.period, nowMs)]));
  const endedIds = new Set(favorites.filter((favorite) => statuses.get(favorite.id) === "ended").map((favorite) => favorite.id));
  const orderedFavorites = favorites.slice().reverse()
    .filter((favorite) => selectedFavoriteStatus === "all" || statuses.get(favorite.id) === selectedFavoriteStatus)
    .sort((first, second) => Number(endedIds.has(first.id)) - Number(endedIds.has(second.id)));
  const sortedFavorites = getPagedItems(orderedFavorites, favoriteListPager);
  favoriteListItems.replaceChildren(
    ...sortedFavorites.map((favorite) => {
      const panelId = `favorite-booking-${favorite.id}`;
      const isEnded = endedIds.has(favorite.id);
      // 직접 추가한 공연은 예매처가 하나뿐이라 접고 펼칠 필요 없이 바로 여는 버튼을 둔다.
      if (favorite.source === MANUAL_FAVORITE_SOURCE) {
        const [bookingLink] = favorite.bookingLinks;
        return createPerformanceListItem(favorite, [
          bookingLink ? createBookingLink({ ...bookingLink, label: `${bookingLink.name} 바로가기 ↗` }) : createNoBookingNote(),
          createFavoriteRemoveButton(favorite)
        ], isEnded);
      }
      return createPerformanceListItem(favorite, [
        createBookingToggle(favorite, panelId),
        createFavoriteRemoveButton(favorite),
        createBookingPanel(favorite, panelId)
      ], isEnded);
    })
  );
  if (favoriteListStatus.dataset.state !== "error") {
    let emptyMessage = "";
    if (favorites.length === 0) {
      emptyMessage = "관심 공연이 없습니다. TICKET MATE 홈페이지에서 관심 공연을 추가해 보세요.";
    } else if (orderedFavorites.length === 0) {
      emptyMessage = `${FAVORITE_STATUS_LABELS[selectedFavoriteStatus]}인 관심 공연이 없습니다.`;
    }
    showFavoriteListStatus(emptyMessage, "");
  }
}

async function requestPerformanceMessage(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.success) {
    throw new Error(response?.message || "공연 정보를 처리하지 못했습니다.");
  }
  return response;
}

function setFavoriteFormOpen(isOpen) {
  favoriteForm.hidden = !isOpen;
  favoriteAddToggle.hidden = isOpen;
  favoriteAddToggle.setAttribute("aria-expanded", String(isOpen));
}

function resetFavoriteForm() {
  setFavoriteFormOpen(false);
  favoriteForm.reset();
  favoritePosterInput.set("");
}

function openFavoriteForm() {
  resetFavoriteForm();
  showFavoriteFormMessage("", "");
  setFavoriteFormOpen(true);
  favoriteTitleInput.focus();
}

function readFavoriteForm() {
  const values = {
    title: favoriteTitleInput.value.trim(),
    venue: favoriteVenueInput.value.trim(),
    startDate: favoriteStartDateInput.value,
    endDate: favoriteEndDateInput.value,
    bookingUrl: favoriteBookingUrlInput.value.trim(),
    poster: favoritePosterInput.get()
  };
  if (!values.title) {
    return { error: "공연명을 입력해 주세요.", field: favoriteTitleInput };
  }
  if (values.startDate && values.endDate && values.startDate > values.endDate) {
    return { error: "공연 종료일은 시작일과 같거나 이후여야 합니다.", field: favoriteEndDateInput };
  }
  if (values.bookingUrl && !getSafePerformanceImageUrl(values.bookingUrl)) {
    return { error: "예매처 주소는 http:// 또는 https://로 시작하는 주소여야 합니다.", field: favoriteBookingUrlInput };
  }
  return { values };
}

// 저장은 서비스 워커가 한다. 홈페이지에서 추가하는 관심 공연과 쓰기가 겹치지 않게 하기 위해서다.
async function saveManualFavorite(event) {
  event.preventDefault();
  const { values, error, field } = readFavoriteForm();
  if (error) {
    showFavoriteFormMessage(error, "error");
    field.focus();
    return;
  }

  favoriteSubmitButton.disabled = true;
  try {
    const response = await requestPerformanceMessage({ type: "FAVORITES_ADD_MANUAL", favorite: values });
    favorites = validateFavoriteList(response.favorites);
    favoriteListPager.page = 1;
    resetFavoriteForm();
    showFavoriteFormMessage(`'${values.title}'을(를) 관심 공연에 추가했습니다.`, "success");
    renderFavoriteList();
  } catch (saveError) {
    showFavoriteFormMessage(`공연을 추가하지 못했습니다: ${saveError.message}`, "error");
    console.error("관심 공연을 직접 추가하지 못했습니다.", saveError);
  } finally {
    favoriteSubmitButton.disabled = false;
  }
}

async function removeFavoriteFromPanel(performanceId) {
  if (pendingFavoriteIds.has(performanceId)) {
    return;
  }

  pendingFavoriteIds.add(performanceId);
  renderFavoriteList();
  showFavoriteListStatus("", "");
  try {
    const response = await requestPerformanceMessage({
      type: "FAVORITES_REMOVE",
      performanceId
    });
    favorites = validateFavoriteList(response.favorites);
  } catch (error) {
    showFavoriteListStatus(`관심 공연을 해제하지 못했습니다: ${error.message}`, "error");
    console.error("관심 공연을 해제하지 못했습니다.", error);
  } finally {
    pendingFavoriteIds.delete(performanceId);
    renderFavoriteList();
  }
}

async function loadFavorites() {
  try {
    favorites = await getFavorites();
  } catch (error) {
    favorites = [];
    showFavoriteListStatus(`관심 공연을 불러오지 못했습니다: ${error.message}`, "error");
    console.error("관심 공연을 불러오지 못했습니다.", error);
  }
  renderFavoriteList();
}

function formatTime(unixMs) {
  const date = new Date(unixMs);
  const parts = timeFormatter.formatToParts(date);
  const partValue = (type) => parts.find((part) => part.type === type).value;
  const milliseconds = String(Math.floor(unixMs % 1000)).padStart(3, "0");

  return `${partValue("hour")}:${partValue("minute")}:${partValue("second")}.${milliseconds}`;
}

// 매시 30분·정각 10초 전부터 1초마다 한 단계씩 시계 숫자를 흰색에서 분홍으로 진하게 바꾼다.
// 한국 시간은 UTC와 정시 단위로만 차이 나므로 Unix 시각의 분·초를 그대로 쓴다.
const CLOCK_HIGHLIGHT_PERIOD_SECONDS = 30 * 60;
const CLOCK_CHIME_PERIOD_MS = CLOCK_HIGHLIGHT_PERIOD_SECONDS * 1000;
const CLOCK_HIGHLIGHT_STEPS = 10;
const CLOCK_HIGHLIGHT_FROM_RGB = [255, 255, 255];
const CLOCK_HIGHLIGHT_TO_RGB = [255, 79, 163];

function getClockHighlightLevel(unixMs) {
  const secondInPeriod = Math.floor(unixMs / 1000) % CLOCK_HIGHLIGHT_PERIOD_SECONDS;
  const secondsLeft = CLOCK_HIGHLIGHT_PERIOD_SECONDS - secondInPeriod;
  return secondsLeft <= CLOCK_HIGHLIGHT_STEPS ? CLOCK_HIGHLIGHT_STEPS + 1 - secondsLeft : 0;
}

function getClockHighlightColor(level) {
  const ratio = level / CLOCK_HIGHLIGHT_STEPS;
  const channels = CLOCK_HIGHLIGHT_FROM_RGB.map((from, index) =>
    Math.round(from + (CLOCK_HIGHLIGHT_TO_RGB[index] - from) * ratio));
  return `rgb(${channels.join(", ")})`;
}

function renderClockHighlight(unixMs) {
  const level = getClockHighlightLevel(unixMs);
  if (level === clockHighlightLevel) {
    return;
  }
  clockHighlightLevel = level;
  timeElement.style.color = level === 0 ? "" : getClockHighlightColor(level);
}

function renderClock() {
  const unixMs = clockReference
    ? clockReference.unixMs + (performance.now() - clockReference.performanceMs)
    : Date.now();
  const date = new Date(unixMs);

  dateElement.textContent = dateFormatter.format(date);
  timeElement.textContent = formatTime(unixMs);
  timeElement.dateTime = date.toISOString();
  renderClockHighlight(unixMs);
  playClockChimeIfDue(unixMs);
}

function playClockChimeIfDue(unixMs) {
  const previousUnixMs = lastClockRenderUnixMs;
  lastClockRenderUnixMs = unixMs;
  if (!isClockChimeEnabled || !isClockChimeMoment(previousUnixMs, unixMs)) {
    return;
  }
  // 재동기화로 시각이 경계 앞뒤로 살짝 흔들려도 같은 30분·정각에 두 번 울리지 않게 한다.
  const chimeMark = Math.floor(unixMs / CLOCK_CHIME_PERIOD_MS);
  if (chimeMark === lastClockChimeMark) {
    return;
  }
  lastClockChimeMark = chimeMark;
  void playClockChime();
}

async function playClockChime() {
  try {
    const played = await clockChimePlayer.play();
    clockChimeProblem = played ? null : "blocked";
  } catch (error) {
    clockChimeProblem = "blocked";
    console.error("알림음을 재생하지 못했습니다.", error);
  }
  renderClockChime();
}

// 켜져 있으면 안내 문구를 보이고, 꺼져 있으면 숨긴다. 오류는 켜짐 여부와 관계없이 보인다.
function renderClockChime() {
  clockChimeToggle.setAttribute("aria-pressed", String(isClockChimeEnabled));
  const isBlockedWhileOff = clockChimeProblem === "blocked" && !isClockChimeEnabled;
  const noticeKey = clockChimeProblem && !isBlockedWhileOff
    ? clockChimeProblem
    : (isClockChimeEnabled ? "enabled" : null);
  clockChimeNoticeElement.hidden = noticeKey === null;
  clockChimeNoticeElement.dataset.state = noticeKey === "enabled" ? "enabled" : "problem";
  clockChimeNoticeElement.textContent = noticeKey ? CLOCK_CHIME_NOTICES[noticeKey] : "";
}

async function loadClockChimeSetting() {
  try {
    isClockChimeEnabled = await getClockChimeEnabled();
  } catch (error) {
    isClockChimeEnabled = false;
    clockChimeProblem = "loadError";
    console.error("알림음 설정을 불러오지 못했습니다.", error);
  }
  renderClockChime();
}

async function toggleClockChime() {
  const nextEnabled = !isClockChimeEnabled;
  isClockChimeEnabled = nextEnabled;
  clockChimeProblem = null;
  renderClockChime();
  if (nextEnabled) {
    // 버튼을 누른 지금이 사용자 동작이라, 이때 오디오를 깨워 두어야 나중에 소리가 난다.
    clockChimePlayer.unlock().catch((error) => {
      console.error("알림음 오디오를 준비하지 못했습니다.", error);
    });
  }
  try {
    await setClockChimeEnabled(nextEnabled);
  } catch (error) {
    isClockChimeEnabled = !nextEnabled;
    clockChimeProblem = "saveError";
    renderClockChime();
    console.error("알림음 설정을 저장하지 못했습니다.", error);
  }
}

function renderServerTime() {
  if (!serverTimeReference || siteRecord?.status !== "success") {
    serverTimeElement.textContent = "--:--:--.---";
    serverTimeElement.dateTime = "";
    return;
  }

  const unixMs = serverTimeReference.unixMs
    + (performance.now() - serverTimeReference.performanceMs);
  const date = new Date(unixMs);

  serverTimeElement.textContent = formatTime(unixMs);
  serverTimeElement.dateTime = date.toISOString();
}

function renderClockFrame() {
  if (!isVisible) {
    return;
  }

  renderClock();
  renderServerTime();
  animationFrameId = requestAnimationFrame(renderClockFrame);
}

function formatSyncAge(elapsedMs) {
  const minutes = Math.floor(elapsedMs / 60000);
  return minutes < 1 ? "방금" : `${minutes}분 전`;
}

function createSyncDot(state) {
  const dot = document.createElement("span");
  dot.className = `clock__sync-dot clock__sync-dot--${state}`;
  dot.setAttribute("aria-hidden", "true");
  dot.textContent = "●";
  return dot;
}

// 상태 문구와 다시 맞추기 버튼을 현재 상태에 맞게 그린다. 패널이 보이는 동안 1초마다 호출된다.
function renderTimeSyncStatus() {
  const nowMs = Date.now();
  if (timeSyncState === "syncing") {
    statusElement.replaceChildren("표준시간 동기화 중...");
  } else if (timeSyncState === "ok") {
    statusElement.replaceChildren(
      createSyncDot("ok"),
      ` 표준시간 동기화 완료 · ${formatSyncAge(nowMs - lastTimeSyncSuccessAtMs)}`
    );
  } else {
    statusElement.replaceChildren(
      createSyncDot("fail"),
      timeSyncState === "fallback" ? " 동기화 실패 · 마지막 동기화 기준" : " 동기화 실패 · 컴퓨터 시간 기준"
    );
  }

  const cooldownSeconds = Math.ceil((manualSyncCooldownUntilMs - nowMs) / 1000);
  const isFailed = timeSyncState === "fallback" || timeSyncState === "computer";
  timeSyncButton.classList.toggle("is-retry", isFailed && cooldownSeconds <= 0);
  timeSyncButton.classList.toggle("is-syncing", timeSyncState === "syncing");
  if (timeSyncState === "syncing") {
    timeSyncButton.disabled = true;
    timeSyncButton.replaceChildren(createSyncIcon(), " 맞추는 중");
  } else if (cooldownSeconds > 0) {
    timeSyncButton.disabled = true;
    timeSyncButton.textContent = `↻ ${cooldownSeconds}초 후`;
  } else {
    timeSyncButton.disabled = false;
    timeSyncButton.textContent = isFailed ? "다시 시도" : "↻ 다시 맞추기";
  }
}

function createSyncIcon() {
  const icon = document.createElement("span");
  icon.className = "clock__sync-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "↻";
  return icon;
}

async function synchronizeTimeManually() {
  if (isSyncing || Date.now() < manualSyncCooldownUntilMs) {
    return;
  }
  await synchronizeTime();
  manualSyncCooldownUntilMs = Date.now() + MANUAL_SYNC_COOLDOWN_MS;
  renderTimeSyncStatus();
}

async function synchronizeTime() {
  if (isSyncing) {
    return;
  }

  isSyncing = true;
  timeSyncState = "syncing";
  renderTimeSyncStatus();

  try {
    const response = await chrome.runtime.sendMessage({
      type: "SYNCHRONIZE_KOREAN_TIME"
    });
    if (response?.ok && Number.isFinite(response.unixMs)) {
      clockReference = {
        unixMs: response.unixMs,
        performanceMs: performance.now()
      };
      timeSyncState = "ok";
      lastTimeSyncSuccessAtMs = Date.now();
      return;
    }

    // 실패해도 서비스 워커의 마지막 유효 기준점을 이어서 사용한다.
    if (Number.isFinite(response?.unixMs)) {
      clockReference = {
        unixMs: response.unixMs,
        performanceMs: performance.now()
      };
    }
    throw new Error(response?.message || "한국 표준시간 동기화에 실패했습니다.");
  } catch (error) {
    // 패널이 이미 가진 기준점도 유효하므로, 기준점이 전혀 없을 때만 컴퓨터 시간으로 전환한다.
    timeSyncState = clockReference ? "fallback" : "computer";
    console.error("한국 표준시간 동기화에 실패했습니다.", error);
  } finally {
    isSyncing = false;
    renderTimeSyncStatus();
  }
}

function renderSiteRecord() {
  serverTimeReference = null;
  serverTimeElement.hidden = true;
  serverTimeNoteElement.hidden = true;
  serverStatusElement.hidden = true;
  serverLastMeasurementElement.hidden = true;

  if (!selectedSite) {
    serverSiteElement.textContent = "지원하지 않는 사이트";
    serverMeasureButton.textContent = "지원하지 않는 사이트입니다";
    serverMeasureButton.disabled = true;
    renderServerTime();
    return;
  }

  serverSiteElement.textContent = selectedSite.name;
  if (!siteRecord || siteRecord.status === "idle") {
    serverMeasureButton.textContent = "측정하기";
    serverMeasureButton.disabled = isRequestingMeasurement;
    serverTimeElement.textContent = "--:--:--.---";
    serverTimeElement.dateTime = "";
    if (requestError) {
      serverStatusElement.textContent = requestError;
      serverStatusElement.hidden = false;
    }

    return;
  }

  if (siteRecord.status === "measuring") {
    serverMeasureButton.textContent = "측정 중...";
    serverMeasureButton.disabled = true;
    return;
  }

  serverMeasureButton.textContent = "다시 측정하기";
  serverMeasureButton.disabled = isRequestingMeasurement;

  const lastMeasurement = siteRecord?.lastMeasurement;
  if (siteRecord.status === "success" && lastMeasurement && Number.isFinite(lastMeasurement.observedAtMs)) {
    serverTimeElement.hidden = false;
    serverTimeNoteElement.hidden = false;
    serverLastMeasurementElement.hidden = false;
    const observedAt = new Date(lastMeasurement.observedAtMs);
    serverLastMeasurementElement.textContent =
      `마지막 측정: ${measurementDateFormatter.format(observedAt)} · 왕복 ${Math.round(lastMeasurement.roundTripMs)} ms`;

    const elapsedMs = Math.max(0, Date.now() - lastMeasurement.observedAtMs);
    serverTimeReference = {
      unixMs: lastMeasurement.serverTimeMs + elapsedMs,
      performanceMs: performance.now()
    };
  } else if (siteRecord.status === "failure") {
    serverStatusElement.textContent = siteRecord.error || "서버 시간 측정에 실패했습니다.";
    serverStatusElement.hidden = false;
    serverTimeNoteElement.hidden = false;
  }

  renderServerTime();
}

function initializeScheduleSiteOptions() {
  for (const site of TICKETING_SITES) {
    const option = document.createElement("option");
    option.value = site.id;
    option.textContent = site.name;
    scheduleSiteSelect.append(option);
  }

  const otherOption = document.createElement("option");
  otherOption.value = OTHER_SITE_ID;
  otherOption.textContent = "기타";
  scheduleSiteSelect.append(otherOption);
}

function showScheduleFormMessage(message, state) {
  scheduleFormStatus.textContent = message;
  scheduleFormStatus.dataset.state = state || "";
  scheduleFormStatus.hidden = !message;
}

function updateOtherSiteField() {
  const isOtherSite = scheduleSiteSelect.value === OTHER_SITE_ID;
  scheduleOtherSiteField.hidden = !isOtherSite;
  scheduleSiteUrlInput.required = isOtherSite;
  if (!isOtherSite) {
    scheduleSiteUrlInput.value = "";
  }
}

function isValidScheduleTime(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return Boolean(match) && Number(match[1]) < 24 && Number(match[2]) < 60;
}

function getScheduleNotificationSettings(settings) {
  return Object.fromEntries(
    Object.entries(DEFAULT_NOTIFICATION_SETTINGS).map(([key, defaultValue]) => [
      key,
      typeof settings?.[key] === "boolean" ? settings[key] : defaultValue
    ])
  );
}

const TIME_PICKER_OPTIONS = {
  period: [
    { value: "AM", label: "오전" },
    { value: "PM", label: "오후" }
  ],
  hour: Array.from({ length: 12 }, (_, index) => {
    const value = String(index + 1).padStart(2, "0");
    return { value, label: value };
  }),
  minute: Array.from({ length: 60 }, (_, index) => {
    const value = String(index).padStart(2, "0");
    return { value, label: value };
  })
};
const timePickers = new Set();
let phaseBlockSequence = 0;
let generalPhaseBlock = null;
let presalePhaseBlock = null;
const extraPhaseBlocks = [];

// 예매 회차마다 하나씩 쓰는 시간 선택기. 오전/오후·01~12시·00~59분을 고르고
// 저장 형식인 24시간 "HH:MM"으로 주고받는다.
function createTimePicker(root, labelId) {
  const button = root.querySelector(".time-picker__display");
  const panel = root.querySelector(".time-picker__panel");
  const text = root.querySelector(".time-picker__text");
  const parts = { period: "", hour: "", minute: "" };
  button.setAttribute("aria-labelledby", labelId);

  panel.querySelectorAll(".time-picker__column").forEach((column) => {
    const part = column.dataset.timePart;
    TIME_PICKER_OPTIONS[part].forEach(({ value, label }) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "time-picker__option";
      option.role = "option";
      option.dataset.timePart = part;
      option.dataset.value = value;
      option.textContent = label;
      column.append(option);
    });
  });

  const picker = {
    root,
    button,
    isOpen() {
      return !panel.hidden;
    },
    render() {
      const periodLabel = TIME_PICKER_OPTIONS.period.find((option) => option.value === parts.period)?.label;
      text.textContent = `${periodLabel || "--"} ${parts.hour || "--"}:${parts.minute || "--"}`;
      panel.querySelectorAll(".time-picker__option").forEach((option) => {
        option.setAttribute("aria-selected", String(parts[option.dataset.timePart] === option.dataset.value));
      });
    },
    setOpen(isOpen) {
      panel.hidden = !isOpen;
      button.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) {
        panel.querySelectorAll('.time-picker__option[aria-selected="true"]').forEach((option) => {
          option.scrollIntoView({ block: "center" });
        });
      }
    },
    getValue() {
      if (!parts.period || !parts.hour || !parts.minute) {
        return "";
      }
      const hour24 = (Number(parts.hour) % 12) + (parts.period === "PM" ? 12 : 0);
      return `${String(hour24).padStart(2, "0")}:${parts.minute}`;
    },
    setValue(time) {
      const [hourText = "", minuteText = ""] = time ? time.split(":") : [];
      if (hourText === "") {
        Object.assign(parts, { period: "", hour: "", minute: "" });
      } else {
        const hour24 = Number(hourText);
        parts.period = hour24 >= 12 ? "PM" : "AM";
        parts.hour = String(hour24 % 12 || 12).padStart(2, "0");
        parts.minute = minuteText;
      }
      picker.render();
    }
  };

  button.addEventListener("click", () => {
    picker.setOpen(panel.hidden);
  });
  panel.addEventListener("click", (event) => {
    const option = event.target.closest(".time-picker__option");
    if (!option) {
      return;
    }
    parts[option.dataset.timePart] = option.dataset.value;
    picker.render();
  });
  picker.render();
  timePickers.add(picker);
  return picker;
}

function closeTimePickers() {
  timePickers.forEach((picker) => picker.setOpen(false));
}

function createPhaseBlock(kind, phaseId) {
  phaseBlockSequence += 1;
  const element = schedulePhaseTemplate.content.firstElementChild.cloneNode(true);
  const timeLabel = element.querySelector("[data-phase-time-label]");
  timeLabel.id = `schedule-phase-time-label-${phaseBlockSequence}`;
  const isExtra = kind === "extra";
  const block = {
    kind,
    phaseId,
    element,
    nameInput: element.querySelector("[data-phase-name]"),
    dateInput: element.querySelector("[data-phase-date]"),
    endDateInput: element.querySelector("[data-phase-end-date]"),
    notificationInputs: element.querySelectorAll("[data-notification-setting]"),
    removeButton: element.querySelector("[data-phase-remove]"),
    timePicker: createTimePicker(element.querySelector(".time-picker"), timeLabel.id)
  };
  element.querySelector(".schedule-phase__legend").textContent = PHASE_KIND_LABELS[kind];
  element.querySelector("[data-phase-name-field]").hidden = !isExtra;
  block.nameInput.required = isExtra;
  block.removeButton.hidden = !isExtra;
  return block;
}

// 숨긴 회차는 disabled로 바꿔 폼 검사와 입력 대상에서 함께 제외한다.
function setPhaseBlockEnabled(block, isEnabled) {
  block.element.hidden = !isEnabled;
  block.element.disabled = !isEnabled;
}

function fillPhaseBlock(block, phase) {
  const dateTime = phase ? getScheduleInputDateTime(phase.ticketingAt) : null;
  block.nameInput.value = typeof phase?.name === "string" ? phase.name : "";
  block.dateInput.value = dateTime?.date || "";
  block.timePicker.setValue(dateTime?.time || "");
  block.endDateInput.value = typeof phase?.ticketingEndDate === "string" ? phase.ticketingEndDate : "";
  const notificationSettings = getScheduleNotificationSettings(phase?.notificationSettings);
  block.notificationInputs.forEach((input) => {
    input.checked = notificationSettings[input.dataset.notificationSetting];
  });
}

function addExtraPhaseBlock(extraSale = null) {
  const block = createPhaseBlock("extra", extraSale?.id || `${EXTRA_PHASE_ID_PREFIX}${crypto.randomUUID()}`);
  fillPhaseBlock(block, extraSale);
  block.removeButton.addEventListener("click", () => removeExtraPhaseBlock(block));
  extraPhaseBlocks.push(block);
  scheduleExtraList.append(block.element);
  return block;
}

function removeExtraPhaseBlock(block) {
  const index = extraPhaseBlocks.indexOf(block);
  if (index >= 0) {
    extraPhaseBlocks.splice(index, 1);
  }
  timePickers.delete(block.timePicker);
  block.element.remove();
  if (extraPhaseBlocks.length === 0 && scheduleExtraCheckbox.checked) {
    scheduleExtraCheckbox.checked = false;
    updateExtraPhaseVisibility();
  }
}

function updatePresalePhaseVisibility() {
  setPhaseBlockEnabled(presalePhaseBlock, schedulePresaleCheckbox.checked);
}

function updateExtraPhaseVisibility() {
  const isEnabled = scheduleExtraCheckbox.checked;
  if (isEnabled && extraPhaseBlocks.length === 0) {
    addExtraPhaseBlock();
  }
  scheduleExtraElement.hidden = !isEnabled;
  extraPhaseBlocks.forEach((block) => setPhaseBlockEnabled(block, isEnabled));
}

function resetSchedulePhaseForm() {
  closeTimePickers();
  fillPhaseBlock(generalPhaseBlock, null);
  fillPhaseBlock(presalePhaseBlock, null);
  schedulePresaleCheckbox.checked = false;
  updatePresalePhaseVisibility();
  extraPhaseBlocks.slice().forEach(removeExtraPhaseBlock);
  scheduleExtraCheckbox.checked = false;
  updateExtraPhaseVisibility();
}

function initializeSchedulePhaseForm() {
  generalPhaseBlock = createPhaseBlock("general", "general");
  scheduleGeneralPhaseContainer.append(generalPhaseBlock.element);
  presalePhaseBlock = createPhaseBlock("presale", "presale");
  schedulePresalePhaseContainer.append(presalePhaseBlock.element);
  resetSchedulePhaseForm();

  schedulePresaleCheckbox.addEventListener("change", updatePresalePhaseVisibility);
  scheduleExtraCheckbox.addEventListener("change", updateExtraPhaseVisibility);
  scheduleExtraAddButton.addEventListener("click", () => {
    addExtraPhaseBlock().nameInput.focus();
  });
  document.addEventListener("click", (event) => {
    timePickers.forEach((picker) => {
      if (picker.isOpen() && !picker.root.contains(event.target)) {
        picker.setOpen(false);
      }
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    const openPicker = Array.from(timePickers).find((picker) => picker.isOpen());
    if (openPicker) {
      openPicker.setOpen(false);
      openPicker.button.focus();
    }
  });
}

function readPhaseBlock(block) {
  const name = block.nameInput.value.trim();
  if (block.kind === "extra" && !name) {
    return { error: "추가예매 명칭을 입력해 주세요. (예: 취소표, 추가 회차, 2차 오픈)" };
  }

  const label = block.kind === "extra" ? `추가예매 '${name}'` : PHASE_KIND_LABELS[block.kind];
  const date = block.dateInput.value;
  const time = block.timePicker.getValue();
  const endDate = block.endDateInput.value;
  if (!isValidScheduleDate(date) || !isValidScheduleTime(time)) {
    return { error: `${label}의 올바른 날짜와 시간을 입력해 주세요.` };
  }
  if (endDate && (!isValidScheduleDate(endDate) || endDate < date)) {
    return { error: `${label}의 예매 종료일은 올바른 날짜이며 예매 시작일과 같거나 이후여야 합니다.` };
  }

  const value = {
    ticketingAt: `${date}T${time}:00+09:00`,
    ticketingEndDate: endDate,
    notificationSettings: Object.fromEntries(
      Array.from(block.notificationInputs, (input) => [input.dataset.notificationSetting, input.checked])
    )
  };
  return block.kind === "extra"
    ? { value: { id: block.phaseId, name, ...value } }
    : { value };
}

function getSafeSchedulePosterUrl(value) {
  if (typeof value !== "string" || !value) {
    return null;
  }
  if (value.startsWith("data:")) {
    return value.length <= SCHEDULE_POSTER_MAX_DATA_URL_LENGTH && SCHEDULE_POSTER_DATA_URL_PATTERN.test(value)
      ? value
      : null;
  }
  return getSafePerformanceImageUrl(value);
}

async function createPosterThumbnail(file) {
  if (!file.type.startsWith("image/")) {
    throw new Error("이미지 파일만 등록할 수 있습니다.");
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, SCHEDULE_POSTER_MAX_WIDTH / bitmap.width, SCHEDULE_POSTER_MAX_HEIGHT / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", SCHEDULE_POSTER_JPEG_QUALITY);
  if (!getSafeSchedulePosterUrl(dataUrl)) {
    throw new Error("이미지를 줄인 뒤에도 크기가 너무 큽니다.");
  }
  return dataUrl;
}

// 포스터 입력 칸: 이미지 붙여넣기·파일 선택, 포스터 칸에서는 이미지 주소 붙여넣기도 받는다.
// 티켓팅 일정 양식과 관심 공연 직접 추가 양식이 함께 쓴다.
function createPosterInput({ form, zone, preview, hint, fileInput, removeButton, showMessage }) {
  let value = "";

  function set(nextValue) {
    value = nextValue || "";
    preview.hidden = !value;
    if (value) {
      preview.src = value;
    } else {
      preview.removeAttribute("src");
    }
    hint.hidden = Boolean(value);
    removeButton.hidden = !value;
  }

  async function applyFile(file) {
    try {
      set(await createPosterThumbnail(file));
      showMessage("", "");
    } catch (error) {
      showMessage(`포스터를 등록하지 못했습니다: ${error.message}`, "error");
      console.error("포스터 이미지를 처리하지 못했습니다.", error);
    }
  }

  // 폼 어디서든 이미지를 붙여넣으면 포스터로 쓴다.
  form.addEventListener("paste", (event) => {
    const imageFile = Array.from(event.clipboardData?.files || []).find((file) => file.type.startsWith("image/"));
    if (imageFile) {
      event.preventDefault();
      void applyFile(imageFile);
      return;
    }
    if (event.target !== zone) {
      return;
    }
    event.preventDefault();
    const imageUrl = getSafePerformanceImageUrl(event.clipboardData?.getData("text/plain").trim());
    if (imageUrl) {
      set(imageUrl);
      showMessage("", "");
    } else {
      showMessage("이미지 또는 이미지 주소를 복사해서 붙여넣어 주세요.", "error");
    }
  });
  fileInput.addEventListener("change", () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (file) {
      void applyFile(file);
    }
  });
  removeButton.addEventListener("click", () => set(""));
  preview.addEventListener("error", () => {
    if (value) {
      showMessage("포스터 이미지를 불러올 수 없습니다. 다른 이미지를 붙여넣어 주세요.", "error");
    }
  });

  return { get: () => value, set };
}

const schedulePosterInput = createPosterInput({
  form: scheduleForm,
  zone: schedulePosterElement,
  preview: schedulePosterPreview,
  hint: schedulePosterHint,
  fileInput: schedulePosterFileInput,
  removeButton: schedulePosterRemoveButton,
  showMessage: showScheduleFormMessage
});

function setSchedulePoster(value) {
  schedulePosterInput.set(value);
}

function showFavoriteFormMessage(message, state) {
  favoriteFormStatus.textContent = message;
  favoriteFormStatus.dataset.state = state || "";
  favoriteFormStatus.hidden = !message;
}

const favoritePosterInput = createPosterInput({
  form: favoriteForm,
  zone: document.querySelector("#favorite-poster"),
  preview: document.querySelector("#favorite-poster-preview"),
  hint: document.querySelector("#favorite-poster-hint"),
  fileInput: document.querySelector("#favorite-poster-file"),
  removeButton: document.querySelector("#favorite-poster-remove"),
  showMessage: showFavoriteFormMessage
});

function getScheduleFormValues() {
  if (!scheduleForm.reportValidity()) {
    showScheduleFormMessage("필수 항목을 입력하고 날짜와 시간을 확인해 주세요.", "error");
    return null;
  }

  const title = scheduleTitleInput.value.trim();
  const site = scheduleSiteSelect.value;
  if (!title || !site) {
    showScheduleFormMessage("공연명과 예매처를 입력해 주세요.", "error");
    return null;
  }

  const enabledPhaseBlocks = [
    generalPhaseBlock,
    ...(schedulePresaleCheckbox.checked ? [presalePhaseBlock] : []),
    ...(scheduleExtraCheckbox.checked ? extraPhaseBlocks : [])
  ];
  const phaseValues = new Map();
  for (const block of enabledPhaseBlocks) {
    const result = readPhaseBlock(block);
    if (result.error) {
      showScheduleFormMessage(result.error, "error");
      return null;
    }
    phaseValues.set(block, result.value);
  }

  let siteUrl = "";
  if (site === OTHER_SITE_ID) {
    siteUrl = scheduleSiteUrlInput.value.trim();
    let parsedUrl;
    try {
      parsedUrl = new URL(siteUrl);
    } catch {
      showScheduleFormMessage("기타 예매처의 올바른 웹 주소를 입력해 주세요.", "error");
      return null;
    }

    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      showScheduleFormMessage("예매처 주소는 HTTP 또는 HTTPS 주소여야 합니다.", "error");
      return null;
    }
  }

  return {
    title,
    site,
    siteUrl,
    general: phaseValues.get(generalPhaseBlock),
    presale: phaseValues.get(presalePhaseBlock) || null,
    extraSales: scheduleExtraCheckbox.checked
      ? extraPhaseBlocks.map((block) => phaseValues.get(block))
      : [],
    poster: schedulePosterInput.get(),
    memo: scheduleMemoInput.value.trim()
  };
}

function getScheduleSiteLabel(schedule) {
  const site = TICKETING_SITES.find((ticketingSite) => ticketingSite.id === schedule.site);
  if (site) {
    return site.name;
  }

  if (schedule.siteUrl) {
    try {
      return new URL(schedule.siteUrl).hostname;
    } catch {
      return "기타 예매처";
    }
  }

  return schedule.site === OTHER_SITE_ID ? "기타 예매처" : "예매처 미지정";
}

function getScheduleInputDateTime(ticketingAt) {
  const unixMs = Date.parse(ticketingAt);
  if (!Number.isFinite(unixMs)) {
    return null;
  }

  const parts = scheduleInputFormatter.formatToParts(new Date(unixMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`
  };
}

function getCurrentUnixMs() {
  return clockReference
    ? clockReference.unixMs + (performance.now() - clockReference.performanceMs)
    : Date.now();
}

function formatCountdown(remainingMs) {
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function getScheduleStatusSignature(schedule, nowMs) {
  return getScheduleOverview(schedule, nowMs).phases
    .map((phase) => `${phase.id}:${phase.status}`)
    .join("|");
}

function updateScheduleCountdowns() {
  const nowMs = getCurrentUnixMs();
  const todayNumber = getKoreanDayNumber(nowMs);
  let hasStatusChanged = false;

  for (const schedule of schedules) {
    const statusSignature = getScheduleStatusSignature(schedule, nowMs);
    if (scheduleStatuses.get(schedule.id) !== statusSignature) {
      scheduleStatuses.set(schedule.id, statusSignature);
      hasStatusChanged = true;
    }
  }

  if (hasStatusChanged) {
    renderScheduleList();
    return;
  }

  for (const scheduleElements of scheduleCountdownElements.values()) {
    const status = getPhaseStatus(scheduleElements, nowMs);
    if (status === "ended") {
      scheduleElements.dayLabel.hidden = true;
      scheduleElements.countdown.hidden = false;
      scheduleElements.countdown.textContent = "종료";
      scheduleElements.countdown.dataset.state = "ended";
      continue;
    }

    const targetMs = Date.parse(scheduleElements.ticketingAt);
    if (!Number.isFinite(targetMs)) {
      scheduleElements.dayLabel.hidden = false;
      scheduleElements.dayLabel.textContent = "일정 확인 필요";
      scheduleElements.dayLabel.dataset.state = "invalid";
      scheduleElements.countdown.hidden = false;
      scheduleElements.countdown.textContent = "예매 시각 정보가 올바르지 않습니다.";
      scheduleElements.countdown.dataset.state = "invalid";
      continue;
    }

    const daysUntil = (getKoreanDayNumber(targetMs) - todayNumber) / KOREAN_DAY_MS;
    const remainingMs = targetMs - nowMs;

    if (remainingMs <= 0) {
      scheduleElements.dayLabel.hidden = true;
      scheduleElements.countdown.hidden = false;
      if (remainingMs > -TICKETING_START_NOTICE_DURATION_MS) {
        scheduleElements.countdown.textContent = "예매 시작!";
        scheduleElements.countdown.dataset.state = "started";
      } else {
        scheduleElements.countdown.textContent = "예매 진행 중";
        scheduleElements.countdown.dataset.state = "in-progress";
      }
    } else if (remainingMs > COUNTDOWN_DISPLAY_THRESHOLD_MS) {
      scheduleElements.dayLabel.hidden = false;
      scheduleElements.dayLabel.textContent = `D-${daysUntil}`;
      scheduleElements.dayLabel.dataset.state = "upcoming";
      scheduleElements.countdown.hidden = true;
    } else {
      scheduleElements.dayLabel.hidden = true;
      scheduleElements.countdown.hidden = false;
      scheduleElements.countdown.textContent =
        `예매 시작까지 ${formatCountdown(remainingMs)}`;
      scheduleElements.countdown.dataset.state = "counting";
    }
  }
}

function createSchedulePhaseTime(phase) {
  const time = document.createElement("time");
  time.className = "schedule-list__time";
  const ticketingAtMs = Date.parse(phase.ticketingAt);
  if (Number.isFinite(ticketingAtMs)) {
    time.dateTime = phase.ticketingAt;
    time.textContent = scheduleDateTimeFormatter.format(new Date(ticketingAtMs));
  } else {
    time.textContent = "예매 날짜와 시간 정보가 올바르지 않습니다.";
  }
  return time;
}

function createScheduleStatusBadge(status) {
  const badge = document.createElement("span");
  badge.className = "schedule-list__badge";
  badge.dataset.status = status;
  badge.textContent = SCHEDULE_OVERALL_LABELS[status];
  return badge;
}

// 대표 회차 외의 일정은 접어 두어 카드가 길어지지 않게 한다.
function createOtherPhasesSection(schedule, otherPhases) {
  const section = document.createElement("div");
  section.className = "schedule-list__others";
  const listId = `schedule-phases-${schedule.id}`;
  const isExpanded = expandedScheduleIds.has(schedule.id);

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "schedule-list__others-toggle";
  toggle.setAttribute("aria-controls", listId);
  toggle.setAttribute("aria-expanded", String(isExpanded));
  toggle.textContent = `다른 예매 일정 ${otherPhases.length}개 ${isExpanded ? "접기 ▴" : "보기 ▾"}`;

  const list = document.createElement("ul");
  list.className = "schedule-list__phases";
  list.id = listId;
  list.hidden = !isExpanded;
  for (const phase of otherPhases) {
    const row = document.createElement("li");
    row.className = "schedule-list__phase-row";
    const label = document.createElement("span");
    label.className = "schedule-list__phase-name";
    label.textContent = phase.label;
    row.append(label, createSchedulePhaseTime(phase), createScheduleStatusBadge(phase.status));
    list.append(row);
  }

  toggle.addEventListener("click", () => {
    if (expandedScheduleIds.has(schedule.id)) {
      expandedScheduleIds.delete(schedule.id);
    } else {
      expandedScheduleIds.add(schedule.id);
    }
    const expanded = expandedScheduleIds.has(schedule.id);
    list.hidden = !expanded;
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.textContent = `다른 예매 일정 ${otherPhases.length}개 ${expanded ? "접기 ▴" : "보기 ▾"}`;
  });
  section.append(toggle, list);
  return section;
}

function createSchedulePoster(schedule) {
  const posterUrl = getSafeSchedulePosterUrl(schedule.poster);
  if (!posterUrl) {
    return null;
  }
  const poster = document.createElement("div");
  poster.className = "schedule-list__poster";
  const image = document.createElement("img");
  image.src = posterUrl;
  image.alt = `${schedule.title || "공연"} 포스터`;
  image.loading = "lazy";
  image.addEventListener("error", () => {
    poster.replaceChildren("포스터를 불러올 수 없음");
  }, { once: true });
  poster.append(image);
  return poster;
}

function renderScheduleList() {
  scheduleListElement.replaceChildren();
  scheduleCountdownElements.clear();
  scheduleStatuses.clear();
  const renderedAtMs = getCurrentUnixMs();
  const overviews = new Map();
  for (const schedule of schedules) {
    const overview = getScheduleOverview(schedule, renderedAtMs);
    overviews.set(schedule.id, overview);
    scheduleStatuses.set(schedule.id, getScheduleStatusSignature(schedule, renderedAtMs));
  }
  const matchingSchedules = schedules.filter((schedule) =>
    overviews.get(schedule.id).status === selectedScheduleStatus
  );
  scheduleListEmptyElement.hidden = matchingSchedules.length > 0;
  scheduleListEmptyElement.textContent = schedules.length === 0
    ? "등록된 일정이 없습니다."
    : `${SCHEDULE_STATUS_LABELS[selectedScheduleStatus]} 일정이 없습니다.`;
  if (matchingSchedules.length === 0) {
    getPagedItems([], scheduleListPager);
    updateScheduleCountdowns();
    return;
  }

  const getRepresentativeTime = (schedule) => {
    const unixMs = Date.parse(overviews.get(schedule.id).representative.ticketingAt);
    return Number.isFinite(unixMs) ? unixMs : Infinity;
  };
  const orderedSchedules = matchingSchedules.slice().sort((first, second) =>
    getRepresentativeTime(first) - getRepresentativeTime(second)
  );
  for (const schedule of getPagedItems(orderedSchedules, scheduleListPager)) {
    const { status, representative, phases } = overviews.get(schedule.id);
    const item = document.createElement("li");
    item.className = "schedule-list__item";
    const summary = document.createElement("div");
    summary.className = "schedule-list__summary";

    const header = document.createElement("div");
    header.className = "schedule-list__header";
    const title = document.createElement("h3");
    title.className = "schedule-list__title";
    title.textContent = schedule.title || "공연명 미입력";
    header.append(title, createScheduleStatusBadge(status));
    summary.append(header);
    if (schedule.source === WEB_SCHEDULE_SOURCE) {
      const source = document.createElement("span");
      source.className = "schedule-list__source";
      source.textContent = "TICKET MATE";
      summary.append(source);
    }

    const site = document.createElement("p");
    site.className = "schedule-list__site";
    site.textContent = getScheduleSiteLabel(schedule);
    summary.append(site);

    const phaseName = document.createElement("p");
    phaseName.className = "schedule-list__phase";
    phaseName.textContent = representative.label;
    summary.append(phaseName, createSchedulePhaseTime(representative));

    const endDate = document.createElement("p");
    endDate.className = "schedule-list__site";
    endDate.textContent = `예매 종료일: ${representative.ticketingEndDate || "미입력"}`;
    summary.append(endDate);

    const dayLabel = document.createElement("p");
    dayLabel.className = "schedule-list__dday";
    dayLabel.hidden = true;
    summary.append(dayLabel);

    const countdown = document.createElement("p");
    countdown.className = "schedule-list__countdown";
    countdown.hidden = true;
    summary.append(countdown);

    const poster = createSchedulePoster(schedule);
    if (poster) {
      const main = document.createElement("div");
      main.className = "schedule-list__main";
      main.append(poster, summary);
      item.append(main);
    } else {
      item.append(summary);
    }
    scheduleCountdownElements.set(schedule.id, {
      ticketingAt: representative.ticketingAt,
      ticketingEndDate: representative.ticketingEndDate,
      dayLabel,
      countdown
    });

    const otherPhases = phases.filter((phase) => phase.id !== representative.id);
    if (otherPhases.length > 0) {
      item.append(createOtherPhasesSection(schedule, otherPhases));
    }

    if (schedule.memo) {
      const memo = document.createElement("p");
      memo.className = "schedule-list__memo";
      memo.textContent = schedule.memo;
      item.append(memo);
    }

    const actions = document.createElement("div");
    actions.className = "schedule-list__actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.textContent = "수정";
    editButton.addEventListener("click", () => editSchedule(schedule.id));
    actions.append(editButton);

    const deleteButton = document.createElement("button");
    deleteButton.className = "schedule-list__delete";
    deleteButton.type = "button";
    deleteButton.textContent = "삭제";
    deleteButton.addEventListener("click", () => deleteSchedule(schedule.id));
    actions.append(deleteButton);
    item.append(actions);
    scheduleListElement.append(item);
  }

  updateScheduleCountdowns();
}

function selectScheduleStatus(status) {
  selectedScheduleStatus = status;
  scheduleListPager.page = 1;
  scheduleStatusButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.scheduleStatus === status));
  });
  renderScheduleList();
}

function isValidStoredPhase(value) {
  return Boolean(value) && typeof value === "object" && typeof value.ticketingAt === "string";
}

// presale·extraSales는 선택 필드라 없는 기존 일정도 그대로 통과한다.
function isValidStoredExtraSales(value) {
  if (!Array.isArray(value)) {
    return false;
  }
  const ids = new Set();
  return value.every((extraSale) => {
    const isValid = isValidStoredPhase(extraSale)
      && typeof extraSale.id === "string"
      && extraSale.id
      && !ids.has(extraSale.id);
    ids.add(extraSale?.id);
    return isValid;
  });
}

function validateScheduleList(value) {
  if (!Array.isArray(value)) {
    throw new Error("저장된 일정 데이터 형식이 올바르지 않습니다.");
  }

  const ids = new Set();
  for (const schedule of value) {
    if (
      !schedule
      || typeof schedule !== "object"
      || typeof schedule.id !== "string"
      || !schedule.id
      || typeof schedule.title !== "string"
      || typeof schedule.ticketingAt !== "string"
      || typeof schedule.site !== "string"
      || (schedule.presale !== undefined && schedule.presale !== null && !isValidStoredPhase(schedule.presale))
      || (schedule.extraSales !== undefined && !isValidStoredExtraSales(schedule.extraSales))
      || (schedule.poster !== undefined && typeof schedule.poster !== "string")
      || ids.has(schedule.id)
    ) {
      throw new Error("저장된 일정 데이터가 올바르지 않습니다.");
    }

    ids.add(schedule.id);
  }

  return value;
}

// 일정 입력 폼은 "일정 직접 추가"나 "수정"을 눌렀을 때만 펼친다.
function setScheduleFormOpen(isOpen) {
  scheduleForm.hidden = !isOpen;
  scheduleAddToggle.hidden = isOpen;
  scheduleAddToggle.setAttribute("aria-expanded", String(isOpen));
}

function openNewScheduleForm() {
  resetScheduleForm();
  setScheduleFormOpen(true);
  scheduleTitleInput.focus();
}

function resetScheduleForm() {
  setScheduleFormOpen(false);
  scheduleForm.reset();
  resetSchedulePhaseForm();
  setSchedulePoster("");
  editingScheduleId = null;
  scheduleSubmitButton.textContent = "일정 등록";
  showScheduleFormMessage("", "");
  updateOtherSiteField();
}

async function loadSchedules() {
  const stored = await chrome.storage.local.get(SCHEDULES_STORAGE_KEY);
  const storedSchedules = stored[SCHEDULES_STORAGE_KEY];
  schedules = storedSchedules === undefined ? [] : validateScheduleList(storedSchedules);
  renderScheduleList();
}

async function saveSchedule(event) {
  event.preventDefault();
  if (isSavingSchedule) {
    return;
  }

  const values = getScheduleFormValues();
  if (!values) {
    return;
  }

  isSavingSchedule = true;
  scheduleSubmitButton.disabled = true;
  const savedScheduleId = editingScheduleId;
  try {
    const stored = await chrome.storage.local.get(SCHEDULES_STORAGE_KEY);
    const currentSchedules = stored[SCHEDULES_STORAGE_KEY] === undefined
      ? schedules
      : stored[SCHEDULES_STORAGE_KEY];
    validateScheduleList(currentSchedules);

    const existingIndex = currentSchedules.findIndex((schedule) => schedule.id === savedScheduleId);
    if (savedScheduleId && existingIndex < 0) {
      throw new Error("수정할 일정을 찾을 수 없습니다. 목록을 새로고침해 주세요.");
    }

    const existingSchedule = existingIndex >= 0 ? currentSchedules[existingIndex] : null;
    const updatedSchedule = {
      id: existingSchedule?.id || crypto.randomUUID(),
      title: values.title,
      ticketingAt: values.general.ticketingAt,
      ticketingEndDate: values.general.ticketingEndDate,
      notificationSettings: values.general.notificationSettings,
      presale: values.presale,
      extraSales: values.extraSales,
      site: values.site,
      siteUrl: values.siteUrl,
      venue: existingSchedule?.venue || "",
      performanceFrom: existingSchedule?.performanceFrom || "",
      performanceTo: existingSchedule?.performanceTo || "",
      performanceTimes: existingSchedule?.performanceTimes || "",
      kopisId: existingSchedule?.kopisId || "",
      poster: values.poster,
      source: existingSchedule?.source || "",
      notified: existingSchedule?.notified || { dayBefore: false, sameDay: false },
      memo: values.memo
    };
    const nextSchedules = currentSchedules.slice();
    if (existingIndex >= 0) {
      nextSchedules[existingIndex] = updatedSchedule;
    } else {
      nextSchedules.push(updatedSchedule);
    }

    await chrome.storage.local.set({ [SCHEDULES_STORAGE_KEY]: nextSchedules });
    schedules = nextSchedules;
    renderScheduleList();
    resetScheduleForm();
    showScheduleFormMessage(
      savedScheduleId ? "일정을 수정했습니다." : "일정을 등록했습니다.",
      "success"
    );
  } catch (error) {
    showScheduleFormMessage(`일정을 저장하지 못했습니다: ${error.message}`, "error");
    console.error("티켓팅 일정을 저장하지 못했습니다.", error);
  } finally {
    isSavingSchedule = false;
    scheduleSubmitButton.disabled = false;
  }
}

function editSchedule(scheduleId) {
  const schedule = schedules.find((item) => item.id === scheduleId);
  if (!schedule) {
    showScheduleFormMessage("수정할 일정을 찾을 수 없습니다.", "error");
    return;
  }

  const presale = isValidStoredPhase(schedule.presale) ? schedule.presale : null;
  const extraSales = Array.isArray(schedule.extraSales) ? schedule.extraSales : [];
  const hasInvalidDateTime = [schedule, ...(presale ? [presale] : []), ...extraSales]
    .some((phase) => !getScheduleInputDateTime(phase.ticketingAt));
  if (hasInvalidDateTime) {
    showScheduleFormMessage("저장된 예매 날짜와 시간이 올바르지 않아 수정할 수 없습니다.", "error");
    return;
  }

  resetSchedulePhaseForm();
  editingScheduleId = schedule.id;
  scheduleTitleInput.value = schedule.title || "";
  const isKnownSite = TICKETING_SITES.some((site) => site.id === schedule.site);
  scheduleSiteSelect.value = isKnownSite ? schedule.site : OTHER_SITE_ID;
  scheduleSiteUrlInput.value = schedule.siteUrl || "";
  fillPhaseBlock(generalPhaseBlock, schedule);
  if (presale) {
    schedulePresaleCheckbox.checked = true;
    fillPhaseBlock(presalePhaseBlock, presale);
    updatePresalePhaseVisibility();
  }
  extraSales.forEach((extraSale) => addExtraPhaseBlock(extraSale));
  scheduleExtraCheckbox.checked = extraSales.length > 0;
  updateExtraPhaseVisibility();
  scheduleMemoInput.value = schedule.memo || "";
  setSchedulePoster(getSafeSchedulePosterUrl(schedule.poster) || "");
  scheduleSubmitButton.textContent = "일정 저장";
  showScheduleFormMessage("", "");
  updateOtherSiteField();
  setScheduleFormOpen(true);
  scheduleForm.scrollIntoView({ block: "start", behavior: "smooth" });
  scheduleTitleInput.focus({ preventScroll: true });
}

async function deleteSchedule(scheduleId) {
  const schedule = schedules.find((item) => item.id === scheduleId);
  if (!schedule || !window.confirm(`'${schedule.title || "공연명 미입력"}' 일정을 삭제하시겠습니까?`)) {
    return;
  }

  try {
    const stored = await chrome.storage.local.get(SCHEDULES_STORAGE_KEY);
    const currentSchedules = stored[SCHEDULES_STORAGE_KEY] === undefined
      ? schedules
      : stored[SCHEDULES_STORAGE_KEY];
    validateScheduleList(currentSchedules);

    const nextSchedules = currentSchedules.filter((item) => item.id !== scheduleId);
    if (nextSchedules.length === currentSchedules.length) {
      throw new Error("삭제할 일정을 찾을 수 없습니다. 목록을 새로고침해 주세요.");
    }

    await chrome.storage.local.set({ [SCHEDULES_STORAGE_KEY]: nextSchedules });
    schedules = nextSchedules;
    renderScheduleList();
    if (editingScheduleId === scheduleId) {
      resetScheduleForm();
    }
    showScheduleFormMessage("일정을 삭제했습니다.", "success");
  } catch (error) {
    showScheduleFormMessage(`일정을 삭제하지 못했습니다: ${error.message}`, "error");
    console.error("티켓팅 일정을 삭제하지 못했습니다.", error);
  }
}

function getRecordForCurrentPage(records) {
  const record = records[selectedSite?.id];
  if (!record || record.tabId !== selectedTab?.id) {
    return null;
  }

  return record.pageIdentity === getPageIdentity(selectedTab?.url || "")
    ? record
    : null;
}

async function refreshSiteRecord() {
  if (!selectedSite) {
    siteRecord = null;
    renderSiteRecord();
    return;
  }

  const stored = await chrome.storage.local.get(SERVER_TIME_STORAGE_KEY);
  const records = stored[SERVER_TIME_STORAGE_KEY] || {};
  siteRecord = getRecordForCurrentPage(records);
  renderSiteRecord();
}

async function refreshSelectedTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const previousTabId = selectedTab?.id;
  const previousPageIdentity = getPageIdentity(selectedTab?.url || "");
  selectedTab = tab || null;
  selectedSite = getSiteForUrl(selectedTab?.url || "");
  if (
    previousTabId !== selectedTab?.id
    || previousPageIdentity !== getPageIdentity(selectedTab?.url || "")
  ) {
    requestError = null;
  }

  serverSiteElement.textContent = selectedSite?.name || "측정할 수 없는 페이지";
  await refreshSiteRecord();
}

function showMeasurementError(response) {
  requestError = response?.message || null;
  if (response?.code === "permission-required") {
    requestError = "사이트 접근 권한이 필요합니다.";
  } else if (response?.code === "already-measuring") {
    requestError = "현재 탭의 측정이 이미 진행 중입니다.";
  } else if (response?.code === "unsupported-site") {
    requestError = "지원하지 않는 사이트입니다.";
  } else if (!requestError) {
    requestError = "서버 시간 측정을 시작하지 못했습니다.";
  }

  serverStatusElement.textContent = requestError;
  serverStatusElement.hidden = false;
}

function navigateToSite(siteId) {
  const site = TICKETING_SITES.find((ticketingSite) => ticketingSite.id === siteId);
  if (!site) {
    serverStatusElement.textContent = "사이트 바로가기를 확인할 수 없습니다.";
    console.error("티켓팅 사이트 바로가기 설정을 찾지 못했습니다.", siteId);
    return;
  }

  chrome.tabs.query({ active: true, currentWindow: true })
    .then(([tab]) => {
      if (!Number.isInteger(tab?.id)) {
        throw new Error("현재 탭을 찾을 수 없습니다.");
      }

      return chrome.tabs.update(tab.id, { url: site.url });
    })
    .catch((error) => {
      serverStatusElement.textContent = `${site.name} 페이지를 열지 못했습니다.`;
      console.error("티켓팅 사이트 바로가기를 열지 못했습니다.", error);
    });
}

async function openHomepage() {
  homepageLinkError.hidden = true;
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL(HOMEPAGE_PATH) });
  } catch (error) {
    homepageLinkError.textContent = "홈페이지를 열지 못했습니다. 다시 시도해 주세요.";
    homepageLinkError.hidden = false;
    console.error("공연 둘러보기 홈페이지를 열지 못했습니다.", error);
  }
}

function requestServerTimeMeasurement() {
  if (isRequestingMeasurement) {
    return;
  }

  if (!selectedTab || !selectedSite) {
    requestError = "지원하지 않는 사이트입니다.";
    renderSiteRecord();
    return;
  }

  const targetTab = selectedTab;
  const targetSite = selectedSite;
  const originPattern = getHostPermissionPattern(targetTab.url);
  if (!originPattern) {
    requestError = "현재 페이지의 사이트 권한을 확인할 수 없습니다.";
    renderSiteRecord();
    return;
  }

  isRequestingMeasurement = true;
  requestError = null;
  serverStatusElement.textContent =
    "측정에 현재 사이트 접근 권한이 필요합니다. 권한 요청 창이 표시되면 허용해 주세요.";
  serverStatusElement.hidden = false;
  serverMeasureButton.textContent = "측정 중...";
  serverMeasureButton.disabled = true;
  chrome.permissions.request({ origins: [originPattern] })
    .then(async (granted) => {
      if (!granted) {
        showMeasurementError({ code: "permission-required" });
        return;
      }

      if (selectedTab?.id !== targetTab.id || selectedSite?.id !== targetSite.id) {
        requestError = "현재 탭이 변경되어 측정을 시작하지 않았습니다.";
        return;
      }

      const response = await chrome.runtime.sendMessage({
        type: "START_SERVER_TIME_MEASUREMENT",
        siteId: targetSite.id,
        tabId: targetTab.id
      });

      if (!response?.ok) {
        showMeasurementError(response);
        await refreshSiteRecord();
        return;
      }

      requestError = null;
      await refreshSiteRecord();
    })
    .catch((error) => {
      requestError = `서버 시간 측정 요청에 실패했습니다: ${error.message}`;
      console.error("사이트 서버시간 요청을 시작하지 못했습니다.", error);
    })
    .finally(() => {
      isRequestingMeasurement = false;
      renderSiteRecord();
    });
}

function startPanelClock() {
  if (isVisible) {
    return;
  }

  isVisible = true;
  renderClock();
  renderServerTime();
  updateScheduleCountdowns();
  animationFrameId = requestAnimationFrame(renderClockFrame);
  void synchronizeTime();
  resyncIntervalId = window.setInterval(synchronizeTime, RESYNC_INTERVAL_MS);
  countdownIntervalId = window.setInterval(updateScheduleCountdowns, COUNTDOWN_INTERVAL_MS);
  syncStatusIntervalId = window.setInterval(renderTimeSyncStatus, SYNC_STATUS_INTERVAL_MS);
}

function stopPanelClock() {
  if (!isVisible) {
    return;
  }

  isVisible = false;
  lastClockRenderUnixMs = null;
  cancelAnimationFrame(animationFrameId);
  window.clearInterval(resyncIntervalId);
  window.clearInterval(countdownIntervalId);
  window.clearInterval(syncStatusIntervalId);
}

siteShortcutButtons.forEach((button) => {
  button.addEventListener("click", () => {
    navigateToSite(button.dataset.siteId);
  });
});

homepageLinkButton.addEventListener("click", () => {
  void openHomepage();
});

clockChimeToggle.addEventListener("click", () => {
  void toggleClockChime();
});

// 패널을 다시 연 뒤 첫 클릭 때 오디오를 깨워, 켜 둔 알림음이 자동 재생 제한에 막히지 않게 한다.
document.addEventListener("pointerdown", () => {
  if (!isClockChimeEnabled) {
    return;
  }
  clockChimePlayer.unlock()
    .then((isRunning) => {
      if (isRunning && clockChimeProblem === "blocked") {
        clockChimeProblem = null;
        renderClockChime();
      }
    })
    .catch((error) => {
      console.error("알림음 오디오를 준비하지 못했습니다.", error);
    });
});

timeSyncButton.addEventListener("click", () => {
  void synchronizeTimeManually();
});

panelPageButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectPanelPage(button.dataset.panelPageTarget);
  });
});
selectPanelPage("helper");

initializeScheduleSiteOptions();
initializeSchedulePhaseForm();
updateOtherSiteField();
scheduleSiteSelect.addEventListener("change", updateOtherSiteField);
scheduleForm.addEventListener("submit", saveSchedule);
scheduleCancelButton.addEventListener("click", resetScheduleForm);
scheduleAddToggle.addEventListener("click", openNewScheduleForm);
scheduleStatusButtons.forEach((button) => {
  button.addEventListener("click", () => selectScheduleStatus(button.dataset.scheduleStatus));
});
bindListPager(favoriteListPager, renderFavoriteList, favoriteListItems);
favoriteAddToggle.addEventListener("click", openFavoriteForm);
favoriteStatusButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectedFavoriteStatus = button.dataset.favoriteStatus;
    favoriteListPager.page = 1;
    favoriteStatusButtons.forEach((other) => {
      other.setAttribute("aria-pressed", String(other === button));
    });
    renderFavoriteList();
  });
});
favoriteCancelButton.addEventListener("click", () => {
  resetFavoriteForm();
  showFavoriteFormMessage("", "");
});
favoriteForm.addEventListener("submit", saveManualFavorite);
bindListPager(scheduleListPager, renderScheduleList, scheduleListElement);

serverMeasureButton.addEventListener("click", requestServerTimeMeasurement);

chrome.tabs.onActivated.addListener(() => {
  refreshSelectedTab().catch((error) => {
    serverStatusElement.textContent = "현재 탭 정보를 확인할 수 없습니다.";
    console.error("현재 탭 정보를 확인하지 못했습니다.", error);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === selectedTab?.id && (changeInfo.url || changeInfo.status === "complete")) {
    refreshSelectedTab().catch((error) => {
      serverStatusElement.textContent = "현재 탭 정보를 확인할 수 없습니다.";
      console.error("현재 탭 정보를 확인하지 못했습니다.", error);
    });
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }

  if (changes[SCHEDULES_STORAGE_KEY]) {
    const updatedSchedules = changes[SCHEDULES_STORAGE_KEY].newValue;
    if (updatedSchedules === undefined) {
      schedules = [];
      renderScheduleList();
    } else {
      try {
        schedules = validateScheduleList(updatedSchedules);
        renderScheduleList();
      } catch (error) {
        showScheduleFormMessage(error.message, "error");
        console.error("저장된 일정 데이터가 올바르지 않습니다.", error);
      }
    }
  }

  if (changes[FAVORITES_STORAGE_KEY]) {
    try {
      favorites = validateFavoriteList(changes[FAVORITES_STORAGE_KEY].newValue);
      showFavoriteListStatus("", "");
    } catch (error) {
      favorites = [];
      showFavoriteListStatus(error.message, "error");
      console.error("저장된 관심 공연 데이터가 올바르지 않습니다.", error);
    }
    renderFavoriteList();
  }

  if (changes[SERVER_TIME_STORAGE_KEY] && selectedSite) {
    refreshSiteRecord().catch((error) => {
      serverStatusElement.textContent = "측정 상태를 불러오지 못했습니다.";
      serverStatusElement.hidden = false;
      console.error("측정 상태를 불러오지 못했습니다.", error);
    });
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    startPanelClock();
  } else {
    stopPanelClock();
  }
});

refreshSelectedTab().catch((error) => {
  serverStatusElement.textContent = "현재 탭 정보를 확인할 수 없습니다.";
  console.error("현재 탭 정보를 확인하지 못했습니다.", error);
});

loadSchedules().catch((error) => {
  showScheduleFormMessage(`일정을 불러오지 못했습니다: ${error.message}`, "error");
  console.error("티켓팅 일정을 불러오지 못했습니다.", error);
});

void loadFavorites();
void loadClockChimeSetting();

if (document.visibilityState === "visible") {
  startPanelClock();
}
