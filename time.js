const NAVER_TIME_URL = "https://www.naver.com/";
const TIME_REQUEST_TIMEOUT_MS = 10000;
const INITIAL_PROBE_COUNT = 2;
const BOUNDARY_PROBE_COUNT = 10;
const RECENT_RTT_COUNT = 5;
const BOUNDARY_SCHEDULE_MARGIN_MS = 50;
const BUSY_WAIT_THRESHOLD_MS = 15;
const SECOND_MS = 1000;

async function waitUntilPerformanceMs(targetMs) {
  const delayMs = targetMs - performance.now() - BUSY_WAIT_THRESHOLD_MS;
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  // setTimeout의 지연 오차를 줄이기 위해 마지막 몇 ms만 직접 기다린다.
  while (performance.now() < targetMs) {
    // 목표 시각까지 대기
  }
}

async function requestDateHeader() {
  const sentAtMs = performance.now();
  let response;
  try {
    response = await fetch(NAVER_TIME_URL, {
      method: "HEAD",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(TIME_REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    if (error.name === "TimeoutError") {
      throw new Error(`네이버 응답 시간이 ${TIME_REQUEST_TIMEOUT_MS / 1000}초를 초과했습니다.`);
    }
    throw new Error(`네이버 시간 요청 실패: ${error.message}`);
  }
  const receivedAtMs = performance.now();

  if (!response.ok) {
    throw new Error(`네이버 시간 요청 실패: HTTP ${response.status}`);
  }
  const dateHeaderMs = Date.parse(response.headers.get("date") || "");
  if (!Number.isFinite(dateHeaderMs)) {
    throw new Error("네이버 응답에 유효한 Date 헤더가 없습니다.");
  }
  return { sentAtMs, receivedAtMs, dateHeaderMs };
}

function getMedianRecentRttMs(roundTripsMs) {
  const recent = roundTripsMs.slice(-RECENT_RTT_COUNT).sort((a, b) => a - b);
  return recent[Math.floor(recent.length / 2)];
}

// Date 헤더는 초 단위이므로, 요청을 서버의 초 경계에 맞춰 보내며
// "서버 시각 - performance.now()" 오프셋의 가능한 범위 [lowerMs, upperMs]를 좁힌다.
export async function fetchKoreanTime() {
  let lowerMs = -Infinity;
  let upperMs = Infinity;
  const roundTripsMs = [];
  const applyProbe = ({ sentAtMs, receivedAtMs, dateHeaderMs }) => {
    // 서버는 [sentAtMs, receivedAtMs] 사이 어느 시점에 [dateHeaderMs, dateHeaderMs + 1초) 시각이었다.
    lowerMs = Math.max(lowerMs, dateHeaderMs - receivedAtMs);
    upperMs = Math.min(upperMs, dateHeaderMs + SECOND_MS - sentAtMs);
    roundTripsMs.push(receivedAtMs - sentAtMs);
    if (lowerMs > upperMs) {
      throw new Error("네이버 시간 측정값이 서로 맞지 않습니다. 다시 측정합니다.");
    }
  };

  for (let index = 0; index < INITIAL_PROBE_COUNT; index += 1) {
    applyProbe(await requestDateHeader());
  }

  for (let index = 0; index < BOUNDARY_PROBE_COUNT; index += 1) {
    const middleOffsetMs = (lowerMs + upperMs) / 2;
    const rttMs = getMedianRecentRttMs(roundTripsMs);
    const nextBoundaryMs = Math.ceil(
      (performance.now() + middleOffsetMs + rttMs + BOUNDARY_SCHEDULE_MARGIN_MS) / SECOND_MS
    ) * SECOND_MS;
    await waitUntilPerformanceMs(nextBoundaryMs - middleOffsetMs - rttMs / 2);
    applyProbe(await requestDateHeader());
  }

  const performanceMs = performance.now();
  return {
    unixMs: performanceMs + (lowerMs + upperMs) / 2,
    performanceMs
  };
}
