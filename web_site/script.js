"use strict";

const genres = [
  "대중음악",
  "뮤지컬",
  "연극",
  "대중무용",
  "무용(서양/한국무용)",
  "서커스/마술",
  "한국음악(국악)",
  "서양음악(클래식)",
  "복합"
];

const EXTENSION_CHANNEL = "ticketing-helper";
const EXTENSION_PING_TIMEOUT_MS = 1500;
const EXTENSION_REQUEST_TIMEOUT_MS = 20000;
const DATE_FILTER_RANGE_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const koreanIsoDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});
const EXTENSION_MISSING_MESSAGE =
  "티켓 메이트 확장 프로그램이 필요합니다. 확장 프로그램을 설치·활성화한 뒤 페이지를 새로고침해 주세요.";
const PERFORMANCE_PAGE_SIZE = 20;
const API_STATE_BY_STATUS = Object.freeze({
  live: "ongoing",
  upcoming: "upcoming"
});
const POSTER_CLASSES = [
  "poster--blue",
  "poster--coral",
  "poster--violet",
  "poster--gold",
  "poster--teal",
  "poster--rose"
];

const performanceList = document.querySelector("#performance-list");
const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#performance-search");
const clearSearchButton = document.querySelector("#clear-search");
const genreFilter = document.querySelector("#genre-filter");
const regionFilter = document.querySelector("#region-filter");
const dateStartInput = document.querySelector("#date-start");
const dateEndInput = document.querySelector("#date-end");
const resetSearchButton = document.querySelector("#reset-search");
const dateError = document.querySelector("#date-error");
const resultCount = document.querySelector("#result-count");
const favoriteCount = document.querySelector("#favorite-count");
const allCount = document.querySelector("#all-count");
const liveCount = document.querySelector("#live-count");
const upcomingCount = document.querySelector("#upcoming-count");
const pageNavigationForm = document.querySelector("#page-navigation-form");
const pageNumberInput = document.querySelector("#page-number");
const pageTotal = document.querySelector("#page-total");
const pagePreviousButton = document.querySelector("#previous-page");
const pageNextButton = document.querySelector("#next-page");
const pageGoButton = document.querySelector("#page-go");
const pageNavigationMessage = document.querySelector("#page-navigation-message");
const statusTabs = Array.from(document.querySelectorAll(".tab-button"));
const navigationLinks = Array.from(document.querySelectorAll(".nav-link"));
const extensionStatus = document.querySelector("#extension-status");

let performances = [];
let activeStatus = "all";
let activeView = "home";
let loadedPerformanceStatus = null;
let loadedPerformancePage = null;
let performanceRequestId = 0;
let performanceAbortController = null;
let isLoadingPerformances = false;
let performanceLoadError = "";
// KOPIS 요청에 실제로 적용된 검색·필터 조건. 입력값은 검색 버튼이나 필터 변경 시점에만 반영한다.
let appliedFilters = { query: "", genre: "", region: "", startDate: "", endDate: "" };
let filterGeneration = 0;
const totalPerformanceCounts = {
  live: null,
  upcoming: null
};
const performanceCountLoading = {
  live: false,
  upcoming: false
};
const performanceCountErrors = {
  live: false,
  upcoming: false
};
const performancePageSummaryPromises = {
  live: new Map(),
  upcoming: new Map()
};
const performanceCountPromises = {
  live: null,
  upcoming: null
};
const paginationByStatus = {
  all: { page: 1, pageItemCount: null, totalPages: null, hasMore: false },
  live: { page: 1, pageItemCount: null, totalPages: null, hasMore: false },
  upcoming: { page: 1, pageItemCount: null, totalPages: null, hasMore: false }
};
const favoriteError = document.querySelector("#favorite-error");
const heroSection = document.querySelector(".hero");
const performanceSection = document.querySelector("#performances");
const favoritesPage = document.querySelector("#favorites-page");
const favoritesPageList = document.querySelector("#favorites-page-list");
const favoritesPageCount = document.querySelector("#favorites-page-count");
const favoritesPageError = document.querySelector("#favorites-page-error");
const FAVORITES_HASH = "#favorites";
const performanceDialog = document.querySelector("#performance-dialog");
const performanceDialogClose = document.querySelector("#performance-dialog-close");
const performanceDialogPoster = document.querySelector("#performance-dialog-poster");
const performanceDialogGenre = document.querySelector("#performance-dialog-genre");
const performanceDialogTitle = document.querySelector("#performance-dialog-title");
const performanceDialogStatus = document.querySelector("#performance-dialog-status");
const performanceDialogDetails = document.querySelector("#performance-dialog-details");
const performanceDialogBooking = document.querySelector("#performance-dialog-booking");
const performanceDialogFavorite = document.querySelector("#performance-dialog-favorite");
const DETAIL_FIELDS = [
  ["period", "공연 기간"],
  ["venue", "공연 장소"],
  ["showTimes", "공연 시간"],
  ["runtime", "관람 시간"],
  ["age", "관람 연령"],
  ["cast", "출연"],
  ["price", "티켓 가격"]
];

// 관심공연은 확장 프로그램 저장소가 기준이며, id → 저장된 공연 요약 정보로 보관한다.
const favorites = new Map();
const pendingFavoriteIds = new Set();
let favoriteLoadError = "";
let dialogPerformanceId = null;
let dialogRequestId = 0;

function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function getGenreLabel(performance) {
  return typeof performance.genre === "string" && performance.genre.trim()
    ? performance.genre.trim()
    : "장르 미분류";
}

function getSafeHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function toIsoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parsePerformancePeriod(period) {
  const localizedDates = period.match(
    /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*[~～–—-]\s*(?:(\d{4})\s*년\s*)?(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일/
  );
  if (localizedDates) {
    const startYear = Number(localizedDates[1]);
    const startMonth = Number(localizedDates[2]);
    const endYear = Number(localizedDates[4] || startYear);
    const endMonth = Number(localizedDates[5] || startMonth);
    return {
      startDate: toIsoDate(startYear, startMonth, Number(localizedDates[3])),
      endDate: toIsoDate(endYear, endMonth, Number(localizedDates[6]))
    };
  }

  const numericDates = Array.from(
    period.matchAll(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/g)
  );
  if (numericDates.length >= 2) {
    const toDate = (match) => toIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
    return {
      startDate: toDate(numericDates[0]),
      endDate: toDate(numericDates[1])
    };
  }

  return { startDate: null, endDate: null };
}

function validatePerformanceListResponse(response, apiState, page, status, includePerformances = true) {
  if (
    !response
    || typeof response !== "object"
    || response.success !== true
    || response.state !== apiState
    || response.page !== page
    || response.pageSize !== PERFORMANCE_PAGE_SIZE
    || !Number.isInteger(response.count)
    || response.count < 0
    || typeof response.hasMore !== "boolean"
    || !Array.isArray(response.performances)
    || response.count !== response.performances.length
    || response.performances.length > PERFORMANCE_PAGE_SIZE
    || (
      response.totalCount != null
      && (!Number.isSafeInteger(response.totalCount) || response.totalCount < 0)
    )
  ) {
    throw new Error(
      typeof response?.message === "string" && response.message
        ? response.message
        : "공연 목록 응답 형식이 올바르지 않습니다."
    );
  }

  const loadedPerformances = includePerformances
    ? response.performances.map((performance, index) => {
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
        || (performance.poster != null && typeof performance.poster !== "string")
        || (performance.genre != null && typeof performance.genre !== "string")
      ) {
        throw new Error("공연 정보 응답 형식이 올바르지 않습니다.");
      }

      return {
        id: String(performance.id),
        title: performance.title,
        genre: typeof performance.genre === "string" ? performance.genre.trim() : null,
        venue: performance.venue,
        period: performance.period,
        ...parsePerformancePeriod(performance.period),
        poster: getSafeHttpUrl(performance.poster),
        status,
        posterClass: POSTER_CLASSES[index % POSTER_CLASSES.length]
      };
      })
    : [];

  return {
    performances: loadedPerformances,
    pageItemCount: response.count,
    totalCount: Number.isSafeInteger(response.totalCount) && response.totalCount >= 0
      ? response.totalCount
      : null,
    totalPages: Number.isSafeInteger(response.totalPages) && response.totalPages >= 0
      ? response.totalPages
      : null
  };
}

function createAbortError() {
  return new DOMException("요청이 취소되었습니다.", "AbortError");
}

// 확장 프로그램의 콘텐츠 스크립트(web-bridge.js)가 이 요청을 서비스 워커로 전달한다.
function postExtensionRequest(type, payload, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const cleanup = () => {
      window.removeEventListener("message", handleMessage);
      window.clearTimeout(timeoutId);
      signal?.removeEventListener("abort", handleAbort);
    };
    const handleMessage = (event) => {
      const data = event.data;
      if (
        event.source !== window
        || data?.channel !== EXTENSION_CHANNEL
        || data.direction !== "to-page"
        || data.requestId !== requestId
      ) {
        return;
      }
      cleanup();
      resolve(data.response);
    };
    const handleAbort = () => {
      cleanup();
      reject(createAbortError());
    };
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error("timeout"));
    }, timeoutMs);

    window.addEventListener("message", handleMessage);
    signal?.addEventListener("abort", handleAbort, { once: true });
    window.postMessage(
      { channel: EXTENSION_CHANNEL, direction: "to-extension", requestId, type, payload },
      window.location.origin
    );
  });
}

let extensionReadyPromise = null;

function showExtensionStatus(state, message) {
  extensionStatus.dataset.state = state;
  extensionStatus.textContent = message;
}

function ensureExtensionConnected() {
  if (!extensionReadyPromise) {
    extensionReadyPromise = postExtensionRequest("PING", {}, EXTENSION_PING_TIMEOUT_MS)
      .then((response) => {
        showExtensionStatus("connected", "티켓 메이트 확장 프로그램 연결됨");
        return response;
      })
      .catch(() => {
        extensionReadyPromise = null;
        showExtensionStatus("missing", "확장 프로그램 연결 안 됨");
        throw new Error(EXTENSION_MISSING_MESSAGE);
      });
  }
  return extensionReadyPromise;
}

async function requestExtension(type, payload, signal) {
  await ensureExtensionConnected();
  let response;
  try {
    response = await postExtensionRequest(type, payload, EXTENSION_REQUEST_TIMEOUT_MS, signal);
  } catch (error) {
    if (error.name === "AbortError") {
      throw error;
    }
    throw new Error("확장 프로그램 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.");
  }

  if (!response || response.success !== true) {
    throw new Error(response?.message || "확장 프로그램에서 요청을 처리하지 못했습니다.");
  }
  return response;
}

async function requestPerformancePage(status, page, signal) {
  const apiState = API_STATE_BY_STATUS[status];
  if (!apiState) {
    throw new Error("지원하지 않는 공연 상태입니다.");
  }

  return requestExtension("KOPIS_LIST", { state: apiState, page, filters: appliedFilters }, signal);
}

function hasAppliedFilters() {
  return Boolean(
    appliedFilters.query || appliedFilters.genre || appliedFilters.region || appliedFilters.startDate || appliedFilters.endDate
  );
}

// 필터가 바뀌면 전체 개수·페이지 요약 캐시를 버리고 모든 상태를 1페이지부터 다시 계산한다.
function resetPerformanceTotals() {
  filterGeneration += 1;
  loadedPerformanceStatus = null;
  loadedPerformancePage = null;
  ["live", "upcoming"].forEach((status) => {
    totalPerformanceCounts[status] = null;
    performanceCountLoading[status] = false;
    performanceCountErrors[status] = false;
    performanceCountPromises[status] = null;
    performancePageSummaryPromises[status] = new Map();
  });
  Object.values(paginationByStatus).forEach((pageState) => {
    pageState.page = 1;
    pageState.pageItemCount = null;
    pageState.totalPages = null;
    pageState.hasMore = false;
  });
}

// 기간 검색은 한국 날짜 기준 오늘부터 1년 뒤까지만 허용한다.
function getDateFilterLimits() {
  const nowMs = Date.now();
  return {
    min: koreanIsoDateFormatter.format(new Date(nowMs)),
    max: koreanIsoDateFormatter.format(new Date(nowMs + DATE_FILTER_RANGE_DAYS * DAY_MS))
  };
}

function getDateFilterError() {
  const startDate = dateStartInput.value;
  const endDate = dateEndInput.value;
  const { min, max } = getDateFilterLimits();
  if ([startDate, endDate].some((date) => date && (date < min || date > max))) {
    return `기간은 오늘(${min})부터 1년 뒤(${max})까지 선택할 수 있습니다.`;
  }
  if (startDate && endDate && startDate > endDate) {
    return "시작일은 종료일보다 늦을 수 없습니다.";
  }
  return "";
}

function readFilterInputs() {
  return {
    query: searchInput.value.trim(),
    genre: genreFilter.value === "전체" ? "" : genreFilter.value,
    region: regionFilter.value === "전체" ? "" : regionFilter.value,
    startDate: dateStartInput.value,
    endDate: dateEndInput.value
  };
}

function applyFilters() {
  const nextFilters = readFilterInputs();
  if (getDateFilterError()) {
    renderPerformances();
    return;
  }

  const isSameFilters = Object.keys(nextFilters)
    .every((key) => nextFilters[key] === appliedFilters[key]);
  appliedFilters = nextFilters;
  if (isSameFilters && !performanceLoadError) {
    renderPerformances();
    return;
  }

  resetPerformanceTotals();
  void loadPerformances(activeStatus, 1);
  if (activeStatus === "all") {
    return;
  }
  const otherStatus = activeStatus === "live" ? "upcoming" : "live";
  void ensurePerformanceTotals(otherStatus, 1);
}

function getPerformancePageSummary(status, page, knownResponse) {
  const summaryPromises = performancePageSummaryPromises[status];
  if (summaryPromises.has(page)) {
    return summaryPromises.get(page);
  }

  const summaryPromise = (async () => {
    const responseData = knownResponse || await requestPerformancePage(status, page);
    const loadedResponse = validatePerformanceListResponse(
      responseData,
      API_STATE_BY_STATUS[status],
      page,
      status,
      false
    );
    return {
      pageItemCount: loadedResponse.pageItemCount,
      totalCount: loadedResponse.totalCount,
      totalPages: loadedResponse.totalPages,
      hasMore: responseData.hasMore
    };
  })();

  summaryPromises.set(page, summaryPromise);
  summaryPromise.catch(() => {
    if (summaryPromises.get(page) === summaryPromise) {
      summaryPromises.delete(page);
    }
  });
  return summaryPromise;
}

async function findPerformanceTotals(status, page, knownResponse) {
  let startingPage = page;
  let summary = await getPerformancePageSummary(status, page, knownResponse);

  if (summary.totalCount !== null) {
    return {
      totalCount: summary.totalCount,
      totalPages: summary.totalPages === null
        ? Math.ceil(summary.totalCount / PERFORMANCE_PAGE_SIZE)
        : summary.totalPages
    };
  }

  if (summary.totalPages !== null) {
    if (summary.totalPages === 0) {
      return { totalCount: 0, totalPages: 0 };
    }
    const lastPageSummary = await getPerformancePageSummary(status, summary.totalPages);
    return {
      totalCount: (summary.totalPages - 1) * PERFORMANCE_PAGE_SIZE + lastPageSummary.pageItemCount,
      totalPages: summary.totalPages
    };
  }

  if (summary.pageItemCount === 0 && startingPage > 1) {
    startingPage = 1;
    summary = await getPerformancePageSummary(status, startingPage);
  }

  if (!summary.hasMore) {
    return {
      totalCount: summary.pageItemCount === 0
        ? 0
        : (startingPage - 1) * PERFORMANCE_PAGE_SIZE + summary.pageItemCount,
      totalPages: summary.pageItemCount === 0 ? 0 : startingPage
    };
  }

  let lowPage = startingPage;
  let highPage = startingPage;
  let highSummary;

  while (true) {
    highPage = highPage > Math.floor(Number.MAX_SAFE_INTEGER / 2)
      ? Number.MAX_SAFE_INTEGER
      : highPage * 2;
    if (highPage <= lowPage) {
      throw new Error("전체 공연 페이지 수를 안전하게 계산할 수 없습니다.");
    }

    highSummary = await getPerformancePageSummary(status, highPage);
    if (!highSummary.hasMore) {
      break;
    }
    lowPage = highPage;
  }

  // hasMore changes from true to false at the final page; locate that boundary without fetching every page.
  while (lowPage + 1 < highPage) {
    const middlePage = Math.floor((lowPage + highPage) / 2);
    const middleSummary = await getPerformancePageSummary(status, middlePage);
    if (middleSummary.hasMore) {
      lowPage = middlePage;
    } else {
      highPage = middlePage;
      highSummary = middleSummary;
    }
  }

  return {
    totalCount: (highPage - 1) * PERFORMANCE_PAGE_SIZE + highSummary.pageItemCount,
    totalPages: highPage
  };
}

function ensurePerformanceTotals(status, page, knownResponse) {
  if (totalPerformanceCounts[status] !== null) {
    return Promise.resolve();
  }
  if (performanceCountPromises[status]) {
    return performanceCountPromises[status];
  }

  performanceCountLoading[status] = true;
  performanceCountErrors[status] = false;
  renderPerformances();

  // 계산 도중 필터가 바뀌면 이전 조건의 결과는 버린다.
  const generation = filterGeneration;
  const countPromise = findPerformanceTotals(status, page, knownResponse)
    .then((totals) => {
      if (generation !== filterGeneration) {
        return;
      }
      totalPerformanceCounts[status] = totals.totalCount;
      paginationByStatus[status].totalPages = totals.totalPages;
    })
    .catch((error) => {
      if (generation !== filterGeneration) {
        return;
      }
      performanceCountErrors[status] = true;
      console.error("KOPIS 전체 공연 수를 확인하지 못했습니다.", error);
    })
    .finally(() => {
      if (generation !== filterGeneration) {
        return;
      }
      performanceCountLoading[status] = false;
      performanceCountPromises[status] = null;
      renderPerformances();
    });
  performanceCountPromises[status] = countPromise;
  return countPromise;
}

async function requestPerformanceRange(status, startIndex, endIndex, signal) {
  if (startIndex >= endIndex) {
    return [];
  }

  const firstPage = Math.floor(startIndex / PERFORMANCE_PAGE_SIZE) + 1;
  const lastPage = Math.floor((endIndex - 1) / PERFORMANCE_PAGE_SIZE) + 1;
  const pageResponses = await Promise.all(
    Array.from({ length: lastPage - firstPage + 1 }, async (_, index) => {
      const page = firstPage + index;
      const responseData = await requestPerformancePage(status, page, signal);
      return validatePerformanceListResponse(
        responseData,
        API_STATE_BY_STATUS[status],
        page,
        status
      ).performances;
    })
  );
  const pageItems = pageResponses.flat();
  const firstPageStart = (firstPage - 1) * PERFORMANCE_PAGE_SIZE;
  const range = pageItems.slice(
    startIndex - firstPageStart,
    endIndex - firstPageStart
  );
  if (range.length !== endIndex - startIndex) {
    throw new Error("공연 목록 페이지 응답이 전체 공연 수와 일치하지 않습니다.");
  }
  return range;
}

function deduplicatePerformancesById(performances) {
  const seenIds = new Set();
  return performances.filter((performance) => {
    if (seenIds.has(performance.id)) {
      return false;
    }
    seenIds.add(performance.id);
    return true;
  });
}

async function requestCombinedPerformancePage(page, signal) {
  await Promise.all([
    ensurePerformanceTotals("live", 1),
    ensurePerformanceTotals("upcoming", 1)
  ]);

  const liveTotal = totalPerformanceCounts.live;
  const upcomingTotal = totalPerformanceCounts.upcoming;
  if (liveTotal === null || upcomingTotal === null) {
    throw new Error("전체 공연 수를 확인할 수 없어 목록을 불러오지 못했습니다.");
  }

  const totalCount = liveTotal + upcomingTotal;
  const totalPages = Math.ceil(totalCount / PERFORMANCE_PAGE_SIZE);
  const pageState = paginationByStatus.all;
  pageState.totalPages = totalPages;
  if (totalCount > 0 && page > totalPages) {
    throw new Error(`페이지는 ${totalPages} 이하로 입력해 주세요.`);
  }

  const startIndex = (page - 1) * PERFORMANCE_PAGE_SIZE;
  const endIndex = Math.min(startIndex + PERFORMANCE_PAGE_SIZE, totalCount);
  const liveEndIndex = Math.min(endIndex, liveTotal);
  const upcomingStartIndex = Math.max(0, startIndex - liveTotal);
  const upcomingEndIndex = Math.max(0, endIndex - liveTotal);
  const [livePerformances, upcomingPerformances] = await Promise.all([
    requestPerformanceRange("live", startIndex, liveEndIndex, signal),
    requestPerformanceRange("upcoming", upcomingStartIndex, upcomingEndIndex, signal)
  ]);

  return {
    performances: deduplicatePerformancesById([
      ...livePerformances,
      ...upcomingPerformances
    ]),
    totalCount,
    totalPages,
    hasMore: page < totalPages
  };
}

const HEART_PATH = "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function createHeartIcon() {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", HEART_PATH);
  svg.append(path);
  return svg;
}

function createPerformanceCard(performance) {
  const article = createElement("article", "performance-card");

  // 포스터 영역은 상세 창을 여는 버튼이다. 포스터 이미지가 없으면 색 배경을 보여 준다.
  const poster = createElement("button", `poster ${performance.posterClass}`);
  poster.type = "button";
  poster.dataset.detailId = performance.id;
  poster.setAttribute("aria-haspopup", "dialog");
  poster.setAttribute("aria-label", `${performance.title} 상세 보기`);
  if (performance.poster) {
    const posterImage = createElement("img", "poster-image");
    posterImage.src = performance.poster;
    posterImage.alt = "";
    posterImage.loading = "lazy";
    posterImage.addEventListener("error", () => {
      posterImage.remove();
      poster.classList.remove("has-image");
    }, { once: true });
    poster.classList.add("has-image");
    poster.append(posterImage);
  }
  poster.append(
    createElement("span", "poster-genre", getGenreLabel(performance)),
    createElement("span", "poster-title", performance.title)
  );

  const body = createElement("div", "card-body");
  if (performance.status) {
    body.append(createElement(
      "span",
      `performance-status-badge performance-status-badge--${performance.status}`,
      performance.status === "live" ? "공연 중" : "공연 예정"
    ));
  }
  const title = createElement("h3", "card-title");
  const titleButton = createElement("button", "card-title-button", performance.title);
  titleButton.type = "button";
  titleButton.dataset.detailId = performance.id;
  titleButton.setAttribute("aria-haspopup", "dialog");
  title.append(titleButton);
  body.append(
    title,
    createElement("p", "card-venue", performance.venue || "공연장 정보 없음"),
    createElement("p", "card-period", performance.period || "기간 정보 없음")
  );

  const footer = createElement("div", "card-footer");
  const detailButton = createElement("button", "card-detail-button", "상세 · 예매처 보기");
  detailButton.type = "button";
  detailButton.dataset.detailId = performance.id;
  detailButton.setAttribute("aria-haspopup", "dialog");

  const isFavorite = favorites.has(performance.id);
  const favoriteButton = createElement("button", `favorite-button${isFavorite ? " is-favorite" : ""}`);
  favoriteButton.type = "button";
  favoriteButton.dataset.favoriteId = performance.id;
  favoriteButton.setAttribute("aria-pressed", String(isFavorite));
  favoriteButton.disabled = pendingFavoriteIds.has(performance.id);
  favoriteButton.setAttribute("aria-label", `${performance.title} 관심 공연 ${isFavorite ? "해제" : "추가"}`);
  favoriteButton.append(createHeartIcon());
  footer.append(detailButton, favoriteButton);

  article.append(poster, body, footer);
  return article;
}

function createEmptyState(title, message) {
  const emptyState = createElement("div", "empty-state");
  const mark = createElement("span", "empty-state-mark", "✳");
  mark.setAttribute("aria-hidden", "true");
  emptyState.append(mark, createElement("h3", "", title), createElement("p", "", message));
  return emptyState;
}

// 공연 목록은 KOPIS 요청 단계에서 이미 검색·필터가 적용된다. 관심 공연만 저장된 데이터에서 직접 거른다.
function getVisiblePerformances() {
  return performances;
}

function renderPagination() {
  const pageState = paginationByStatus[activeStatus];
  pageNumberInput.value = String(pageState.page);
  pageNumberInput.min = "1";
  if (pageState.totalPages === null) {
    pageNumberInput.removeAttribute("max");
    pageTotal.textContent = "/ — 페이지";
  } else {
    pageNumberInput.max = String(Math.max(1, pageState.totalPages));
    pageTotal.textContent = `/ ${pageState.totalPages} 페이지`;
  }

  pagePreviousButton.disabled = isLoadingPerformances || pageState.page <= 1;
  pageNextButton.disabled = isLoadingPerformances || (
    pageState.totalPages === null
      ? !pageState.hasMore
      : pageState.page >= pageState.totalPages
  );
  pageNumberInput.disabled = isLoadingPerformances;
  pageGoButton.disabled = isLoadingPerformances;
}

function renderPerformances() {
  renderPagination();
  allCount.textContent = getPerformanceCountLabel("all");
  liveCount.textContent = getPerformanceCountLabel("live");
  upcomingCount.textContent = getPerformanceCountLabel("upcoming");
  favoriteCount.textContent = String(favorites.size);
  favoriteCount.setAttribute("aria-label", `관심 공연 ${favorites.size}개`);
  clearSearchButton.hidden = searchInput.value.length === 0;
  renderFavoritesPage();

  if (isLoadingPerformances) {
    performanceList.replaceChildren(
      createEmptyState("공연을 불러오는 중이에요", "잠시만 기다려 주세요.")
    );
    resultCount.textContent = "불러오는 중";
    return;
  }

  if (performanceLoadError) {
    performanceList.replaceChildren(
      createEmptyState("공연을 불러오지 못했어요", performanceLoadError)
    );
    resultCount.textContent = "0개의 공연";
    return;
  }

  const dateFilterError = getDateFilterError();
  const hasInvalidDateRange = Boolean(dateFilterError);
  dateError.hidden = !hasInvalidDateRange;
  dateError.textContent = dateFilterError;
  const visiblePerformances = hasInvalidDateRange ? [] : getVisiblePerformances();
  performanceList.replaceChildren();

  if (visiblePerformances.length === 0) {
    if (hasAppliedFilters()) {
      performanceList.append(
        createEmptyState("검색 결과가 없어요", "검색어와 장르, 기간 조건을 확인하고 다시 검색해 주세요.")
      );
    } else {
      performanceList.append(
        createEmptyState("표시할 공연이 없어요", "장르, 기간 또는 공연 상태를 바꾸어 확인해 보세요.")
      );
    }
  } else {
    performanceList.append(...visiblePerformances.map(createPerformanceCard));
  }

  const totalLabel = getPerformanceCountLabel(activeStatus);
  resultCount.textContent = /^\d+$/.test(totalLabel)
    ? `총 ${Number(totalLabel).toLocaleString("ko-KR")}개 중 ${visiblePerformances.length}개`
    : `${visiblePerformances.length}개의 공연`;
}

function getPerformanceCountLabel(status) {
  if (status === "all") {
    if (totalPerformanceCounts.live !== null && totalPerformanceCounts.upcoming !== null) {
      return String(totalPerformanceCounts.live + totalPerformanceCounts.upcoming);
    }
    if (performanceCountErrors.live || performanceCountErrors.upcoming) {
      return "오류";
    }
    return performanceCountLoading.live || performanceCountLoading.upcoming ? "…" : "—";
  }

  if (totalPerformanceCounts[status] !== null) {
    return String(totalPerformanceCounts[status]);
  }
  if (performanceCountErrors[status]) {
    return "오류";
  }
  return performanceCountLoading[status] ? "…" : "—";
}

async function loadPerformances(status, page) {
  const apiState = API_STATE_BY_STATUS[status];
  const pageState = paginationByStatus[status];
  if ((!apiState && status !== "all") || !pageState) {
    throw new Error("지원하지 않는 공연 상태입니다.");
  }

  if (performanceAbortController) {
    performanceAbortController.abort();
  }

  const requestId = ++performanceRequestId;
  const controller = new AbortController();
  performanceAbortController = controller;
  pageState.page = page;
  performances = [];
  loadedPerformanceStatus = null;
  loadedPerformancePage = null;
  performanceLoadError = "";
  isLoadingPerformances = true;
  pageNavigationMessage.hidden = true;
  renderPerformances();

  try {
    if (status === "all") {
      const combinedResponse = await requestCombinedPerformancePage(page, controller.signal);
      if (requestId !== performanceRequestId) {
        return;
      }

      performances = combinedResponse.performances;
      pageState.pageItemCount = combinedResponse.performances.length;
      pageState.totalPages = combinedResponse.totalPages;
      pageState.hasMore = combinedResponse.hasMore;
      loadedPerformanceStatus = status;
      loadedPerformancePage = page;
      return;
    }

    const responseData = await requestPerformancePage(status, page, controller.signal);
    const loadedResponse = validatePerformanceListResponse(
      responseData,
      apiState,
      page,
      status
    );
    if (requestId !== performanceRequestId) {
      return;
    }

    performances = loadedResponse.performances;
    pageState.pageItemCount = loadedResponse.pageItemCount;
    if (loadedResponse.totalPages !== null) {
      pageState.totalPages = loadedResponse.totalPages;
    }
    if (loadedResponse.totalCount !== null) {
      totalPerformanceCounts[status] = loadedResponse.totalCount;
      if (loadedResponse.totalPages === null) {
        pageState.totalPages = Math.ceil(loadedResponse.totalCount / PERFORMANCE_PAGE_SIZE);
      }
    }
    pageState.hasMore = responseData.hasMore;
    loadedPerformanceStatus = status;
    loadedPerformancePage = page;
    ensurePerformanceTotals(status, page, responseData);
  } catch (error) {
    if (requestId !== performanceRequestId || error.name === "AbortError") {
      return;
    }
    performanceLoadError = error.message || "공연 목록을 불러오지 못했습니다.";
    console.error("KOPIS 공연 목록을 불러오지 못했습니다.", error);
    if (status !== "all") {
      ensurePerformanceTotals(status, page);
    }
  } finally {
    if (requestId === performanceRequestId) {
      isLoadingPerformances = false;
      performanceAbortController = null;
      renderPerformances();
    }
  }
}

function setActiveStatus(status) {
  const pageState = paginationByStatus[status];
  if (!pageState) {
    throw new Error("지원하지 않는 공연 상태입니다.");
  }

  if (
    status === activeStatus
    && !performanceLoadError
    && (
      isLoadingPerformances
      || (loadedPerformanceStatus === status && loadedPerformancePage === pageState.page)
    )
  ) {
    renderPerformances();
    return;
  }

  if (status !== activeStatus) {
    pageState.page = 1;
  }
  activeStatus = status;
  statusTabs.forEach((tab) => {
    const isActive = tab.dataset.status === status;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  });

  const activeTab = statusTabs.find((tab) => tab.dataset.status === status);
  performanceList.setAttribute("aria-labelledby", activeTab.id);
  void loadPerformances(status, pageState.page);
}

function navigateToPage(pageValue) {
  const page = Number(pageValue);
  const pageState = paginationByStatus[activeStatus];

  if (!Number.isSafeInteger(page) || page < 1) {
    pageNavigationMessage.textContent = "1 이상의 페이지 번호를 입력해 주세요.";
    pageNavigationMessage.hidden = false;
    return;
  }

  if (pageState.totalPages !== null && page > Math.max(1, pageState.totalPages)) {
    pageNavigationMessage.textContent = `페이지는 ${pageState.totalPages} 이하로 입력해 주세요.`;
    pageNavigationMessage.hidden = false;
    return;
  }

  pageNavigationMessage.hidden = true;
  if (
    page === pageState.page
    && loadedPerformanceStatus === activeStatus
    && loadedPerformancePage === page
  ) {
    return;
  }

  void loadPerformances(activeStatus, page);
}

function setActiveView(view) {
  activeView = view;
  navigationLinks.forEach((link) => {
    // 홈(로고 클릭)은 별도 메뉴가 없으므로 공연 둘러보기 메뉴를 선택 상태로 보여 준다.
    const isActive = link.dataset.view === (view === "favorites" ? "favorites" : "discover");
    link.classList.toggle("is-active", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  // 관심 공연은 배너·검색·목록을 숨기고 관심 공연만 있는 화면으로 보여 준다.
  const isFavoritesView = view === "favorites";
  heroSection.hidden = isFavoritesView;
  performanceSection.hidden = isFavoritesView;
  favoritesPage.hidden = !isFavoritesView;
  if (isFavoritesView) {
    renderFavoritesPage();
    void loadFavoriteAlarms();
    window.scrollTo({ top: 0 });
    return;
  }

  if (view === "home") {
    searchInput.value = "";
    if (appliedFilters.query) {
      appliedFilters = { ...appliedFilters, query: "" };
      resetPerformanceTotals();
    }
    setActiveStatus("all");
    void ensurePerformanceTotals("upcoming", 1);
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }

  if (view === "discover") {
    document.querySelector("#performances").scrollIntoView({ behavior: "smooth" });
  }

  renderPerformances();
}

statusTabs.forEach((tab) => {
  tab.addEventListener("click", () => setActiveStatus(tab.dataset.status));
});

pagePreviousButton.addEventListener("click", () => {
  navigateToPage(paginationByStatus[activeStatus].page - 1);
});

pageNextButton.addEventListener("click", () => {
  navigateToPage(paginationByStatus[activeStatus].page + 1);
});

pageNavigationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  navigateToPage(pageNumberInput.value);
});

function navigateToView(view) {
  const isFavoritesView = view === "favorites";
  if (isFavoritesView !== (window.location.hash === FAVORITES_HASH)) {
    history.pushState(
      null,
      "",
      isFavoritesView ? FAVORITES_HASH : window.location.pathname + window.location.search
    );
  }
  setActiveView(view);
}

navigationLinks.forEach((link) => {
  link.addEventListener("click", () => navigateToView(link.dataset.view));
});

document.querySelector(".brand").addEventListener("click", (event) => {
  event.preventDefault();
  navigateToView("home");
});

document.querySelector(".brand--footer").addEventListener("click", (event) => {
  event.preventDefault();
  navigateToView("home");
});

window.addEventListener("popstate", () => {
  if (window.location.hash === FAVORITES_HASH) {
    setActiveView("favorites");
  } else if (activeView === "favorites") {
    setActiveView("home");
  }
});

// 검색어는 입력할 때마다 요청하지 않고, 검색 버튼(Enter)을 누를 때 KOPIS에 요청한다.
searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  applyFilters();
});

searchInput.addEventListener("input", () => {
  clearSearchButton.hidden = searchInput.value.length === 0;
});

clearSearchButton.addEventListener("click", () => {
  searchInput.value = "";
  applyFilters();
  searchInput.focus();
});

[genreFilter, regionFilter, dateStartInput, dateEndInput].forEach((filter) => {
  filter.addEventListener("change", applyFilters);
});

// 기간 달력: 달력을 열 때마다 오늘 기준 범위(오늘~1년 뒤)로 다시 그린다.
const DATE_PICKER_PLACEHOLDER = "연도-월-일";
const DATE_PICKER_WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const datePickers = [];

function parseIsoDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return { year, month, day };
}

function renderDatePickerDisplay(picker) {
  picker.text.textContent = picker.input.value || DATE_PICKER_PLACEHOLDER;
  picker.display.classList.toggle("is-empty", !picker.input.value);
}

function createDatePickerSelect(options, selectedValue, part, label) {
  const select = document.createElement("select");
  select.dataset.datePart = part;
  select.setAttribute("aria-label", label);
  options.forEach(({ value, text }) => {
    const option = createElement("option", "", text);
    option.value = String(value);
    option.selected = value === selectedValue;
    select.append(option);
  });
  return select;
}

function createDatePickerButton(className, text, dataName, label) {
  const button = createElement("button", className, text);
  button.type = "button";
  button.dataset[dataName] = "";
  if (label) {
    button.setAttribute("aria-label", label);
  }
  return button;
}

function clampDatePickerView(picker, limits) {
  const min = parseIsoDate(limits.min);
  const max = parseIsoDate(limits.max);
  const viewKey = picker.viewYear * 12 + picker.viewMonth;
  if (viewKey < min.year * 12 + min.month) {
    picker.viewYear = min.year;
    picker.viewMonth = min.month;
  } else if (viewKey > max.year * 12 + max.month) {
    picker.viewYear = max.year;
    picker.viewMonth = max.month;
  }
}

function renderDatePickerPanel(picker) {
  const limits = getDateFilterLimits();
  clampDatePickerView(picker, limits);
  const min = parseIsoDate(limits.min);
  const max = parseIsoDate(limits.max);
  const { viewYear, viewMonth } = picker;

  const years = [];
  for (let year = min.year; year <= max.year; year += 1) {
    years.push({ value: year, text: `${year}년` });
  }
  const months = [];
  for (let month = 1; month <= 12; month += 1) {
    const isBeforeMin = viewYear === min.year && month < min.month;
    const isAfterMax = viewYear === max.year && month > max.month;
    if (!isBeforeMin && !isAfterMax) {
      months.push({ value: month, text: `${month}월` });
    }
  }

  const previousButton = createDatePickerButton("", "‹", "datePrev", "이전 달");
  previousButton.disabled = viewYear === min.year && viewMonth === min.month;
  const nextButton = createDatePickerButton("", "›", "dateNext", "다음 달");
  nextButton.disabled = viewYear === max.year && viewMonth === max.month;
  const navigation = createElement("div", "date-picker__nav");
  navigation.append(previousButton, nextButton);
  const head = createElement("div", "date-picker__head");
  head.append(
    createDatePickerSelect(years, viewYear, "year", "연도"),
    createDatePickerSelect(months, viewMonth, "month", "월"),
    navigation
  );

  const grid = createElement("div", "date-picker__grid");
  grid.append(...DATE_PICKER_WEEKDAYS.map((weekday) => createElement("span", "date-picker__dow", weekday)));
  const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay();
  for (let index = 0; index < firstWeekday; index += 1) {
    grid.append(document.createElement("span"));
  }
  const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
  for (let day = 1; day <= daysInMonth; day += 1) {
    const isoDate = toIsoDate(viewYear, viewMonth, day);
    const dayButton = createElement("button", "date-picker__day", String(day));
    dayButton.type = "button";
    dayButton.dataset.dateValue = isoDate;
    dayButton.disabled = isoDate < limits.min || isoDate > limits.max;
    dayButton.classList.toggle("is-today", isoDate === limits.min);
    dayButton.classList.toggle("is-selected", isoDate === picker.input.value);
    grid.append(dayButton);
  }

  const foot = createElement("div", "date-picker__foot");
  foot.append(
    createDatePickerButton("", "지우기", "dateClear"),
    createDatePickerButton("", "오늘", "dateToday")
  );
  picker.panel.replaceChildren(head, grid, foot);
}

function closeDatePickers() {
  datePickers.forEach((picker) => {
    picker.panel.hidden = true;
    picker.display.setAttribute("aria-expanded", "false");
  });
}

function openDatePicker(picker) {
  closeDatePickers();
  const { year, month } = parseIsoDate(picker.input.value || getDateFilterLimits().min);
  picker.viewYear = year;
  picker.viewMonth = month;
  renderDatePickerPanel(picker);
  picker.panel.hidden = false;
  picker.display.setAttribute("aria-expanded", "true");
}

function setDatePickerValue(picker, isoDate) {
  picker.input.value = isoDate;
  renderDatePickerDisplay(picker);
  closeDatePickers();
  picker.display.focus();
  picker.input.dispatchEvent(new Event("change"));
}

function handleDatePickerClick(picker, event) {
  const button = event.target.closest("button");
  if (!button || button.disabled) {
    return;
  }
  if (button.dataset.dateValue) {
    setDatePickerValue(picker, button.dataset.dateValue);
    return;
  }
  if ("dateClear" in button.dataset) {
    setDatePickerValue(picker, "");
    return;
  }
  if ("dateToday" in button.dataset) {
    setDatePickerValue(picker, getDateFilterLimits().min);
    return;
  }
  const monthStep = "datePrev" in button.dataset ? -1 : "dateNext" in button.dataset ? 1 : 0;
  if (monthStep) {
    const monthIndex = picker.viewYear * 12 + (picker.viewMonth - 1) + monthStep;
    picker.viewYear = Math.floor(monthIndex / 12);
    picker.viewMonth = (monthIndex % 12) + 1;
    renderDatePickerPanel(picker);
  }
}

function handleDatePickerChange(picker, event) {
  const part = event.target.dataset.datePart;
  if (part === "year") {
    picker.viewYear = Number(event.target.value);
  } else if (part === "month") {
    picker.viewMonth = Number(event.target.value);
  }
  renderDatePickerPanel(picker);
}

// [data-date-picker] 칸 하나를 달력으로 만든다. 상세 창의 알림 설정처럼 나중에 생기는 칸에도 쓴다.
function createDatePicker(field) {
  const picker = {
    field,
    input: field.querySelector('input[type="hidden"]'),
    display: field.querySelector(".date-picker__display"),
    text: field.querySelector(".date-picker__text"),
    panel: field.querySelector(".date-picker"),
    viewYear: 0,
    viewMonth: 0
  };
  picker.display.addEventListener("click", () => {
    if (picker.panel.hidden) {
      openDatePicker(picker);
    } else {
      closeDatePickers();
    }
  });
  picker.panel.addEventListener("click", (event) => handleDatePickerClick(picker, event));
  picker.panel.addEventListener("change", (event) => handleDatePickerChange(picker, event));
  renderDatePickerDisplay(picker);
  datePickers.push(picker);
  return picker;
}

function removeDatePicker(picker) {
  const index = datePickers.indexOf(picker);
  if (index >= 0) {
    datePickers.splice(index, 1);
  }
}

document.querySelectorAll("[data-date-picker]").forEach(createDatePicker);

document.addEventListener("click", (event) => {
  if (!event.target.closest("[data-date-picker]")) {
    closeDatePickers();
  }
});

document.addEventListener("keydown", (event) => {
  const openPicker = datePickers.find((picker) => !picker.panel.hidden);
  if (event.key === "Escape" && openPicker) {
    closeDatePickers();
    openPicker.display.focus();
  }
});

resetSearchButton.addEventListener("click", () => {
  searchInput.value = "";
  genreFilter.value = "전체";
  regionFilter.value = "전체";
  dateStartInput.value = "";
  dateEndInput.value = "";
  datePickers.forEach(renderDatePickerDisplay);
  applyFilters();
  searchInput.focus();
});

function getFavoritePerformances() {
  return Array.from(favorites.values()).reverse().map((favorite, index) => {
    const period = typeof favorite.period === "string" ? favorite.period : "";
    return {
      id: favorite.id,
      title: favorite.title,
      genre: typeof favorite.genre === "string" ? favorite.genre : null,
      venue: typeof favorite.venue === "string" ? favorite.venue : "",
      period,
      ...parsePerformancePeriod(period),
      poster: getSafeHttpUrl(favorite.poster),
      status: null,
      posterClass: POSTER_CLASSES[index % POSTER_CLASSES.length]
    };
  });
}

function applyFavorites(favoriteList) {
  if (!Array.isArray(favoriteList)) {
    throw new Error("관심 공연 응답 형식이 올바르지 않습니다.");
  }

  favorites.clear();
  favoriteList.forEach((favorite) => {
    // 사이드 패널에서 직접 추가한 공연은 KOPIS 상세정보가 없으므로 홈페이지에는 KOPIS 공연만 보여 준다.
    if (favorite && typeof favorite.id === "string" && /^PF\d+$/.test(favorite.id) && typeof favorite.title === "string") {
      favorites.set(favorite.id, favorite);
    }
  });
  favoriteLoadError = "";
  renderPerformances();
  renderDialogFavoriteButton();
}

function showFavoriteError(message) {
  [favoriteError, favoritesPageError].forEach((element) => {
    element.textContent = message;
    element.hidden = !message;
  });
}

async function loadFavorites() {
  try {
    const response = await requestExtension("FAVORITES_GET", {});
    applyFavorites(response.favorites);
  } catch (error) {
    favoriteLoadError = error.message || "관심 공연을 불러오지 못했습니다.";
    console.error("관심 공연을 불러오지 못했습니다.", error);
    renderPerformances();
  }
}

async function toggleFavorite(performanceId) {
  if (pendingFavoriteIds.has(performanceId)) {
    return;
  }

  const isFavorite = favorites.has(performanceId);
  pendingFavoriteIds.add(performanceId);
  showFavoriteError("");
  renderPerformances();
  renderDialogFavoriteButton();
  try {
    const response = await requestExtension(
      isFavorite ? "FAVORITES_REMOVE" : "FAVORITES_ADD",
      { performanceId }
    );
    applyFavorites(response.favorites);
  } catch (error) {
    showFavoriteError(`관심 공연을 ${isFavorite ? "해제" : "추가"}하지 못했습니다: ${error.message}`);
    console.error("관심 공연을 변경하지 못했습니다.", error);
  } finally {
    pendingFavoriteIds.delete(performanceId);
    renderPerformances();
    renderDialogFavoriteButton();
  }
}

function findPerformanceSummary(performanceId) {
  return performances.find((performance) => performance.id === performanceId)
    || getFavoritePerformances().find((performance) => performance.id === performanceId)
    || null;
}

function renderDialogPoster(title, posterUrl) {
  if (!posterUrl) {
    performanceDialogPoster.replaceChildren(
      createElement("span", "performance-dialog__no-poster", "포스터 없음")
    );
    return;
  }

  const image = document.createElement("img");
  image.src = posterUrl;
  image.alt = `${title} 포스터`;
  image.addEventListener("error", () => {
    performanceDialogPoster.replaceChildren(
      createElement("span", "performance-dialog__no-poster", "포스터를 불러올 수 없습니다.")
    );
  }, { once: true });
  performanceDialogPoster.replaceChildren(image);
}

function renderDialogDetails(detail) {
  const rows = DETAIL_FIELDS
    .filter(([field]) => typeof detail[field] === "string" && detail[field].trim())
    .flatMap(([field, label]) => [
      createElement("dt", "", label),
      createElement("dd", "", detail[field].trim())
    ]);
  performanceDialogDetails.replaceChildren(...rows);
}

function renderDialogBooking(bookingLinks) {
  if (!Array.isArray(bookingLinks) || bookingLinks.length === 0) {
    performanceDialogBooking.replaceChildren(
      createElement("p", "performance-dialog__empty", "KOPIS에 등록된 예매처 정보가 없습니다.")
    );
    return;
  }

  performanceDialogBooking.replaceChildren(
    ...bookingLinks
      .map((bookingLink) => ({ name: bookingLink.name, url: getSafeHttpUrl(bookingLink.url) }))
      .filter((bookingLink) => bookingLink.url)
      .map((bookingLink) => {
        const link = createElement("a", "booking-button", `${bookingLink.name}에서 예매하기 ↗`);
        link.href = bookingLink.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        return link;
      })
  );
}

function renderDialogFavoriteButton() {
  if (!dialogPerformanceId) {
    return;
  }
  const isFavorite = favorites.has(dialogPerformanceId);
  performanceDialogFavorite.textContent = isFavorite ? "♥ 관심 공연 해제" : "♡ 관심 공연 추가";
  performanceDialogFavorite.setAttribute("aria-pressed", String(isFavorite));
  performanceDialogFavorite.disabled = pendingFavoriteIds.has(dialogPerformanceId);
  performanceDialogFavorite.classList.toggle("is-favorite", isFavorite);
}

// options.openAlarm: 관심 공연 화면의 🔔 버튼처럼 상세 창을 열면서 알림 설정까지 펼칠 때.
async function openPerformanceDetail(performanceId, options = {}) {
  const requestId = ++dialogRequestId;
  const summary = findPerformanceSummary(performanceId);
  dialogPerformanceId = performanceId;
  performanceDialogGenre.textContent = summary ? getGenreLabel(summary) : "";
  performanceDialogTitle.textContent = summary?.title || "공연 상세정보";
  renderDialogPoster(summary?.title || "공연", summary?.poster || null);
  renderDialogDetails(summary || {});
  performanceDialogBooking.replaceChildren();
  performanceDialogStatus.textContent = "상세정보를 불러오는 중이에요.";
  performanceDialogStatus.hidden = false;
  renderDialogFavoriteButton();
  resetDialogAlarm();
  if (!performanceDialog.open) {
    performanceDialog.showModal();
  }

  try {
    const response = await requestExtension("KOPIS_DETAIL", { performanceId });
    if (requestId !== dialogRequestId) {
      return;
    }
    const detail = response.detail;
    if (!detail || detail.id !== performanceId || typeof detail.title !== "string") {
      throw new Error("공연 상세정보 응답 형식이 올바르지 않습니다.");
    }

    performanceDialogGenre.textContent = getGenreLabel(detail);
    performanceDialogTitle.textContent = detail.title;
    renderDialogPoster(detail.title, getSafeHttpUrl(detail.poster));
    renderDialogDetails(detail);
    renderDialogBooking(detail.bookingLinks);
    performanceDialogStatus.hidden = true;
    setDialogAlarmDetail(detail, options.openAlarm === true);
  } catch (error) {
    if (requestId !== dialogRequestId) {
      return;
    }
    performanceDialogStatus.textContent = `상세정보를 불러오지 못했어요. ${error.message}`;
    console.error("KOPIS 공연 상세정보를 불러오지 못했습니다.", error);
  }
}

function closePerformanceDetail() {
  dialogRequestId += 1;
  dialogPerformanceId = null;
  performanceDialog.close();
}

function handlePerformanceCardClick(event) {
  const favoriteButton = event.target.closest("[data-favorite-id]");
  if (favoriteButton) {
    void toggleFavorite(favoriteButton.dataset.favoriteId);
    return;
  }

  const detailTarget = event.target.closest("[data-detail-id]");
  if (detailTarget) {
    void openPerformanceDetail(detailTarget.dataset.detailId);
  }
}

performanceList.addEventListener("click", handlePerformanceCardClick);
favoritesPageList.addEventListener("click", handlePerformanceCardClick);

performanceDialogClose.addEventListener("click", closePerformanceDetail);

performanceDialog.addEventListener("click", (event) => {
  if (event.target === performanceDialog) {
    closePerformanceDetail();
  }
});

performanceDialog.addEventListener("close", () => {
  dialogRequestId += 1;
  dialogPerformanceId = null;
  resetDialogAlarm();
});

performanceDialogFavorite.addEventListener("click", () => {
  if (dialogPerformanceId) {
    void toggleFavorite(dialogPerformanceId);
  }
});

window.addEventListener("message", (event) => {
  const data = event.data;
  if (
    event.source === window
    && data?.channel === EXTENSION_CHANNEL
    && data.direction === "to-page"
    && data.event === "favorites-changed"
  ) {
    try {
      applyFavorites(data.favorites);
    } catch (error) {
      favoriteLoadError = error.message;
      console.error("동기화된 관심 공연 데이터가 올바르지 않습니다.", error);
      renderPerformances();
    }
  }
});

void loadFavorites();
void loadPerformances(activeStatus, paginationByStatus[activeStatus].page);
if (window.location.hash === FAVORITES_HASH) {
  setActiveView("favorites");
}
ensurePerformanceTotals("upcoming", paginationByStatus.upcoming.page);