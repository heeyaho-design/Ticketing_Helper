const UTCTIME_KOREA_URL = "https://utctime.app/api/now/Asia/Seoul";
const KOREA_TIME_ZONE = "Asia/Seoul";
const KOREA_UTC_OFFSET = "+09:00";
const MAX_DATETIME_DIFFERENCE_MS = 1000;

function isKoreanStandardTimeResponse(data) {
  if (data.timezone !== KOREA_TIME_ZONE || data.utc_offset !== KOREA_UTC_OFFSET) {
    return false;
  }

  if (typeof data.datetime !== "string" || !data.datetime.endsWith(KOREA_UTC_OFFSET)) {
    return false;
  }

  const datetimeMs = Date.parse(data.datetime);
  return Number.isFinite(datetimeMs)
    && Math.abs(datetimeMs - data.unix_ms) < MAX_DATETIME_DIFFERENCE_MS;
}

export async function fetchKoreanTime() {
  const requestStartedAt = performance.now();
  const response = await fetch(UTCTIME_KOREA_URL, {
    method: "GET",
    headers: {
      Accept: "application/json"
    },
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`UTCTime API 요청 실패: HTTP ${response.status}`);
  }

  const data = await response.json();
  const responseCompletedAt = performance.now();

  if (
    !data
    || !Number.isSafeInteger(data.unix_ms)
    || !Number.isFinite(new Date(data.unix_ms).getTime())
  ) {
    throw new Error("UTCTime API 응답에 유효한 unix_ms가 없습니다.");
  }

  if (!isKoreanStandardTimeResponse(data)) {
    throw new Error("UTCTime API 응답이 한국 표준시간(Asia/Seoul, +09:00) 기준이 아닙니다.");
  }

  const roundTripMs = responseCompletedAt - requestStartedAt;

  return {
    unixMs: data.unix_ms + roundTripMs / 2,
    performanceMs: responseCompletedAt
  };
}
