const KOPIS_BASE_URL = "https://kopis.or.kr/openApi/restful/pblprfr";
const KOPIS_CONFIG_PATH = "kopis-config.local.json";
const KOPIS_REQUEST_TIMEOUT_MS = 10000;
// 공연 예정 조회 범위. 실측 결과 1년 이후로는 결과가 늘지 않았다.
const UPCOMING_RANGE_DAYS = 365;
const KOREAN_DAY_MS = 24 * 60 * 60 * 1000;
const SERVICE_KEY_PLACEHOLDER = "여기에_KOPIS_인증키를_입력하세요";
const PERFORMANCE_ID_PATTERN = /^PF\d+$/;

export const PERFORMANCE_PAGE_SIZE = 20;

const PERFORMANCE_STATE_CODES = Object.freeze({
  ongoing: "02",
  upcoming: "01"
});
const GENRE_CODES = Object.freeze({
  "연극": "AAAA",
  "뮤지컬": "GGGA",
  "서양음악(클래식)": "CCCA",
  "한국음악(국악)": "CCCC",
  "대중음악": "CCCD",
  "무용(서양/한국무용)": "BBBC",
  "대중무용": "BBBE",
  "복합": "EEEA",
  "서커스/마술": "EEEB"
});
// KOPIS 시도 코드(signgucode). 광주·전남은 2026년 통합(전남광주통합특별시) 후 12를 쓴다.
const REGION_CODES = Object.freeze({
  "서울": "11",
  "경기": "41",
  "인천": "28",
  "대전": "30",
  "세종": "36",
  "대구": "27",
  "부산": "26",
  "울산": "31",
  "광주·전남": "12",
  "강원": "51",
  "충북": "43",
  "충남": "44",
  "전북": "52",
  "경북": "47",
  "경남": "48",
  "제주": "50"
});
const MAX_QUERY_LENGTH = 100;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const koreanDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

let serviceKeyPromise = null;

export class KopisError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "KopisError";
    this.code = code;
  }
}

async function readServiceKey() {
  let config;
  try {
    const response = await fetch(chrome.runtime.getURL(KOPIS_CONFIG_PATH), { cache: "no-store" });
    config = await response.json();
  } catch (error) {
    throw new KopisError(
      "missing-key",
      `KOPIS 인증키 파일(${KOPIS_CONFIG_PATH})을 읽을 수 없습니다. 예시 파일을 복사해 인증키를 입력한 뒤 확장 프로그램을 다시 로드해 주세요.`,
      { cause: error }
    );
  }

  const serviceKey = typeof config?.serviceKey === "string" ? config.serviceKey.trim() : "";
  if (!serviceKey || serviceKey === SERVICE_KEY_PLACEHOLDER) {
    throw new KopisError(
      "missing-key",
      `${KOPIS_CONFIG_PATH}에 KOPIS 인증키를 입력한 뒤 확장 프로그램을 다시 로드해 주세요.`
    );
  }
  return serviceKey;
}

function getServiceKey() {
  if (!serviceKeyPromise) {
    serviceKeyPromise = readServiceKey();
    serviceKeyPromise.catch(() => {
      serviceKeyPromise = null;
    });
  }
  return serviceKeyPromise;
}

function toKopisDate(unixMs) {
  return koreanDateFormatter.format(new Date(unixMs)).replaceAll("-", "");
}

function decodeXmlText(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

// 서비스 워커에는 DOMParser가 없으므로, 중첩 없는 KOPIS 응답 요소만 추출한다.
function getElementBlocks(xml, tagName) {
  const pattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, "g");
  return Array.from(xml.matchAll(pattern), (match) => match[1]);
}

function getElementText(xml, tagName) {
  const [block] = getElementBlocks(xml, tagName);
  return block === undefined ? "" : decodeXmlText(block);
}

function getSafeHttpUrl(value) {
  if (!value) {
    return null;
  }

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    if (url.hostname.endsWith("kopis.or.kr")) {
      url.protocol = "https:";
    }
    return url.href;
  } catch {
    return null;
  }
}

function formatPeriod(from, to) {
  if (!from && !to) {
    return "";
  }
  return `${from || "미정"} ~ ${to || "미정"}`;
}

async function requestKopisXml(path, params) {
  const serviceKey = await getServiceKey();
  const url = new URL(`${KOPIS_BASE_URL}${path}`);
  url.searchParams.set("service", serviceKey);
  Object.entries(params).forEach(([name, value]) => {
    url.searchParams.set(name, value);
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), KOPIS_REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url.href, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/xml" },
      signal: controller.signal
    });
  } catch (error) {
    throw new KopisError(
      "network",
      error.name === "AbortError"
        ? "KOPIS 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요."
        : "KOPIS에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요."
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new KopisError("http", `KOPIS 요청에 실패했습니다. (HTTP ${response.status})`);
  }

  const xml = await response.text();
  const returnCode = getElementText(xml, "returncode");
  if (returnCode && returnCode !== "00") {
    const errorMessage = getElementText(xml, "errmsg") || "알 수 없는 오류";
    throw new KopisError(
      returnCode === "02" ? "invalid-key" : "api",
      returnCode === "02"
        ? "KOPIS 인증키가 등록되지 않았거나 올바르지 않습니다."
        : `KOPIS 오류: ${errorMessage}`
    );
  }
  if (!/<dbs[\s>]/.test(xml) && !/<dbs\s*\/>/.test(xml)) {
    throw new KopisError("format", "KOPIS 응답 형식이 올바르지 않습니다.");
  }
  return xml;
}

function normalizeListItem(block) {
  const id = getElementText(block, "mt20id");
  const title = getElementText(block, "prfnm");
  if (!PERFORMANCE_ID_PATTERN.test(id) || !title) {
    return null;
  }

  return {
    id,
    title,
    genre: getElementText(block, "genrenm") || null,
    venue: getElementText(block, "fcltynm"),
    period: formatPeriod(getElementText(block, "prfpdfrom"), getElementText(block, "prfpdto")),
    poster: getSafeHttpUrl(getElementText(block, "poster"))
  };
}

function toKopisDateFromIso(isoDate) {
  return isoDate.replaceAll("-", "");
}

function validateListFilters(filters) {
  const query = typeof filters?.query === "string" ? filters.query.trim() : "";
  const genre = typeof filters?.genre === "string" ? filters.genre : "";
  const region = typeof filters?.region === "string" ? filters.region : "";
  const startDate = typeof filters?.startDate === "string" ? filters.startDate : "";
  const endDate = typeof filters?.endDate === "string" ? filters.endDate : "";

  if (query.length > MAX_QUERY_LENGTH) {
    throw new KopisError("invalid-request", `검색어는 ${MAX_QUERY_LENGTH}자 이하로 입력해 주세요.`);
  }
  if (genre && !GENRE_CODES[genre]) {
    throw new KopisError("invalid-request", "지원하지 않는 장르입니다.");
  }
  if (region && !REGION_CODES[region]) {
    throw new KopisError("invalid-request", "지원하지 않는 지역입니다.");
  }
  if ((startDate && !ISO_DATE_PATTERN.test(startDate)) || (endDate && !ISO_DATE_PATTERN.test(endDate))) {
    throw new KopisError("invalid-request", "공연 기간 날짜 형식이 올바르지 않습니다.");
  }
  if (startDate && endDate && startDate > endDate) {
    throw new KopisError("invalid-request", "시작일은 종료일보다 늦을 수 없습니다.");
  }
  return { query, genre, region, startDate, endDate };
}

// KOPIS는 [stdate, eddate]와 공연 기간이 겹치는 공연을 돌려준다. 입력이 없는 쪽은 공연 상태별 기본 범위를 쓴다.
function getListDateRange(state, filters, nowMs) {
  const today = toKopisDate(nowMs);
  const defaultEnd = state === "ongoing"
    ? today
    : toKopisDate(nowMs + UPCOMING_RANGE_DAYS * KOREAN_DAY_MS);
  let stdate = filters.startDate ? toKopisDateFromIso(filters.startDate) : today;
  let eddate = filters.endDate ? toKopisDateFromIso(filters.endDate) : defaultEnd;

  if (stdate > eddate) {
    if (!filters.startDate) {
      stdate = eddate;
    } else {
      eddate = stdate;
    }
  }
  return { stdate, eddate };
}

export async function fetchPerformanceList(state, page, filters) {
  const stateCode = PERFORMANCE_STATE_CODES[state];
  if (!stateCode) {
    throw new KopisError("invalid-request", "지원하지 않는 공연 상태입니다.");
  }
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new KopisError("invalid-request", "페이지 번호가 올바르지 않습니다.");
  }

  const listFilters = validateListFilters(filters);
  const params = {
    ...getListDateRange(state, listFilters, Date.now()),
    prfstate: stateCode,
    cpage: String(page),
    rows: String(PERFORMANCE_PAGE_SIZE)
  };
  if (listFilters.query) {
    params.shprfnm = listFilters.query;
  }
  if (listFilters.genre) {
    params.shcate = GENRE_CODES[listFilters.genre];
  }
  if (listFilters.region) {
    params.signgucode = REGION_CODES[listFilters.region];
  }

  const xml = await requestKopisXml("", params);
  const items = getElementBlocks(xml, "db");
  const performances = items.map(normalizeListItem).filter(Boolean);

  // KOPIS는 전체 개수를 주지 않으므로 페이지가 가득 찼는지로 다음 페이지 존재 여부를 판단한다.
  return {
    success: true,
    state,
    page,
    pageSize: PERFORMANCE_PAGE_SIZE,
    count: performances.length,
    hasMore: items.length === PERFORMANCE_PAGE_SIZE,
    performances
  };
}

function normalizeBookingLinks(xml) {
  const seenUrls = new Set();
  return getElementBlocks(xml, "relate")
    .map((block) => ({
      name: getElementText(block, "relatenm") || "예매처",
      url: getSafeHttpUrl(getElementText(block, "relateurl"))
    }))
    .filter((link) => {
      if (!link.url || seenUrls.has(link.url)) {
        return false;
      }
      seenUrls.add(link.url);
      return true;
    });
}

export async function fetchPerformanceDetail(performanceId) {
  if (typeof performanceId !== "string" || !PERFORMANCE_ID_PATTERN.test(performanceId)) {
    throw new KopisError("invalid-request", "공연 ID가 올바르지 않습니다.");
  }

  const xml = await requestKopisXml(`/${encodeURIComponent(performanceId)}`, {});
  const [block] = getElementBlocks(xml, "db");
  if (!block || getElementText(block, "mt20id") !== performanceId) {
    throw new KopisError("not-found", "공연 상세정보를 찾을 수 없습니다.");
  }

  return {
    id: performanceId,
    title: getElementText(block, "prfnm"),
    genre: getElementText(block, "genrenm") || null,
    venue: getElementText(block, "fcltynm"),
    period: formatPeriod(getElementText(block, "prfpdfrom"), getElementText(block, "prfpdto")),
    state: getElementText(block, "prfstate"),
    poster: getSafeHttpUrl(getElementText(block, "poster")),
    cast: getElementText(block, "prfcast"),
    runtime: getElementText(block, "prfruntime"),
    age: getElementText(block, "prfage"),
    price: getElementText(block, "pcseguidance"),
    showTimes: getElementText(block, "dtguidance"),
    bookingLinks: normalizeBookingLinks(block)
  };
}
