import {
  getHostPermissionPattern,
  getPageIdentity,
  getSiteForUrl,
  HTTP_URL_PATTERNS
} from "./server-time.js";
import { NOTIFICATION_ICON_URL } from "./notification-icon.js";
import { fetchKoreanTime } from "./time.js";
import { fetchPerformanceDetail, fetchPerformanceList } from "./kopis.js";
import {
  addFavorite,
  createFavoriteFromDetail,
  createManualFavorite,
  getFavorites,
  removeFavorite
} from "./favorites.js";
import { GENERAL_PHASE_ID, getSchedulePhases } from "./schedule-phases.js";
import { addWebSchedule, getWebScheduleSummaries, getWebScheduleSummary } from "./web-schedules.js";

const SERVER_TIME_STORAGE_KEY = "serverTimeMeasurements";
const SCHEDULES_STORAGE_KEY = "schedules";
const MEASUREMENT_TIMEOUT_MS = 12000;
const SCHEDULE_ALARM_PREFIX = "ticketing-notification:";
const SERVER_TIME_SYNC_ALARM_NAME = "ticketing-server-time-sync";
const SERVER_TIME_SYNC_INTERVAL_MINUTES = 5;
const SERVER_TIME_SYNC_RETRY_MINUTES = 1;
const STANDARD_TIME_REFERENCE_KEY = "standardTimeReference";
const PERFORMANCE_MESSAGE_TYPES = new Set([
  "KOPIS_LIST",
  "KOPIS_DETAIL",
  "FAVORITES_GET",
  "FAVORITES_ADD",
  "FAVORITES_ADD_MANUAL",
  "FAVORITES_REMOVE",
  "ALARM_GET",
  "ALARM_LIST",
  "ALARM_ADD"
]);
const KOREAN_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "numeric",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const KOREAN_TIME_FORMATTER = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  dayBefore: true,
  sameDay9am: true,
  minutes10: true,
  minutes5: true,
  minutes3: true,
  minute1: true
});
const NOTIFICATION_OFFSETS_MS = Object.freeze({
  minutes10: 10 * 60 * 1000,
  minutes5: 5 * 60 * 1000,
  minutes3: 3 * 60 * 1000,
  minute1: 60 * 1000
});
const KOREAN_MONTH_DAY_FORMATTER = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  weekday: "short"
});

// 예: 12월 22일(화)
function formatKoreanMonthDay(unixMs) {
  const parts = Object.fromEntries(
    KOREAN_MONTH_DAY_FORMATTER.formatToParts(new Date(unixMs)).map((part) => [part.type, part.value])
  );
  return `${parts.month}월 ${parts.day}일(${parts.weekday})`;
}

// 알림 제목은 Windows 알림 창에서 한 줄에 들어가도록 "⏰ 회차 · 공연명" 순서로 쓰고,
// 길면 공연명만 "…"으로 줄인다. 실제 픽셀 폭은 알 수 없어 한글·전각 2칸, 나머지 1칸으로 어림잡는다.
const NOTIFICATION_TITLE_MAX_WIDTH = 38;
const WIDE_CHARACTER_PATTERN = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u;

function getDisplayWidth(text) {
  return Array.from(text).reduce((width, character) => width + (WIDE_CHARACTER_PATTERN.test(character) ? 2 : 1), 0);
}

function truncateToDisplayWidth(text, maxWidth) {
  if (getDisplayWidth(text) <= maxWidth) {
    return text;
  }
  let result = "";
  for (const character of text) {
    if (getDisplayWidth(result + character) > maxWidth - 1) {
      break;
    }
    result += character;
  }
  return `${result.trimEnd()}…`;
}

function formatNotificationTitle(performanceTitle, phaseLabel) {
  const prefix = `⏰ ${phaseLabel} · `;
  const remainingWidth = Math.max(4, NOTIFICATION_TITLE_MAX_WIDTH - getDisplayWidth(prefix));
  return `${prefix}${truncateToDisplayWidth(performanceTitle, remainingWidth)}`;
}

// 공연명과 회차는 알림 제목에 있으므로 본문에는 넣지 않는다.
// 알림 창 폭에서 문장 중간이 끊기지 않도록 문장마다 줄을 바꾼다.
const NOTIFICATION_MESSAGES = Object.freeze({
  dayBefore: (schedule) => {
    const ticketingAtMs = Date.parse(schedule.ticketingAt);
    return `내일 티켓팅이 있어요.\n${formatKoreanMonthDay(ticketingAtMs)} ${KOREAN_TIME_FORMATTER.format(new Date(ticketingAtMs))} 오픈`;
  },
  sameDay9am: (schedule) =>
    `오늘 티켓팅이 있어요.\n오늘 ${KOREAN_TIME_FORMATTER.format(new Date(Date.parse(schedule.ticketingAt)))} 오픈`,
  minutes10: () => "오픈까지 10분 남았습니다.",
  minutes5: () => "오픈까지 5분 남았습니다.\n로그인, 팝업차단 확인 해주세요.",
  minutes3: () => "오픈까지 3분 남았습니다.\n손을 풀어주세요!",
  minute1: () => "오픈까지 1분 남았습니다.\n행운을 빌어요!"
});
const EXTENSION_ORIGIN = `chrome-extension://${chrome.runtime.id}`;
let activeMeasurement = null;
let isStartingMeasurement = false;
let storageWriteQueue = Promise.resolve();
let scheduleAlarmQueue = Promise.resolve();
let serverTimeReference = null;
let serverTimeSyncPromise = null;
const serverTimeReferenceRestorePromise = restoreServerTimeReference();

function enableActionClickToOpenPanel() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => {
      console.error("사이드 패널 열기 설정에 실패했습니다.", error);
    });
}

function getCurrentServerTimeMs() {
  if (!serverTimeReference) {
    return null;
  }

  return serverTimeReference.unixMs
    + (performance.now() - serverTimeReference.performanceMs);
}

// 서비스 워커가 종료되면 performance.now() 기준점이 사라지므로,
// 마지막 성공 기준을 "표준시간 - 시스템 시각" 차이로 세션 저장소에 보관했다가 복원한다.
async function restoreServerTimeReference() {
  try {
    const stored = await chrome.storage.session.get(STANDARD_TIME_REFERENCE_KEY);
    const systemOffsetMs = stored[STANDARD_TIME_REFERENCE_KEY]?.systemOffsetMs;
    if (!serverTimeReference && Number.isFinite(systemOffsetMs)) {
      serverTimeReference = {
        unixMs: Date.now() + systemOffsetMs,
        performanceMs: performance.now()
      };
    }
  } catch (error) {
    console.error("마지막 표준시간 기준을 복원하지 못했습니다.", error);
  }
}

async function saveServerTimeReference() {
  try {
    await chrome.storage.session.set({
      [STANDARD_TIME_REFERENCE_KEY]: { systemOffsetMs: getCurrentServerTimeMs() - Date.now() }
    });
  } catch (error) {
    console.error("표준시간 기준을 저장하지 못했습니다.", error);
  }
}

async function scheduleServerTimeSync(delayInMinutes) {
  await chrome.alarms.create(SERVER_TIME_SYNC_ALARM_NAME, { delayInMinutes });
}

function synchronizeServerTime() {
  if (serverTimeSyncPromise) {
    return serverTimeSyncPromise;
  }

  const operation = (async () => {
    await serverTimeReferenceRestorePromise;
    try {
      serverTimeReference = await fetchKoreanTime();
      await saveServerTimeReference();
      await enqueueScheduleAlarmReconciliation();
      await scheduleServerTimeSync(SERVER_TIME_SYNC_INTERVAL_MINUTES);
      return { ok: true, unixMs: getCurrentServerTimeMs() };
    } catch (error) {
      console.error("한국 표준시간 동기화에 실패했습니다. 알림 예약을 보류하고 재시도합니다.", error);
      try {
        await scheduleServerTimeSync(SERVER_TIME_SYNC_RETRY_MINUTES);
      } catch (retryError) {
        console.error("한국 표준시간 동기화를 다시 예약하지 못했습니다.", retryError);
      }
      // 이전에 성공한 기준점이 있으면 함께 전달해 패널이 컴퓨터 시간으로 바뀌지 않게 한다.
      return { ok: false, message: error.message, unixMs: getCurrentServerTimeMs() };
    }
  })();

  serverTimeSyncPromise = operation;
  operation.then(() => {
    if (serverTimeSyncPromise === operation) {
      serverTimeSyncPromise = null;
    }
  });
  return operation;
}

function getScheduleNotificationSettings(settings) {
  return Object.fromEntries(
    Object.entries(DEFAULT_NOTIFICATION_SETTINGS).map(([key, defaultValue]) => [
      key,
      typeof settings?.[key] === "boolean" ? settings[key] : defaultValue
    ])
  );
}

// 일반예매는 기존 알람 이름을 그대로 써서 이전에 예약된 알람과 이어지게 하고,
// 선예매·추가예매는 회차 ID를 넣어 서로 다른 알람으로 구분한다.
function getScheduleAlarmName(scheduleId, phaseId, notificationKey) {
  const encodedScheduleId = encodeURIComponent(scheduleId);
  return phaseId === GENERAL_PHASE_ID
    ? `${SCHEDULE_ALARM_PREFIX}${encodedScheduleId}:${notificationKey}`
    : `${SCHEDULE_ALARM_PREFIX}${encodedScheduleId}:${encodeURIComponent(phaseId)}:${notificationKey}`;
}

function getScheduleIdFromAlarmName(alarmName) {
  if (typeof alarmName !== "string" || !alarmName.startsWith(SCHEDULE_ALARM_PREFIX)) {
    return null;
  }

  const suffix = alarmName.slice(SCHEDULE_ALARM_PREFIX.length);
  const separatorIndex = suffix.indexOf(":");
  if (separatorIndex < 0) {
    return null;
  }

  try {
    return decodeURIComponent(suffix.slice(0, separatorIndex));
  } catch {
    return null;
  }
}

function getScheduleAlarmDefinitions(schedule) {
  if (!schedule || typeof schedule.id !== "string" || !schedule.id) {
    return [];
  }

  return getSchedulePhases(schedule).flatMap((phase) => getPhaseAlarmDefinitions(schedule, phase));
}

function getPhaseAlarmDefinitions(schedule, phase) {
  const ticketingAtMs = Date.parse(phase.ticketingAt);
  if (!Number.isFinite(ticketingAtMs)) {
    return [];
  }

  const parts = KOREAN_DATE_TIME_FORMATTER.formatToParts(new Date(ticketingAtMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const dateAtKoreanMidnightUtcMs = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day)
  );
  const settings = getScheduleNotificationSettings(phase.notificationSettings);
  const definitions = [];

  if (settings.dayBefore) {
    definitions.push({
      key: "dayBefore",
      when: dateAtKoreanMidnightUtcMs - 24 * 60 * 60 * 1000
    });
  }

  const sameDay9amMs = dateAtKoreanMidnightUtcMs;
  if (settings.sameDay9am && ticketingAtMs >= sameDay9amMs) {
    definitions.push({ key: "sameDay9am", when: sameDay9amMs });
  }

  for (const [key, offsetMs] of Object.entries(NOTIFICATION_OFFSETS_MS)) {
    if (settings[key]) {
      definitions.push({ key, when: ticketingAtMs - offsetMs });
    }
  }

  return definitions.map(({ key, when }) => ({
    key,
    when,
    phase,
    name: getScheduleAlarmName(schedule.id, phase.id, key)
  }));
}

function getScheduleIdsFromList(value) {
  if (!Array.isArray(value)) {
    return new Map();
  }

  return new Map(value
    .filter((schedule) => schedule && typeof schedule.id === "string" && schedule.id)
    .map((schedule) => [schedule.id, schedule]));
}

function getChangedScheduleIds(previousValue, nextValue) {
  const previousSchedules = getScheduleIdsFromList(previousValue);
  const nextSchedules = getScheduleIdsFromList(nextValue);
  const scheduleIds = new Set([...previousSchedules.keys(), ...nextSchedules.keys()]);

  return Array.from(scheduleIds).filter((scheduleId) =>
    JSON.stringify(previousSchedules.get(scheduleId))
    !== JSON.stringify(nextSchedules.get(scheduleId))
  );
}

async function reconcileScheduleAlarms(scheduleIds = null) {
  const stored = await chrome.storage.local.get(SCHEDULES_STORAGE_KEY);
  const schedules = stored[SCHEDULES_STORAGE_KEY] === undefined
    ? []
    : stored[SCHEDULES_STORAGE_KEY];
  if (!Array.isArray(schedules)) {
    throw new Error("저장된 일정 데이터 형식이 올바르지 않습니다.");
  }

  const currentAlarms = await chrome.alarms.getAll();
  const targetScheduleIds = scheduleIds === null
    ? new Set([
      ...getScheduleIdsFromList(schedules).keys(),
      ...currentAlarms
        .map((alarm) => getScheduleIdFromAlarmName(alarm?.name))
        .filter(Boolean)
    ])
    : new Set(scheduleIds);
  const currentServerTimeMs = getCurrentServerTimeMs();
  if (!Number.isFinite(currentServerTimeMs)) {
    throw new Error("알림을 예약하려면 서버 시간 동기화가 필요합니다.");
  }

  const systemClockOffsetMs = currentServerTimeMs - Date.now();
  const definitions = schedules
    .filter((schedule) => schedule && targetScheduleIds.has(schedule.id))
    .flatMap(getScheduleAlarmDefinitions)
    .filter((definition) => definition.when > currentServerTimeMs);
  const expectedAlarmNames = new Set(definitions.map((definition) => definition.name));

  for (const alarm of currentAlarms) {
    const scheduleId = getScheduleIdFromAlarmName(alarm.name);
    if (scheduleId && targetScheduleIds.has(scheduleId) && !expectedAlarmNames.has(alarm.name)) {
      await chrome.alarms.clear(alarm.name);
    }
  }

  for (const definition of definitions) {
    await chrome.alarms.create(definition.name, {
      when: definition.when - systemClockOffsetMs
    });
  }
}

function enqueueScheduleAlarmReconciliation(scheduleIds = null) {
  if (!serverTimeReference) {
    return Promise.resolve();
  }

  const operation = scheduleAlarmQueue.then(() => reconcileScheduleAlarms(scheduleIds));
  scheduleAlarmQueue = operation.catch((error) => {
    console.error("티켓팅 일정 알람을 갱신하지 못했습니다.", error);
  });
  return scheduleAlarmQueue;
}

async function handleScheduleAlarm(alarm) {
  const scheduleId = getScheduleIdFromAlarmName(alarm?.name);
  if (!scheduleId) {
    return;
  }

  if (!serverTimeReference) {
    const syncResult = await synchronizeServerTime();
    if (!syncResult.ok) {
      return;
    }
  }

  const stored = await chrome.storage.local.get(SCHEDULES_STORAGE_KEY);
  const schedules = stored[SCHEDULES_STORAGE_KEY];
  const schedule = Array.isArray(schedules)
    ? schedules.find((item) => item?.id === scheduleId)
    : null;
  const definition = schedule
    ? getScheduleAlarmDefinitions(schedule).find((item) => item.name === alarm.name)
    : null;
  const currentServerTimeMs = getCurrentServerTimeMs();
  if (
    !schedule
    || !definition
    || !Number.isFinite(currentServerTimeMs)
    || definition.when > currentServerTimeMs
  ) {
    await enqueueScheduleAlarmReconciliation([scheduleId]);
    return;
  }

  if (!NOTIFICATION_MESSAGES[definition.key]) {
    await enqueueScheduleAlarmReconciliation([scheduleId]);
    return;
  }

  const { phase } = definition;
  await chrome.notifications.create(alarm.name, {
    type: "basic",
    iconUrl: NOTIFICATION_ICON_URL,
    title: formatNotificationTitle(schedule.title || "티켓팅 일정", phase.label),
    message: NOTIFICATION_MESSAGES[definition.key]({
      title: `${schedule.title || "공연명 미입력"} ${phase.label}`,
      ticketingAt: phase.ticketingAt
    }),
    priority: 2
  });
}

function handleScheduleStorageChanged(changes, areaName) {
  if (areaName !== "local" || !changes[SCHEDULES_STORAGE_KEY]) {
    return;
  }

  const change = changes[SCHEDULES_STORAGE_KEY];
  if (change.newValue !== undefined && !Array.isArray(change.newValue)) {
    console.error("저장된 일정 데이터 형식이 올바르지 않아 알람을 갱신하지 못했습니다.");
    return;
  }

  const changedScheduleIds = getChangedScheduleIds(change.oldValue, change.newValue);
  if (changedScheduleIds.length > 0) {
    void enqueueScheduleAlarmReconciliation(changedScheduleIds);
  }
}

function updateSiteRecord(siteId, changes) {
  const operation = storageWriteQueue.then(async () => {
    const stored = await chrome.storage.local.get(SERVER_TIME_STORAGE_KEY);
    const records = stored[SERVER_TIME_STORAGE_KEY] || {};
    const previous = records[siteId] || {
      status: "idle",
      lastMeasurement: null,
      lastAttemptAtMs: null,
      error: null
    };

    records[siteId] = { ...previous, ...changes };
    await chrome.storage.local.set({ [SERVER_TIME_STORAGE_KEY]: records });
    return records[siteId];
  });

  storageWriteQueue = operation.catch((error) => {
    console.error("사이트 서버시간 상태 저장에 실패했습니다.", error);
  });

  return operation;
}

async function clearStaleTabRecords(tabId, pageIdentity) {
  const operation = storageWriteQueue.then(async () => {
    const stored = await chrome.storage.local.get(SERVER_TIME_STORAGE_KEY);
    const records = stored[SERVER_TIME_STORAGE_KEY] || {};
    let changed = false;

    for (const [siteId, record] of Object.entries(records)) {
      if (
        record.tabId === tabId
        && record.status !== "measuring"
        && record.pageIdentity !== pageIdentity
      ) {
        delete records[siteId];
        changed = true;
      }
    }

    if (changed) {
      await chrome.storage.local.set({ [SERVER_TIME_STORAGE_KEY]: records });
    }
  });

  storageWriteQueue = operation.catch((error) => {
    console.error("이전 페이지의 서버시간 결과를 정리하지 못했습니다.", error);
  });

  return operation;
}

async function recoverInterruptedMeasurements() {
  const stored = await chrome.storage.local.get(SERVER_TIME_STORAGE_KEY);
  const records = stored[SERVER_TIME_STORAGE_KEY] || {};
  let changed = false;

  for (const record of Object.values(records)) {
    if (record.status === "measuring") {
      record.status = "failure";
      record.lastMeasurement = null;
      record.error = "이전 측정 요청이 중단되었습니다. 다시 시도해 주세요.";
      changed = true;
    }
  }

  if (changed) {
    await chrome.storage.local.set({ [SERVER_TIME_STORAGE_KEY]: records });
  }
}

const measurementRecovery = recoverInterruptedMeasurements()
  .catch((error) => {
    console.error("중단된 서버시간 측정을 정리하지 못했습니다.", error);
    throw error;
  });

function getHeaderValue(headers, name) {
  const header = headers.find((item) => item.name.toLowerCase() === name);
  return header?.value || "";
}

function parseHttpDate(value) {
  if (!value) {
    return null;
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toUTCString() !== value.trim()) {
    return null;
  }

  return timestamp;
}

function hasCachedHeaders(statusCode, headers) {
  if (statusCode === 304) {
    return true;
  }

  const age = Number.parseFloat(getHeaderValue(headers, "age"));
  if (Number.isFinite(age) && age > 0) {
    return true;
  }

  return ["x-cache", "cf-cache-status", "x-cache-status"].some((name) =>
    /\b(?:HIT|STALE)\b/i.test(getHeaderValue(headers, name))
  );
}

function hasBotChallengeHeaders(headers) {
  return /challenge/i.test(getHeaderValue(headers, "cf-mitigated"));
}

function evaluateResponse(siteId, statusCode, headers, roundTripMs) {
  if (statusCode === 405 || statusCode === 501) {
    return { retryWithGet: true };
  }

  if (hasCachedHeaders(statusCode, headers)) {
    return { error: "캐시된 응답이라 측정에서 제외했습니다." };
  }

  if (hasBotChallengeHeaders(headers)) {
    return { error: "사이트 보안 확인 응답이라 서버 시간을 측정할 수 없습니다." };
  }

  if (statusCode < 200 || statusCode >= 400) {
    return { error: `HTTP ${statusCode} 응답으로 측정할 수 없습니다.` };
  }

  const dateHeader = getHeaderValue(headers, "date");
  const dateHeaderMs = parseHttpDate(dateHeader);
  if (dateHeaderMs === null) {
    return { error: "응답에 유효한 Date 헤더가 없습니다." };
  }

  if (!Number.isFinite(roundTripMs) || roundTripMs < 0) {
    return { error: "요청 왕복 지연시간을 계산할 수 없습니다." };
  }

  return {
    measurement: {
      serverTimeMs: dateHeaderMs + roundTripMs / 2,
      observedAtMs: Date.now(),
      roundTripMs,
      dateHeaderMs
    }
  };
}

function normalizeRequestUrl(url) {
  const parsedUrl = new URL(url);
  parsedUrl.hash = "";
  return parsedUrl.href;
}

function settleProbeAttempt(attempt, result) {
  if (attempt.settled) {
    return;
  }

  attempt.settled = true;
  clearTimeout(attempt.timeoutId);
  clearTimeout(attempt.fetchFailureTimeoutId);
  if (activeMeasurement?.attempt === attempt) {
    activeMeasurement.attempt = null;
  }
  attempt.resolve(result);
  attempt.controller.abort();
}

function isActiveProbeRequest(details) {
  const attempt = activeMeasurement?.attempt;
  if (!attempt || details.type !== "xmlhttprequest") {
    return false;
  }

  const initiator = details.initiator?.replace(/\/$/, "");
  if (initiator !== EXTENSION_ORIGIN) {
    return false;
  }

  return normalizeRequestUrl(details.url) === attempt.requestUrl;
}

function handleProbeBeforeRequest(details) {
  if (!isActiveProbeRequest(details)) {
    return;
  }

  const attempt = activeMeasurement.attempt;
  if (details.method !== attempt.method) {
    return;
  }

  attempt.requestId = details.requestId;
  attempt.requestStartedAtTimeStamp = details.timeStamp;
}

function handleProbeHeadersReceived(details) {
  const attempt = activeMeasurement?.attempt;
  if (!attempt || details.requestId !== attempt.requestId) {
    return;
  }

  const responseHeaders = details.responseHeaders || [];
  const result = details.fromCache
    ? { error: "브라우저 캐시 응답이라 측정에서 제외했습니다." }
    : evaluateResponse(
      activeMeasurement.siteId,
      details.statusCode,
      responseHeaders,
      details.timeStamp - attempt.requestStartedAtTimeStamp
    );

  settleProbeAttempt(attempt, result);
}

function handleProbeRequestError(details) {
  const attempt = activeMeasurement?.attempt;
  if (!attempt || details.requestId !== attempt.requestId) {
    return;
  }

  settleProbeAttempt(attempt, {
    error: `측정 요청 오류: ${details.error || "알 수 없는 네트워크 오류"}`
  });
}

function runProbeAttempt(state, method) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const attempt = {
      method,
      requestUrl: state.requestUrl,
      requestId: null,
      requestStartedAtTimeStamp: null,
      requestStartedAtPerformanceMs: performance.now(),
      controller,
      resolve,
      settled: false,
      timeoutId: null,
      fetchFailureTimeoutId: null
    };

    state.attempt = attempt;
    attempt.timeoutId = setTimeout(() => {
      settleProbeAttempt(attempt, {
        error: "서버 응답 시간이 초과되었습니다. 다시 시도해 주세요."
      });
    }, MEASUREMENT_TIMEOUT_MS);

    const requestOptions = {
      method,
      credentials: "omit",
      cache: "no-store",
      redirect: "manual",
      signal: controller.signal
    };
    if (method === "GET") {
      requestOptions.headers = { Range: "bytes=0-0" };
    }

    fetch(state.requestUrl, requestOptions)
      .then((response) => {
        if (response.body) {
          response.body.cancel().catch((error) => {
            console.warn("측정 응답 본문을 닫지 못했습니다.", error);
          });
        }

        if (attempt.settled || response.status === 0) {
          return;
        }

        const responseHeaders = Array.from(
          response.headers,
          ([name, value]) => ({ name, value })
        );
        if (
          response.status === 405
          || response.status === 501
          || response.status >= 400
          || getHeaderValue(responseHeaders, "date")
        ) {
          const result = evaluateResponse(
            state.siteId,
            response.status,
            responseHeaders,
            performance.now() - attempt.requestStartedAtPerformanceMs
          );
          settleProbeAttempt(attempt, result);
        }
      })
      .catch((error) => {
        if (!attempt.settled) {
          attempt.fetchFailureTimeoutId = setTimeout(() => {
            settleProbeAttempt(attempt, {
              error: `측정 요청을 보내지 못했습니다: ${error.message}`
            });
          }, 300);
        }
      });
  });
}

async function measureServerTime(state) {
  let result = await runProbeAttempt(state, "HEAD");
  if (result.retryWithGet) {
    console.info("HEAD 요청이 지원되지 않아 Range GET으로 재시도합니다.", {
      siteId: state.siteId
    });
    result = await runProbeAttempt(state, "GET");
  }

  if (result.error) {
    throw new Error(result.error);
  }

  if (!result.measurement) {
    throw new Error("서버 시간 측정 결과를 확인할 수 없습니다.");
  }

  return result.measurement;
}

async function startMeasurement(message) {
  if (!Number.isInteger(message.tabId) || typeof message.siteId !== "string") {
    return { ok: false, code: "invalid-request" };
  }

  if (isStartingMeasurement || activeMeasurement) {
    return { ok: false, code: "already-measuring" };
  }

  isStartingMeasurement = true;
  let state = null;

  try {
    await measurementRecovery;
    const tab = await chrome.tabs.get(message.tabId);
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = getSiteForUrl(tab.url);
    const pageIdentity = getPageIdentity(tab.url);

    if (
      !site
      || site.id !== message.siteId
      || activeTab?.id !== tab.id
      || !pageIdentity
    ) {
      return { ok: false, code: "unsupported-site" };
    }

    const originPattern = getHostPermissionPattern(tab.url);
    if (!originPattern) {
      return { ok: false, code: "unsupported-site" };
    }

    const hasPermission = await chrome.permissions.contains({ origins: [originPattern] });
    if (!hasPermission) {
      return { ok: false, code: "permission-required" };
    }

    state = {
      tabId: tab.id,
      siteId: site.id,
      pageIdentity,
      requestUrl: normalizeRequestUrl(tab.url),
      startedAtMs: Date.now(),
      attempt: null,
      pageChanged: false
    };
    activeMeasurement = state;
    await updateSiteRecord(site.id, {
      status: "measuring",
      lastMeasurement: null,
      lastAttemptAtMs: state.startedAtMs,
      measurementStartedAtMs: state.startedAtMs,
      pageIdentity,
      tabId: tab.id,
      error: null
    });
    isStartingMeasurement = false;

    console.info("새로고침 없이 서버시간 측정을 시작합니다.", {
      siteId: site.id,
      tabId: tab.id,
      pageIdentity
    });

    const measurement = await measureServerTime(state);
    const currentTab = await chrome.tabs.get(tab.id);
    if (state.pageChanged || getPageIdentity(currentTab.url) !== state.pageIdentity) {
      throw new Error("측정 중 페이지가 변경되어 결과를 저장하지 않았습니다.");
    }

    await updateSiteRecord(site.id, {
      status: "success",
      lastMeasurement: measurement,
      lastAttemptAtMs: state.startedAtMs,
      pageIdentity,
      tabId: tab.id,
      error: null
    });
    console.info("사이트 서버시간 측정 성공", {
      siteId: site.id,
      tabId: tab.id,
      roundTripMs: measurement.roundTripMs
    });
    return { ok: true };
  } catch (error) {
    console.error("사이트 서버시간 측정 실패", {
      siteId: state?.siteId || message.siteId,
      tabId: state?.tabId || message.tabId,
      error
    });

    if (state) {
      try {
        await updateSiteRecord(state.siteId, {
          status: "failure",
          lastMeasurement: null,
          lastAttemptAtMs: state.startedAtMs,
          pageIdentity: state.pageIdentity,
          tabId: state.tabId,
          error: error.message
        });
        if (state.pageChanged) {
          await clearStaleTabRecords(state.tabId, null);
        }
      } catch (storageError) {
        console.error("측정 실패 상태를 저장하지 못했습니다.", storageError);
      }
    }

    return {
      ok: false,
      code: "measurement-failed",
      message: error.message
    };
  } finally {
    isStartingMeasurement = false;
    if (state?.attempt && !state.attempt.settled) {
      settleProbeAttempt(state.attempt, {
        error: "측정 요청이 중단되었습니다."
      });
    }
    if (activeMeasurement === state) {
      activeMeasurement = null;
    }
  }
}

async function handleTabUpdated(tabId, changeInfo, tab) {
  if (!changeInfo.url) {
    return;
  }

  const pageIdentity = getPageIdentity(changeInfo.url || tab.url);
  if (activeMeasurement?.tabId === tabId && pageIdentity !== activeMeasurement.pageIdentity) {
    activeMeasurement.pageChanged = true;
    if (activeMeasurement.attempt && !activeMeasurement.attempt.settled) {
      settleProbeAttempt(activeMeasurement.attempt, {
        error: "측정 중 페이지가 변경되어 요청을 취소했습니다."
      });
    }
  }

  await clearStaleTabRecords(tabId, pageIdentity);
}

function handleTabRemoved(tabId) {
  if (activeMeasurement?.tabId === tabId) {
    activeMeasurement.pageChanged = true;
    if (activeMeasurement.attempt && !activeMeasurement.attempt.settled) {
      settleProbeAttempt(activeMeasurement.attempt, {
        error: "측정 중 탭이 닫혀 요청을 취소했습니다."
      });
    }
  }

  clearStaleTabRecords(tabId, null).catch((error) => {
    console.error("탭 종료 시 서버시간 결과를 정리하지 못했습니다.", error);
  });
}

chrome.runtime.onInstalled.addListener(() => {
  enableActionClickToOpenPanel();
  void synchronizeServerTime();
});
chrome.runtime.onStartup.addListener(() => {
  enableActionClickToOpenPanel();
  void synchronizeServerTime();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SERVER_TIME_SYNC_ALARM_NAME) {
    void synchronizeServerTime();
    return;
  }

  if (typeof alarm.name !== "string" || !alarm.name.startsWith(SCHEDULE_ALARM_PREFIX)) {
    return;
  }

  handleScheduleAlarm(alarm).catch((error) => {
    console.error("티켓팅 알림을 표시하지 못했습니다.", error);
  });
});
chrome.storage.onChanged.addListener(handleScheduleStorageChanged);
void synchronizeServerTime();

chrome.webRequest.onBeforeRequest.addListener(
  handleProbeBeforeRequest,
  {
    urls: HTTP_URL_PATTERNS,
    types: ["xmlhttprequest"]
  }
);
chrome.webRequest.onHeadersReceived.addListener(
  handleProbeHeadersReceived,
  {
    urls: HTTP_URL_PATTERNS,
    types: ["xmlhttprequest"]
  },
  ["responseHeaders"]
);
chrome.webRequest.onErrorOccurred.addListener(
  handleProbeRequestError,
  {
    urls: HTTP_URL_PATTERNS,
    types: ["xmlhttprequest"]
  }
);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  handleTabUpdated(tabId, changeInfo, tab).catch((error) => {
    console.error("페이지 변경 시 서버시간 결과를 정리하지 못했습니다.", error);
  });
});
chrome.tabs.onRemoved.addListener(handleTabRemoved);

// 화면 표시용 상태 계산에만 쓰므로, 표준시간 기준이 없으면 시스템 시각을 사용한다.
function getStatusNowMs() {
  const serverTimeMs = getCurrentServerTimeMs();
  return Number.isFinite(serverTimeMs) ? serverTimeMs : Date.now();
}

async function handlePerformanceMessage(message, sender) {
  switch (message.type) {
    case "KOPIS_LIST":
      return fetchPerformanceList(message.state, message.page, message.filters);
    case "KOPIS_DETAIL":
      return { success: true, detail: await fetchPerformanceDetail(message.performanceId) };
    case "FAVORITES_GET":
      return { success: true, favorites: await getFavorites() };
    case "FAVORITES_ADD": {
      const detail = await fetchPerformanceDetail(message.performanceId);
      const favorites = await addFavorite(createFavoriteFromDetail(detail));
      return { success: true, favorites };
    }
    case "FAVORITES_ADD_MANUAL":
      // 직접 추가는 사이드 패널(확장 프로그램 페이지)에서만 받는다. 웹페이지의 콘텐츠 스크립트는 탭 정보가 있다.
      if (sender.tab) {
        throw new Error("지원하지 않는 요청입니다.");
      }
      return { success: true, favorites: await addFavorite(createManualFavorite(message.favorite)) };
    case "FAVORITES_REMOVE":
      if (typeof message.performanceId !== "string" || !message.performanceId) {
        throw new Error("관심공연 ID가 올바르지 않습니다.");
      }
      return { success: true, favorites: await removeFavorite(message.performanceId) };
    case "ALARM_GET":
      return {
        success: true,
        alarm: await getWebScheduleSummary(message.performanceId, getStatusNowMs())
      };
    case "ALARM_LIST":
      return { success: true, alarms: await getWebScheduleSummaries(getStatusNowMs()) };
    case "ALARM_ADD": {
      const detail = await fetchPerformanceDetail(message.alarm?.performanceId);
      return { success: true, ...(await addWebSchedule(message.alarm, detail, getStatusNowMs())) };
    }
    default:
      throw new Error("지원하지 않는 공연 요청입니다.");
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id === chrome.runtime.id && PERFORMANCE_MESSAGE_TYPES.has(message?.type)) {
    handlePerformanceMessage(message, sender)
      .then(sendResponse)
      .catch((error) => {
        console.error("공연 정보 요청을 처리하지 못했습니다.", message.type, error);
        sendResponse({ success: false, code: error.code || "failed", message: error.message });
      });

    return true;
  }

  if (message?.type === "SYNCHRONIZE_KOREAN_TIME") {
    synchronizeServerTime()
      .then(sendResponse)
      .catch((error) => {
        console.error("한국 표준시간 동기화 요청을 처리하지 못했습니다.", error);
        sendResponse({ ok: false, message: error.message });
      });

    return true;
  }

  if (message?.type !== "START_SERVER_TIME_MEASUREMENT") {
    return;
  }

  startMeasurement(message)
    .then(sendResponse)
    .catch((error) => {
      console.error("서버시간 측정을 시작하지 못했습니다.", error);
      sendResponse({
        ok: false,
        code: "measurement-start-failed",
        message: error.message
      });
    });

  return true;
});
