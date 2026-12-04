import {
  getHostPermissionPattern,
  getPageIdentity,
  getSiteForUrl,
  HTTP_URL_PATTERNS
} from "./server-time.js";

const SERVER_TIME_STORAGE_KEY = "serverTimeMeasurements";
const MEASUREMENT_TIMEOUT_MS = 12000;
const EXTENSION_ORIGIN = `chrome-extension://${chrome.runtime.id}`;
let activeMeasurement = null;
let isStartingMeasurement = false;
let storageWriteQueue = Promise.resolve();

function enableActionClickToOpenPanel() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => {
      console.error("사이드 패널 열기 설정에 실패했습니다.", error);
    });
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

chrome.runtime.onInstalled.addListener(enableActionClickToOpenPanel);
chrome.runtime.onStartup.addListener(enableActionClickToOpenPanel);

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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
