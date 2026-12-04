import { fetchKoreanTime } from "./time.js";
import {
  TICKETING_SITES,
  getHostPermissionPattern,
  getPageIdentity,
  getSiteForUrl
} from "./server-time.js";

const RESYNC_INTERVAL_MS = 5 * 60 * 1000;
const COUNTDOWN_INTERVAL_MS = 1000;
const COUNTDOWN_DISPLAY_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const KOREAN_DAY_MS = 24 * 60 * 60 * 1000;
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
const scheduleMemoInput = document.querySelector("#schedule-memo");
const scheduleFormStatus = document.querySelector("#schedule-form-status");
const scheduleSubmitButton = document.querySelector("#schedule-submit");
const scheduleCancelButton = document.querySelector("#schedule-cancel");
const scheduleListElement = document.querySelector("#schedule-list");
const scheduleListEmptyElement = document.querySelector("#schedule-list-empty");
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
const scheduleCountdownElements = new Map();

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
    clockReference = await fetchKoreanTime();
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

function getScheduleFormValues() {
  if (!scheduleForm.reportValidity()) {
    showScheduleFormMessage("필수 항목을 입력하고 날짜와 시간을 확인해 주세요.", "error");
    return null;
  }

  const title = scheduleTitleInput.value.trim();
  const site = scheduleSiteSelect.value;
  const date = scheduleDateInput.value;
  const time = scheduleTimeInput.value;
  if (!title || !site || !isValidScheduleDate(date) || !isValidScheduleTime(time)) {
    showScheduleFormMessage("공연명, 예매처, 올바른 날짜와 시간을 입력해 주세요.", "error");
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

  for (const scheduleElements of scheduleCountdownElements.values()) {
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
    if (remainingMs > 0) {
      scheduleElements.startedNoticeShown = false;
    }

    if (remainingMs <= 0) {
      scheduleElements.dayLabel.hidden = true;
      scheduleElements.countdown.hidden = false;
      if (scheduleElements.startedNoticeShown) {
        scheduleElements.countdown.textContent = "예매 진행 중";
        scheduleElements.countdown.dataset.state = "in-progress";
      } else {
        scheduleElements.countdown.textContent = "예매 시작!";
        scheduleElements.countdown.dataset.state = "started";
        scheduleElements.startedNoticeShown = true;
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
  scheduleListEmptyElement.hidden = schedules.length > 0;
  if (schedules.length === 0) {
    updateScheduleCountdowns();
    return;
  }

  const orderedSchedules = schedules.slice().sort((first, second) => {
    const firstTime = Date.parse(first.ticketingAt);
    const secondTime = Date.parse(second.ticketingAt);
    return (Number.isFinite(firstTime) ? firstTime : Infinity)
      - (Number.isFinite(secondTime) ? secondTime : Infinity);
  });
  const renderedAtMs = getCurrentUnixMs();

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

    const dayLabel = document.createElement("p");
    dayLabel.className = "schedule-list__dday";
    dayLabel.hidden = true;
    item.append(dayLabel);

    const countdown = document.createElement("p");
    countdown.className = "schedule-list__countdown";
    countdown.hidden = true;
    item.append(countdown);
    const targetMs = Date.parse(schedule.ticketingAt);
    scheduleCountdownElements.set(schedule.id, {
      ticketingAt: schedule.ticketingAt,
      dayLabel,
      countdown,
      startedNoticeShown: Number.isFinite(targetMs)
        && Math.floor(renderedAtMs / 1000) > Math.floor(targetMs / 1000)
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
  scheduleMemoInput.value = schedule.memo || "";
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

initializeScheduleSiteOptions();
updateOtherSiteField();
scheduleSiteSelect.addEventListener("change", updateOtherSiteField);
scheduleForm.addEventListener("submit", saveSchedule);
scheduleCancelButton.addEventListener("click", resetScheduleForm);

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
