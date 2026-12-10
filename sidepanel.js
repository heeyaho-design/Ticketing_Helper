import {
  TICKETING_SITES,
  getHostPermissionPattern,
  getPageIdentity,
  getSiteForUrl
} from "./server-time.js";

const RESYNC_INTERVAL_MS = 5 * 60 * 1000;
const COUNTDOWN_INTERVAL_MS = 1000;
const COUNTDOWN_DISPLAY_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const TICKETING_START_NOTICE_DURATION_MS = 10 * 1000;
const KOREAN_DAY_MS = 24 * 60 * 60 * 1000;
const PUBLICAI_API_URL =
  "https://script.google.com/macros/s/AKfycbwwEbhY8ECnL4GaVa4CALNMROGvPEmCwHey1qNzQoXa2bE3EI0pXVxacp-eyGnD6CZeQA/exec";
const PERFORMANCE_PAGE_SIZE = 20;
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
const SERVER_TIME_STORAGE_KEY = "serverTimeMeasurements";
const SCHEDULES_STORAGE_KEY = "schedules";
const OTHER_SITE_ID = "other";
const dateElement = document.querySelector("#korean-date");
const timeElement = document.querySelector("#korean-time");
const statusElement = document.querySelector("#panel-status");
const serverSiteElement = document.querySelector("#server-time-site");
const serverTimeElement = document.querySelector("#server-time-clock");
const serverTimeNoteElement = document.querySelector("#server-time-note");
const serverStatusElement = document.querySelector("#server-time-status");
const serverLastMeasurementElement = document.querySelector("#server-time-last");
const serverMeasureButton = document.querySelector("#server-time-measure");
const siteShortcutButtons = document.querySelectorAll("[data-site-id]");
const scheduleForm = document.querySelector("#schedule-form");
const scheduleTitleInput = document.querySelector("#schedule-title");
const scheduleSiteSelect = document.querySelector("#schedule-site");
const scheduleOtherSiteField = document.querySelector("#schedule-other-site-field");
const scheduleSiteUrlInput = document.querySelector("#schedule-site-url");
const scheduleDateInput = document.querySelector("#schedule-date");
const scheduleTimeInput = document.querySelector("#schedule-time");
const scheduleEndDateInput = document.querySelector("#schedule-end-date");
const scheduleMemoInput = document.querySelector("#schedule-memo");
const scheduleNotificationInputs = document.querySelectorAll("[data-notification-setting]");
const scheduleFormStatus = document.querySelector("#schedule-form-status");
const scheduleSubmitButton = document.querySelector("#schedule-submit");
const scheduleCancelButton = document.querySelector("#schedule-cancel");
const scheduleListElement = document.querySelector("#schedule-list");
const scheduleListEmptyElement = document.querySelector("#schedule-list-empty");
const scheduleStatusButtons = document.querySelectorAll("[data-schedule-status]");
const performanceStateButtons = document.querySelectorAll("[data-performance-state]");
const performanceListStatus = document.querySelector("#performance-list-status");
const performanceListItems = document.querySelector("#performance-list-items");
const performancePreviousButton = document.querySelector("#performance-list-previous");
const performanceNextButton = document.querySelector("#performance-list-next");
const performancePageLabel = document.querySelector("#performance-list-page");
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
const koreanDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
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
let isRequestingMeasurement = false;
let requestError = null;
let schedules = [];
let editingScheduleId = null;
let isSavingSchedule = false;
let selectedScheduleStatus = "upcoming";
let selectedPerformanceState = "ongoing";
let currentPerformancePage = 1;
let performanceHasMore = false;
let isLoadingPerformances = false;
let performanceRequestId = 0;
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
  if (pageName === "performances") {
    void loadPerformances("ongoing", 1);
  }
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

function validatePerformanceListResponse(response, state, page) {
  if (!response || typeof response !== "object" || response.success !== true) {
    throw new Error(
      typeof response?.message === "string" && response.message
        ? response.message
        : "공연 목록을 불러오지 못했습니다."
    );
  }

  if (
    response.state !== state
    || response.page !== page
    || response.pageSize !== PERFORMANCE_PAGE_SIZE
    || !Number.isInteger(response.count)
    || response.count < 0
    || typeof response.hasMore !== "boolean"
    || !Array.isArray(response.performances)
    || response.performances.length > PERFORMANCE_PAGE_SIZE
  ) {
    throw new Error("공연 목록 응답 형식이 올바르지 않습니다.");
  }

  for (const performance of response.performances) {
    if (
      !performance
      || typeof performance !== "object"
      || !(
        (typeof performance.id === "string" && performance.id)
        || (typeof performance.id === "number" && Number.isFinite(performance.id))
      )
      || typeof performance.title !== "string"
      || typeof performance.venue !== "string"
      || typeof performance.period !== "string"
      || (performance.poster !== null && typeof performance.poster !== "string")
      || (performance.detailUrl !== null && typeof performance.detailUrl !== "string")
    ) {
      throw new Error("공연 정보 응답 형식이 올바르지 않습니다.");
    }
  }

  return response.performances;
}

function createPerformanceListItem(performance) {
  const item = document.createElement("li");
  item.className = "performance-list__item";

  const poster = document.createElement("div");
  poster.className = "performance-list__poster";
  const imageUrl = getSafePerformanceImageUrl(performance.poster);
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

  item.append(details);
  return item;
}

function renderPerformancePagination() {
  performanceStateButtons.forEach((button) => {
    const isSelected = button.dataset.performanceState === selectedPerformanceState;
    button.setAttribute("aria-pressed", String(isSelected));
    button.disabled = isLoadingPerformances;
  });
  performancePreviousButton.disabled = isLoadingPerformances || currentPerformancePage <= 1;
  performanceNextButton.disabled = isLoadingPerformances || !performanceHasMore;
  performancePageLabel.textContent = `${currentPerformancePage}페이지`;
}

function showPerformanceListStatus(message, state) {
  performanceListStatus.textContent = message;
  performanceListStatus.dataset.state = state || "";
  performanceListStatus.hidden = !message;
}

async function loadPerformances(state, page) {
  const requestId = ++performanceRequestId;
  selectedPerformanceState = state;
  currentPerformancePage = page;
  performanceHasMore = false;
  isLoadingPerformances = true;
  performanceListItems.replaceChildren();
  showPerformanceListStatus("공연 목록을 불러오는 중입니다.", "");
  renderPerformancePagination();

  try {
    const url = new URL(PUBLICAI_API_URL);
    url.searchParams.set("action", "list");
    url.searchParams.set("state", state);
    url.searchParams.set("page", String(page));

    const response = await fetch(url.href, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
    if (
      response.redirected
      && new URL(response.url).hostname === "accounts.google.com"
    ) {
      throw new Error("Apps Script 웹 앱에 접근할 수 없습니다. 배포 접근 권한을 확인해 주세요.");
    }
    if (!response.ok) {
      throw new Error(`공연 목록 요청에 실패했습니다. (HTTP ${response.status})`);
    }

    let responseData;
    try {
      responseData = await response.json();
    } catch {
      throw new Error("공연 목록 응답을 JSON으로 읽을 수 없습니다.");
    }

    const performances = validatePerformanceListResponse(responseData, state, page);
    performances.forEach((performance) => {
      console.log(
        "PUBLICAi 공연 응답 필드 및 장르:",
        Object.keys(performance),
        performance.genre
      );
    });
    if (requestId !== performanceRequestId) {
      return;
    }

    performanceHasMore = responseData.hasMore;
    performanceListItems.replaceChildren(
      ...performances.map(createPerformanceListItem)
    );
    showPerformanceListStatus(
      performances.length === 0 ? "등록된 공연이 없습니다." : "",
      ""
    );
  } catch (error) {
    if (requestId !== performanceRequestId) {
      return;
    }

    showPerformanceListStatus(
      error instanceof TypeError
        ? "Apps Script에 연결할 수 없습니다. 네트워크와 웹 앱 배포 설정을 확인해 주세요."
        : error.message || "공연 목록을 불러오지 못했습니다.",
      "error"
    );
    console.error("PUBLICAi 공연 목록을 불러오지 못했습니다.", error);
  } finally {
    if (requestId === performanceRequestId) {
      isLoadingPerformances = false;
      renderPerformancePagination();
    }
  }
}

function formatTime(unixMs) {
  const date = new Date(unixMs);
  const parts = timeFormatter.formatToParts(date);
  const partValue = (type) => parts.find((part) => part.type === type).value;
  const milliseconds = String(Math.floor(unixMs % 1000)).padStart(3, "0");

  return `${partValue("hour")}:${partValue("minute")}:${partValue("second")}.${milliseconds}`;
}

function renderClock() {
  const unixMs = clockReference
    ? clockReference.unixMs + (performance.now() - clockReference.performanceMs)
    : Date.now();
  const date = new Date(unixMs);

  dateElement.textContent = dateFormatter.format(date);
  timeElement.textContent = formatTime(unixMs);
  timeElement.dateTime = date.toISOString();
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

async function synchronizeTime() {
  if (isSyncing) {
    return;
  }

  isSyncing = true;
  statusElement.textContent = "표준시간 동기화 중...";

  try {
    const response = await chrome.runtime.sendMessage({
      type: "SYNCHRONIZE_KOREAN_TIME"
    });
    if (!response?.ok || !Number.isFinite(response.unixMs)) {
      throw new Error(response?.message || "한국 표준시간 동기화에 실패했습니다.");
    }

    clockReference = {
      unixMs: response.unixMs,
      performanceMs: performance.now()
    };
    statusElement.textContent = "표준시간 동기화 완료";
  } catch (error) {
    clockReference = null;
    statusElement.textContent = "컴퓨터 시간 기준";
    console.error("한국 표준시간 동기화에 실패했습니다.", error);
  } finally {
    isSyncing = false;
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

function isValidScheduleDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000
    && date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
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

function getScheduleFormValues() {
  if (!scheduleForm.reportValidity()) {
    showScheduleFormMessage("필수 항목을 입력하고 날짜와 시간을 확인해 주세요.", "error");
    return null;
  }

  const title = scheduleTitleInput.value.trim();
  const site = scheduleSiteSelect.value;
  const date = scheduleDateInput.value;
  const time = scheduleTimeInput.value;
  const endDate = scheduleEndDateInput.value;
  if (!title || !site || !isValidScheduleDate(date) || !isValidScheduleTime(time)) {
    showScheduleFormMessage("공연명, 예매처, 올바른 날짜와 시간을 입력해 주세요.", "error");
    return null;
  }

  if (endDate && (!isValidScheduleDate(endDate) || endDate < date)) {
    showScheduleFormMessage("예매 종료일은 올바른 날짜이며 예매 시작일과 같거나 이후여야 합니다.", "error");
    return null;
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
    ticketingAt: `${date}T${time}:00+09:00`,
    ticketingEndDate: endDate,
    notificationSettings: Object.fromEntries(
      Array.from(scheduleNotificationInputs, (input) => [
        input.dataset.notificationSetting,
        input.checked
      ])
    ),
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

function getKoreanDayNumber(unixMs) {
  const parts = koreanDayFormatter.formatToParts(new Date(unixMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day));
}

function getScheduleStatus(schedule, nowMs) {
  const ticketingAtMs = Date.parse(schedule.ticketingAt);
  if (!Number.isFinite(ticketingAtMs) || nowMs < ticketingAtMs) {
    return "upcoming";
  }

  if (!schedule.ticketingEndDate || !isValidScheduleDate(schedule.ticketingEndDate)) {
    return "in-progress";
  }

  const endDateMs = Date.parse(`${schedule.ticketingEndDate}T00:00:00+09:00`);
  return getKoreanDayNumber(nowMs) > getKoreanDayNumber(endDateMs)
    ? "ended"
    : "in-progress";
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

function updateScheduleCountdowns() {
  const nowMs = getCurrentUnixMs();
  const todayNumber = getKoreanDayNumber(nowMs);
  let hasStatusChanged = false;

  for (const schedule of schedules) {
    const status = getScheduleStatus(schedule, nowMs);
    if (scheduleStatuses.get(schedule.id) !== status) {
      scheduleStatuses.set(schedule.id, status);
      hasStatusChanged = true;
    }
  }

  if (hasStatusChanged) {
    renderScheduleList();
    return;
  }

  for (const scheduleElements of scheduleCountdownElements.values()) {
    const status = getScheduleStatus(scheduleElements, nowMs);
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

function renderScheduleList() {
  scheduleListElement.replaceChildren();
  scheduleCountdownElements.clear();
  scheduleStatuses.clear();
  const renderedAtMs = getCurrentUnixMs();
  for (const schedule of schedules) {
    scheduleStatuses.set(schedule.id, getScheduleStatus(schedule, renderedAtMs));
  }
  const matchingSchedules = schedules.filter((schedule) =>
    scheduleStatuses.get(schedule.id) === selectedScheduleStatus
  );
  scheduleListEmptyElement.hidden = matchingSchedules.length > 0;
  scheduleListEmptyElement.textContent = schedules.length === 0
    ? "등록된 일정이 없습니다."
    : `${SCHEDULE_STATUS_LABELS[selectedScheduleStatus]} 일정이 없습니다.`;
  if (matchingSchedules.length === 0) {
    updateScheduleCountdowns();
    return;
  }

  const orderedSchedules = matchingSchedules.slice().sort((first, second) => {
    const firstTime = Date.parse(first.ticketingAt);
    const secondTime = Date.parse(second.ticketingAt);
    return (Number.isFinite(firstTime) ? firstTime : Infinity)
      - (Number.isFinite(secondTime) ? secondTime : Infinity);
  });
  for (const schedule of orderedSchedules) {
    const item = document.createElement("li");
    item.className = "schedule-list__item";

    const title = document.createElement("h3");
    title.className = "schedule-list__title";
    title.textContent = schedule.title || "공연명 미입력";
    item.append(title);

    const site = document.createElement("p");
    site.className = "schedule-list__site";
    site.textContent = getScheduleSiteLabel(schedule);
    item.append(site);

    const ticketingAtMs = Date.parse(schedule.ticketingAt);
    const time = document.createElement("time");
    time.className = "schedule-list__time";
    if (Number.isFinite(ticketingAtMs)) {
      time.dateTime = schedule.ticketingAt;
      time.textContent = scheduleDateTimeFormatter.format(new Date(ticketingAtMs));
    } else {
      time.textContent = "예매 날짜와 시간 정보가 올바르지 않습니다.";
    }
    item.append(time);

    const endDate = document.createElement("p");
    endDate.className = "schedule-list__site";
    endDate.textContent = `예매 종료일: ${schedule.ticketingEndDate || "미입력"}`;
    item.append(endDate);

    const dayLabel = document.createElement("p");
    dayLabel.className = "schedule-list__dday";
    dayLabel.hidden = true;
    item.append(dayLabel);

    const countdown = document.createElement("p");
    countdown.className = "schedule-list__countdown";
    countdown.hidden = true;
    item.append(countdown);
    scheduleCountdownElements.set(schedule.id, {
      ticketingAt: schedule.ticketingAt,
      ticketingEndDate: schedule.ticketingEndDate || "",
      dayLabel,
      countdown
    });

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
  scheduleStatusButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.scheduleStatus === status));
  });
  renderScheduleList();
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
      || ids.has(schedule.id)
    ) {
      throw new Error("저장된 일정 데이터가 올바르지 않습니다.");
    }

    ids.add(schedule.id);
  }

  return value;
}

function resetScheduleForm() {
  scheduleForm.reset();
  editingScheduleId = null;
  scheduleSubmitButton.textContent = "일정 등록";
  scheduleCancelButton.hidden = true;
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
      ticketingAt: values.ticketingAt,
      ticketingEndDate: values.ticketingEndDate,
      notificationSettings: values.notificationSettings,
      site: values.site,
      siteUrl: values.siteUrl,
      venue: existingSchedule?.venue || "",
      performanceFrom: existingSchedule?.performanceFrom || "",
      performanceTo: existingSchedule?.performanceTo || "",
      performanceTimes: existingSchedule?.performanceTimes || "",
      kopisId: existingSchedule?.kopisId || "",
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

  const dateTime = getScheduleInputDateTime(schedule.ticketingAt);
  if (!dateTime) {
    showScheduleFormMessage("저장된 예매 날짜와 시간이 올바르지 않아 수정할 수 없습니다.", "error");
    return;
  }

  editingScheduleId = schedule.id;
  scheduleTitleInput.value = schedule.title || "";
  const isKnownSite = TICKETING_SITES.some((site) => site.id === schedule.site);
  scheduleSiteSelect.value = isKnownSite ? schedule.site : OTHER_SITE_ID;
  scheduleSiteUrlInput.value = schedule.siteUrl || "";
  scheduleDateInput.value = dateTime.date;
  scheduleTimeInput.value = dateTime.time;
  scheduleEndDateInput.value = schedule.ticketingEndDate || "";
  scheduleMemoInput.value = schedule.memo || "";
  const notificationSettings = getScheduleNotificationSettings(schedule.notificationSettings);
  scheduleNotificationInputs.forEach((input) => {
    input.checked = notificationSettings[input.dataset.notificationSetting];
  });
  scheduleSubmitButton.textContent = "일정 저장";
  scheduleCancelButton.hidden = false;
  showScheduleFormMessage("", "");
  updateOtherSiteField();
  scheduleTitleInput.focus();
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
}

function stopPanelClock() {
  if (!isVisible) {
    return;
  }

  isVisible = false;
  cancelAnimationFrame(animationFrameId);
  window.clearInterval(resyncIntervalId);
  window.clearInterval(countdownIntervalId);
}

siteShortcutButtons.forEach((button) => {
  button.addEventListener("click", () => {
    navigateToSite(button.dataset.siteId);
  });
});

panelPageButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectPanelPage(button.dataset.panelPageTarget);
  });
});
selectPanelPage("helper");

initializeScheduleSiteOptions();
updateOtherSiteField();
scheduleSiteSelect.addEventListener("change", updateOtherSiteField);
scheduleForm.addEventListener("submit", saveSchedule);
scheduleCancelButton.addEventListener("click", resetScheduleForm);
scheduleStatusButtons.forEach((button) => {
  button.addEventListener("click", () => selectScheduleStatus(button.dataset.scheduleStatus));
});

performanceStateButtons.forEach((button) => {
  button.addEventListener("click", () => {
    void loadPerformances(button.dataset.performanceState, 1);
  });
});
performancePreviousButton.addEventListener("click", () => {
  if (currentPerformancePage > 1) {
    void loadPerformances(selectedPerformanceState, currentPerformancePage - 1);
  }
});
performanceNextButton.addEventListener("click", () => {
  if (performanceHasMore) {
    void loadPerformances(selectedPerformanceState, currentPerformancePage + 1);
  }
});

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

if (document.visibilityState === "visible") {
  startPanelClock();
}
