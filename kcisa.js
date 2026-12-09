const KCISA_API_URL = "https://api.kcisa.kr/openapi/CNV_060/request";
const KCISA_CONFIG_FILE = "kcisa-config.local.json";
const KCISA_PERFORMANCE_TYPES = new Set([
  "연극",
  "뮤지컬",
  "오페라",
  "음악",
  "콘서트",
  "국악",
  "무용",
  "전시",
  "기타"
]);
const KCISA_OUTPUT_FIELDS = [
  "title",
  "type",
  "eventPeriod",
  "eventSite",
  "charge",
  "contactPoint",
  "url",
  "imageObject",
  "description",
  "viewCount"
];

async function loadServiceKey() {
  let response;
  try {
    response = await fetch(chrome.runtime.getURL(KCISA_CONFIG_FILE), {
      cache: "no-store"
    });
  } catch {
    throw new Error("KCISA 설정 파일을 읽지 못했습니다. 설정 파일을 확인해 주세요.");
  }

  if (!response.ok) {
    throw new Error("KCISA 설정 파일을 찾을 수 없습니다.");
  }

  let config;
  try {
    config = await response.json();
  } catch {
    throw new Error("KCISA 설정 파일의 JSON 형식이 올바르지 않습니다.");
  }

  if (typeof config?.serviceKey !== "string" || !config.serviceKey.trim()) {
    throw new Error("kcisa-config.local.json에 발급받은 serviceKey를 설정해 주세요.");
  }

  return config.serviceKey.trim();
}

function normalizePerformance(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    throw new Error("KCISA 응답의 공연 항목 형식이 올바르지 않습니다.");
  }

  return Object.fromEntries(KCISA_OUTPUT_FIELDS.map((field) => {
    const value = item[field];
    return [field, value == null ? "" : String(value)];
  }));
}

function parseResponse(payload) {
  const response = payload?.response;
  const header = response?.header;
  if (String(header?.resultCode) !== "0000") {
    const code = header?.resultCode || "unknown";
    throw new Error(`KCISA API가 오류 응답을 반환했습니다. 코드: ${code}`);
  }

  const rawItems = response?.body?.items?.item;
  if (rawItems == null) {
    return [];
  }

  const items = Array.isArray(rawItems) ? rawItems : [rawItems];
  return items.map(normalizePerformance);
}

export async function fetchCulturalPerformances({
  serviceKey,
  dtype,
  title,
  numOfRows = 10,
  pageNo = 1
} = {}) {
  if (typeof dtype !== "string" || !KCISA_PERFORMANCE_TYPES.has(dtype)) {
    throw new Error("KCISA 공연 분류(dtype)가 올바르지 않습니다.");
  }
  if (typeof title !== "string" || title.trim().length < 2) {
    throw new Error("KCISA 제목(title)은 두 글자 이상 입력해야 합니다.");
  }
  if (!Number.isInteger(numOfRows) || numOfRows < 1) {
    throw new Error("KCISA 조회 건수(numOfRows)는 양의 정수여야 합니다.");
  }
  if (!Number.isInteger(pageNo) || pageNo < 1) {
    throw new Error("KCISA 페이지(pageNo)는 양의 정수여야 합니다.");
  }

  const key = typeof serviceKey === "string" && serviceKey.trim()
    ? serviceKey.trim()
    : await loadServiceKey();
  const url = new URL(KCISA_API_URL);
  url.search = new URLSearchParams({
    serviceKey: key,
    numOfRows: String(numOfRows),
    pageNo: String(pageNo),
    dtype,
    title: title.trim()
  }).toString();

  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
  } catch {
    throw new Error("KCISA API에 연결하지 못했습니다.");
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new Error("KCISA API 요청이 많습니다. 잠시 후 다시 시도해 주세요.");
    }
    throw new Error(`KCISA API 요청에 실패했습니다. HTTP ${response.status}`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("KCISA API 응답이 JSON 형식이 아닙니다.");
  }

  return parseResponse(payload);
}

export async function searchCulturalPerformances(title, {
  dtype,
  serviceKey,
  numOfRows = 10,
  pageNo = 1
} = {}) {
  if (typeof title !== "string" || title.trim().length < 2) {
    throw new Error("공연명은 두 글자 이상 입력해야 합니다.");
  }
  if (typeof dtype !== "string" || !KCISA_PERFORMANCE_TYPES.has(dtype)) {
    throw new Error("공연 분류를 선택해 주세요.");
  }

  const key = typeof serviceKey === "string" && serviceKey.trim()
    ? serviceKey.trim()
    : await loadServiceKey();
  return fetchCulturalPerformances({
    serviceKey: key,
    dtype,
    title: title.trim(),
    numOfRows,
    pageNo
  });
}
