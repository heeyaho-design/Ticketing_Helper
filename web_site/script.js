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

const PUBLICAI_API_URL =
  "https://script.google.com/macros/s/AKfycbwwEbhY8ECnL4GaVa4CALNMROGvPEmCwHey1qNzQoXa2bE3EI0pXVxacp-eyGnD6CZeQA/exec";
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
const POSTER_ARTWORK = ["✳", "☾", "♪", "❋", "✦", "♫"];

const performanceList = document.querySelector("#performance-list");
const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#performance-search");
const clearSearchButton = document.querySelector("#clear-search");
const genreFilter = document.querySelector("#genre-filter");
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
const paginationControls = document.querySelector(".pagination-controls");
const favoriteSyncStatus = document.querySelector("#favorite-sync-status");
const favoriteStore = window.TicketPickFavorites;
const statusTabs = Array.from(document.querySelectorAll(".tab-button"));
const navigationLinks = Array.from(document.querySelectorAll(".nav-link"));

let performances = [];
let activeStatus = "live";
let activeView = "home";
let searchQuery = "";
let loadedPerformanceStatus = null;
let loadedPerformancePage = null;
let performanceRequestId = 0;
let performanceAbortController = null;
let isLoadingPerformances = false;
let performanceLoadError = "";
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
        || (performance.detailUrl != null && typeof performance.detailUrl !== "string")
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
        detailUrl: getSafeHttpUrl(performance.detailUrl),
        status,
        posterClass: POSTER_CLASSES[index % POSTER_CLASSES.length],
        artwork: POSTER_ARTWORK[index % POSTER_ARTWORK.length]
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

async function requestPerformancePage(status, page, signal) {
  const apiState = API_STATE_BY_STATUS[status];
  if (!apiState) {
    throw new Error("지원하지 않는 공연 상태입니다.");
  }

  const url = new URL(PUBLICAI_API_URL);
  url.searchParams.set("action", "list");
  url.searchParams.set("state", apiState);
  url.searchParams.set("page", String(page));

  const options = {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" }
  };
  if (signal) {
    options.signal = signal;
  }

  const response = await fetch(url.href, options);
  if (
    response.redirected
    && new URL(response.url).hostname === "accounts.google.com"
  ) {
    throw new Error("공연 목록 API에 접근할 수 없습니다. 배포 접근 권한을 확인해 주세요.");
  }
  if (!response.ok) {
    throw new Error(`공연 목록 요청에 실패했습니다. (HTTP ${response.status})`);
  }

  try {
    return await response.json();
  } catch {
    throw new Error("공연 목록 응답을 JSON으로 읽을 수 없습니다.");
  }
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

  const countPromise = findPerformanceTotals(status, page, knownResponse)
    .then((totals) => {
      totalPerformanceCounts[status] = totals.totalCount;
      paginationByStatus[status].totalPages = totals.totalPages;
    })
    .catch((error) => {
      performanceCountErrors[status] = true;
      console.error("PUBLICAi 전체 공연 수를 확인하지 못했습니다.", error);
    })
    .finally(() => {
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

function createPerformanceCard(performance) {
  const article = createElement("article", "performance-card");
  const poster = createElement("div", `poster ${performance.posterClass}`);
  poster.setAttribute("aria-label", `${performance.title} 포스터, 장르 ${getGenreLabel(performance)}`);
  poster.setAttribute("role", "img");

  const posterTopline = createElement("div", "poster-topline");
  posterTopline.append(
    createElement("span", "", "TICKET PICK"),
    createElement("span", "", "2026—27")
  );

  const posterArtwork = createElement("span", "poster-art", performance.artwork);
  posterArtwork.setAttribute("aria-hidden", "true");

  const posterTitle = createElement("p", "poster-title", performance.title);
  const posterBottomline = createElement("div", "poster-bottomline");
  posterBottomline.append(
    createElement("span", "", getGenreLabel(performance)),
    createElement("span", "", "SEOUL")
  );
  poster.append(posterTopline, posterArtwork, posterTitle, posterBottomline);
  if (performance.poster) {
    const posterImage = document.createElement("img");
    posterImage.src = performance.poster;
    posterImage.alt = `${performance.title} 포스터`;
    posterImage.loading = "lazy";
    posterImage.style.position = "absolute";
    posterImage.style.inset = "0";
    posterImage.style.zIndex = "-1";
    posterImage.style.width = "100%";
    posterImage.style.height = "100%";
    posterImage.style.objectFit = "cover";
    posterImage.addEventListener("error", () => {
      posterImage.remove();
      poster.style.removeProperty("background-image");
      poster.textContent = "포스터를 불러올 수 없습니다.";
    }, { once: true });
    poster.style.backgroundImage = "none";
    poster.replaceChildren(posterImage);
  }

  const info = createElement("div", "card-info");
  const text = createElement("div", "card-text");
  const title = createElement("h3", "card-title", performance.title);
  if (performance.detailUrl) {
    const titleLink = createElement("a", "", performance.title);
    titleLink.href = performance.detailUrl;
    titleLink.target = "_blank";
    titleLink.rel = "noopener noreferrer";
    title.replaceChildren(titleLink);
  }
  const metadata = createElement("div", "card-meta");
  metadata.append(
    createElement("span", "", performance.period),
    createElement("span", "", performance.venue)
  );
  if (activeStatus === "all" && (performance.status === "live" || performance.status === "upcoming")) {
    const statusLabel = performance.status === "live" ? "공연 중" : "공연 예정";
    const statusBadge = createElement(
      "span",
      `performance-status-badge performance-status-badge--${performance.status}`,
      statusLabel
    );
    text.append(title, statusBadge, metadata);
  } else {
    text.append(title, metadata);
  }

  const isFavorite = favoriteStore.has(performance.id);
  const favoriteButton = createElement("button", `favorite-button${isFavorite ? " is-favorite" : ""}`, isFavorite ? "♥" : "♡");
  favoriteButton.type = "button";
  favoriteButton.dataset.favoriteId = performance.id;
  favoriteButton.setAttribute("aria-pressed", String(isFavorite));
  favoriteButton.setAttribute("aria-label", `${performance.title} 관심 공연 ${isFavorite ? "해제" : "추가"}`);
  info.append(text, favoriteButton);

  article.append(poster, info);
  return article;
}

function createEmptyState(title, message) {
  const emptyState = createElement("div", "empty-state");
  const mark = createElement("span", "empty-state-mark", "✳");
  mark.setAttribute("aria-hidden", "true");
  emptyState.append(mark, createElement("h3", "", title), createElement("p", "", message));
  return emptyState;
}

function getFavoritePerformances() {
  return favoriteStore.getItems().map((favorite, index) => ({
    ...favorite,
    ...parsePerformancePeriod(favorite.period),
    status: null,
    posterClass: POSTER_CLASSES[index % POSTER_CLASSES.length],
    artwork: POSTER_ARTWORK[index % POSTER_ARTWORK.length]
  }));
}

function getVisiblePerformances() {
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase("ko");
  const selectedGenre = genreFilter.value;
  const selectedStartDate = dateStartInput.value;
  const selectedEndDate = dateEndInput.value;
  const isFavoritesView = activeView === "favorites";
  const sourcePerformances = isFavoritesView ? getFavoritePerformances() : performances;

  return sourcePerformances.filter((performance) => {
    // 관심 공연은 저장 시점의 공연 상태를 알 수 없으므로 상태 탭과 관계없이 모두 보여준다.
    const matchesStatus = isFavoritesView || activeStatus === "all" || performance.status === activeStatus;
    const searchableText = `${performance.title} ${performance.venue}`.toLocaleLowerCase("ko");
    const matchesQuery = !normalizedQuery || searchableText.includes(normalizedQuery);
    const matchesGenre = selectedGenre === "전체" || performance.genre === selectedGenre;
    const hasDateFilter = Boolean(selectedStartDate || selectedEndDate);
    const hasPeriodDates = Boolean(performance.startDate && performance.endDate);
    const overlapsStartDate = !selectedStartDate || performance.endDate >= selectedStartDate;
    const overlapsEndDate = !selectedEndDate || performance.startDate <= selectedEndDate;
    const matchesDate = !hasDateFilter || (
      hasPeriodDates && overlapsStartDate && overlapsEndDate
    );
    return matchesStatus && matchesQuery && matchesGenre && matchesDate;
  });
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

function renderFavoriteSyncStatus() {
  const status = favoriteStore.getStatus();
  favoriteSyncStatus.textContent = status.message;
  favoriteSyncStatus.dataset.state = status.connection;
  favoriteSyncStatus.hidden = !status.message;
}

function renderPerformances() {
  const isFavoritesView = activeView === "favorites";
  const favoriteTotal = favoriteStore.getCount();
  renderPagination();
  paginationControls.hidden = isFavoritesView;
  allCount.textContent = getPerformanceCountLabel("all");
  liveCount.textContent = getPerformanceCountLabel("live");
  upcomingCount.textContent = getPerformanceCountLabel("upcoming");
  favoriteCount.textContent = String(favoriteTotal);
  favoriteCount.setAttribute("aria-label", `관심 공연 ${favoriteTotal}개`);
  clearSearchButton.hidden = searchInput.value.length === 0;
  renderFavoriteSyncStatus();

  if (!isFavoritesView && isLoadingPerformances) {
    performanceList.replaceChildren(
      createEmptyState("공연을 불러오는 중이에요", "잠시만 기다려 주세요.")
    );
    resultCount.textContent = "불러오는 중";
    return;
  }

  if (!isFavoritesView && performanceLoadError) {
    performanceList.replaceChildren(
      createEmptyState("공연을 불러오지 못했어요", performanceLoadError)
    );
    resultCount.textContent = "0개의 공연";
    return;
  }

  const hasInvalidDateRange = dateStartInput.value && dateEndInput.value && dateStartInput.value > dateEndInput.value;
  dateError.hidden = !hasInvalidDateRange;
  dateError.textContent = hasInvalidDateRange ? "시작일은 종료일보다 늦을 수 없습니다." : "";
  const visiblePerformances = hasInvalidDateRange ? [] : getVisiblePerformances();
  performanceList.replaceChildren();

  if (visiblePerformances.length === 0) {
    if (isFavoritesView && favoriteTotal === 0) {
      performanceList.append(
        createEmptyState("아직 담아둔 공연이 없어요", "마음에 드는 공연의 하트를 눌러 관심 공연에 추가해 보세요.")
      );
    } else if (searchQuery.trim()) {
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

  resultCount.textContent = `${visiblePerformances.length}개의 공연`;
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

    if (Array.isArray(responseData?.performances)) {
      console.log(
        "PUBLICAi 공연 데이터 (id, title, genre):",
        responseData.performances.map((performance) => ({
          id: performance?.id,
          title: performance?.title,
          genre: performance?.genre
        }))
      );
    }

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
    performanceLoadError = error instanceof TypeError
      ? "공연 목록 API에 연결할 수 없습니다. 네트워크와 배포 설정을 확인해 주세요."
      : error.message || "공연 목록을 불러오지 못했습니다.";
    console.error("PUBLICAi 공연 목록을 불러오지 못했습니다.", error);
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
    const isActive = link.dataset.view === view;
    link.classList.toggle("is-active", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  if (view === "home") {
    searchInput.value = "";
    searchQuery = "";
    setActiveStatus("live");
    document.querySelector("#home").scrollIntoView({ behavior: "smooth" });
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

navigationLinks.forEach((link) => {
  link.addEventListener("click", () => setActiveView(link.dataset.view));
});

document.querySelector(".brand").addEventListener("click", (event) => {
  event.preventDefault();
  setActiveView("home");
});

document.querySelector(".brand--footer").addEventListener("click", (event) => {
  event.preventDefault();
  setActiveView("home");
});

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  searchQuery = searchInput.value;
  renderPerformances();
});

searchInput.addEventListener("input", () => {
  searchQuery = searchInput.value;
  renderPerformances();
});

clearSearchButton.addEventListener("click", () => {
  searchInput.value = "";
  searchQuery = "";
  renderPerformances();
  searchInput.focus();
});

[genreFilter, dateStartInput, dateEndInput].forEach((filter) => {
  filter.addEventListener("input", renderPerformances);
  filter.addEventListener("change", renderPerformances);
});

resetSearchButton.addEventListener("click", () => {
  searchInput.value = "";
  searchQuery = "";
  genreFilter.value = "전체";
  dateStartInput.value = "";
  dateEndInput.value = "";
  renderPerformances();
  searchInput.focus();
});

performanceList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-favorite-id]");
  if (!button) {
    return;
  }

  const performanceId = button.dataset.favoriteId;
  const sourcePerformances = activeView === "favorites" ? favoriteStore.getItems() : performances;
  const performance = sourcePerformances.find((item) => item.id === performanceId);
  if (!performance) {
    console.error("관심 공연으로 변경할 공연 정보를 찾지 못했습니다.", performanceId);
    return;
  }

  // 저장소가 변경 후 renderPerformances를 호출한다.
  favoriteStore.toggle(performance);
});

// 버튼을 누르는 동안 목록을 다시 그리면 눌렀던 버튼이 교체되어 클릭이 사라진다.
// 그동안 도착한 관심 공연 변경은 클릭이 끝난 뒤에 반영한다.
const FAVORITE_RENDER_DEFER_LIMIT_MS = 1000;
let isPointerDownInPerformanceList = false;
let deferredFavoriteRenderTimerId = null;

function flushDeferredFavoriteRender() {
  isPointerDownInPerformanceList = false;
  if (deferredFavoriteRenderTimerId === null) {
    return;
  }
  window.clearTimeout(deferredFavoriteRenderTimerId);
  // pointerup 다음에 오는 click이 먼저 처리되도록 다음 작업으로 미룬다.
  deferredFavoriteRenderTimerId = window.setTimeout(() => {
    deferredFavoriteRenderTimerId = null;
    renderPerformances();
  }, 0);
}

function handleFavoriteStoreChange() {
  if (!isPointerDownInPerformanceList) {
    renderPerformances();
    return;
  }
  if (deferredFavoriteRenderTimerId === null) {
    // pointerup을 받지 못하는 경우에도 화면이 멈춰 있지 않도록 최대 대기 시간을 둔다.
    deferredFavoriteRenderTimerId = window.setTimeout(flushDeferredFavoriteRender, FAVORITE_RENDER_DEFER_LIMIT_MS);
  }
}

performanceList.addEventListener("pointerdown", () => {
  isPointerDownInPerformanceList = true;
});
window.addEventListener("pointerup", flushDeferredFavoriteRender);
window.addEventListener("pointercancel", flushDeferredFavoriteRender);
window.addEventListener("blur", flushDeferredFavoriteRender);

void favoriteStore.init({ onChange: handleFavoriteStoreChange });
void loadPerformances(activeStatus, paginationByStatus[activeStatus].page);
ensurePerformanceTotals("upcoming", paginationByStatus.upcoming.page);