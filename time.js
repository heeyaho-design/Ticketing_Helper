const HOURORA_TIME_URL = "https://hourora.app/api/v1/time?tz=Asia/Seoul";

export async function fetchKoreanTime() {
  const requestStartedAt = performance.now();
  const response = await fetch(HOURORA_TIME_URL, {
    method: "GET",
    headers: {
      Accept: "application/json"
    },
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`Hourora API 요청 실패: HTTP ${response.status}`);
  }

  const data = await response.json();
  const responseCompletedAt = performance.now();

  if (
    !data
    || !Number.isSafeInteger(data.unixMs)
    || !Number.isFinite(new Date(data.unixMs).getTime())
  ) {
    throw new Error("Hourora API 응답에 유효한 unixMs가 없습니다.");
  }

  const roundTripMs = responseCompletedAt - requestStartedAt;

  return {
    unixMs: data.unixMs + roundTripMs / 2,
    performanceMs: responseCompletedAt
  };
}
