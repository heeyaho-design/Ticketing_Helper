"use strict";

// 관심 공연 화면: 가장 가까운 예매 오픈 + 2열 티켓 목록.
// 예매 일정은 확장 프로그램에 등록된 알림(ALARM_LIST) 중 관심 공연에 해당하는 것만 보여 준다.
// script.js보다 먼저 로드되므로 최상위에서는 script.js의 상수를 쓰지 않는다.

const FAVORITE_ALARM_REFRESH_MS = 60 * 1000;
const FAVORITE_NEXT_LIMIT = 3;
const FAVORITE_PAGE_SIZE = 20;
const FAVORITE_SHOW_STATUS_LABELS = Object.freeze({
  live: "공연 중",
  upcoming: "공연 예정",
  ended: "공연 종료"
});
const favoriteKoreanDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});
const favoriteAlarmPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Seoul",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const favoriteWeekdayFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  weekday: "short"
});

const favoritesFilterButtons = Array.from(document.querySelectorAll("[data-favorite-filter]"));
const favoritesNext = document.querySelector("#favorites-next");
const favoritesAlarmError = document.querySelector("#favorites-alarm-error");
const favoritesPager = document.querySelector("#favorites-pager");
const favoritesPagerStatus = document.querySelector("#favorites-pager-status");

let favoriteAlarms = new Map();
let favoriteAlarmError = "";
let favoriteAlarmRequestId = 0;
let hasRequestedFavoriteAlarms = false;
let activeFavoriteFilter = "all";
// 분류(전체·공연 중·공연 예정·알림 설정됨)마다 보고 있던 페이지를 따로 기억한다.
const favoritePageByFilter = { all: 1, live: 1, upcoming: 1, alarm: 1 };

function getFavoriteDayNumber(unixMs) {
  const [year, month, day] = favoriteKoreanDayFormatter.format(new Date(unixMs)).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function getFavoriteTodayIso() {
  return favoriteKoreanDayFormatter.format(new Date());
}

function getFavoriteAlarmParts(unixMs) {
  const parts = Object.fromEntries(
    favoriteAlarmPartsFormatter.formatToParts(new Date(unixMs)).map((part) => [part.type, part.value])
  );
  return { month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute };
}

// 예: 12.17(목) 20:00
function formatFavoriteAlarmTime(ticketingAt) {
  const unixMs = Date.parse(ticketingAt);
  if (!Number.isFinite(unixMs)) {
    return "날짜 확인 필요";
  }
  const parts = getFavoriteAlarmParts(unixMs);
  const weekday = favoriteWeekdayFormatter.format(new Date(unixMs));
  return `${parts.month}.${parts.day}(${weekday}) ${parts.hour}:${parts.minute}`;
}

function formatFavoriteEndDate(endDate) {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(endDate || "");
  return match ? `${match[1]}.${match[2]}` : "";
}

function getFavoriteDdayLabel(ticketingAt) {
  const unixMs = Date.parse(ticketingAt);
  if (!Number.isFinite(unixMs)) {
    return "D-?";
  }
  const days = Math.round((getFavoriteDayNumber(unixMs) - getFavoriteDayNumber(Date.now())) / (24 * 60 * 60 * 1000));
  return days <= 0 ? "D-DAY" : `D-${days}`;
}

function isValidFavoriteAlarmSummary(alarm) {
  return Boolean(alarm)
    && typeof alarm.performanceId === "string"
    && Array.isArray(alarm.phases)
    && alarm.phases.every((phase) =>
      phase
      && typeof phase.label === "string"
      && typeof phase.ticketingAt === "string"
      && ["upcoming", "in-progress", "ended"].includes(phase.status));
}

async function loadFavoriteAlarms() {
  const requestId = ++favoriteAlarmRequestId;
  hasRequestedFavoriteAlarms = true;
  try {
    const response = await requestExtension("ALARM_LIST", {});
    if (requestId !== favoriteAlarmRequestId) {
      return;
    }
    if (!Array.isArray(response.alarms) || !response.alarms.every(isValidFavoriteAlarmSummary)) {
      throw new Error("알림 응답 형식이 올바르지 않습니다.");
    }
    favoriteAlarms = new Map(response.alarms.map((alarm) => [alarm.performanceId, alarm]));
    favoriteAlarmError = "";
  } catch (error) {
    if (requestId !== favoriteAlarmRequestId) {
      return;
    }
    favoriteAlarmError = error.message || "알림 정보를 불러오지 못했습니다.";
    console.error("관심 공연의 티켓팅 알림을 불러오지 못했습니다.", error);
  }
  renderFavoritesPage();
}

function getFavoriteShowStatus(performance) {
  const today = getFavoriteTodayIso();
  if (performance.startDate && today < performance.startDate) {
    return "upcoming";
  }
  if (performance.endDate && today > performance.endDate) {
    return "ended";
  }
  return performance.startDate ? "live" : null;
}

function getFavoritePhaseTimeMs(phase) {
  const unixMs = Date.parse(phase.ticketingAt);
  return Number.isFinite(unixMs) ? unixMs : Infinity;
}

// 진행 중인 회차를 먼저, 그다음 열릴 회차를 빠른 순으로.
function compareFavoritePhases(first, second) {
  const firstRank = first.status === "in-progress" ? 0 : 1;
  const secondRank = second.status === "in-progress" ? 0 : 1;
  return firstRank - secondRank || getFavoritePhaseTimeMs(first) - getFavoritePhaseTimeMs(second);
}

function getActiveFavoritePhases(performanceId) {
  const alarm = favoriteAlarms.get(performanceId);
  if (!alarm) {
    return [];
  }
  return alarm.phases
    .filter((phase) => phase.status === "in-progress" || phase.status === "upcoming")
    .sort(compareFavoritePhases);
}

function getFavoriteEntries() {
  return getFavoritePerformances().map((performance, index) => {
    const alarm = favoriteAlarms.get(performance.id);
    return {
      performance,
      order: index,
      showStatus: getFavoriteShowStatus(performance),
      hasAlarm: Boolean(alarm && alarm.phases.length > 0),
      activePhases: getActiveFavoritePhases(performance.id)
    };
  });
}

// 공연 기간이 끝난 공연은 맨 뒤로 보낸다. 그 외에는 예매가 다가오는 공연을 먼저 보여 주고,
// 나머지는 최근에 담은 순서를 유지한다.
function sortFavoriteEntries(entries) {
  return entries.slice().sort((first, second) => {
    const firstEnded = first.showStatus === "ended";
    const secondEnded = second.showStatus === "ended";
    if (firstEnded !== secondEnded) {
      return firstEnded ? 1 : -1;
    }
    const firstPhase = first.activePhases[0];
    const secondPhase = second.activePhases[0];
    if (firstPhase && secondPhase) {
      return compareFavoritePhases(firstPhase, secondPhase);
    }
    if (firstPhase || secondPhase) {
      return firstPhase ? -1 : 1;
    }
    return first.order - second.order;
  });
}

function matchesFavoriteFilter(entry) {
  switch (activeFavoriteFilter) {
    case "live":
      return entry.showStatus === "live";
    case "upcoming":
      return entry.showStatus === "upcoming";
    case "alarm":
      return entry.hasAlarm;
    default:
      return true;
  }
}

function createFavoritePoster(performance, className) {
  const poster = createElement("button", `${className} ${performance.posterClass}`);
  poster.type = "button";
  poster.dataset.detailId = performance.id;
  poster.setAttribute("aria-haspopup", "dialog");
  poster.setAttribute("aria-label", `${performance.title} 상세 보기`);
  if (performance.poster) {
    const image = createElement("img");
    image.src = performance.poster;
    image.alt = "";
    image.loading = "lazy";
    image.addEventListener("error", () => image.remove(), { once: true });
    poster.append(image);
  }
  return poster;
}

function getPhaseWhenText(phase) {
  if (phase.status === "in-progress") {
    const endDate = formatFavoriteEndDate(phase.ticketingEndDate);
    return endDate ? `진행 중 · ~${endDate}` : "진행 중";
  }
  return `${getFavoriteDdayLabel(phase.ticketingAt)} · ${formatFavoriteAlarmTime(phase.ticketingAt)}`;
}

function createFavoriteNextHero(entry) {
  const { performance } = entry;
  const phase = entry.phase;
  const isNow = phase.status === "in-progress";
  const hero = createElement("div", "fav-next__hero");
  const body = createElement("div", "fav-next__body");
  const endDate = formatFavoriteEndDate(phase.ticketingEndDate);
  const title = createElement("button", "fav-next__title", performance.title);
  title.type = "button";
  title.dataset.detailId = performance.id;
  title.setAttribute("aria-haspopup", "dialog");
  body.append(
    createElement("small", "fav-next__eyebrow", isNow ? "🔥 지금 예매 중" : "⏰ 가장 가까운 예매 오픈"),
    createElement("strong", `fav-next__big${isNow ? " is-now" : ""}`, isNow ? "NOW" : getFavoriteDdayLabel(phase.ticketingAt)),
    title,
    createElement(
      "small",
      "fav-next__meta",
      isNow
        ? `${phase.label} · ${endDate ? `${endDate}까지` : "진행 중"}`
        : `${phase.label} · ${formatFavoriteAlarmTime(phase.ticketingAt)}`
    )
  );
  hero.append(createFavoritePoster(performance, "fav-next__poster"), body);
  return hero;
}

function createFavoriteNextMini(entry) {
  const mini = createElement("button", "fav-next__mini");
  mini.type = "button";
  mini.dataset.detailId = entry.performance.id;
  mini.setAttribute("aria-haspopup", "dialog");
  mini.append(
    createElement("span", "fav-next__when", getPhaseWhenText(entry.phase)),
    createElement("span", "fav-next__mini-title", entry.performance.title),
    createElement("span", "fav-next__phase", entry.phase.label)
  );
  return mini;
}

function renderFavoritesNext(entries) {
  const upcoming = entries
    .flatMap((entry) => entry.activePhases.map((phase) => ({ performance: entry.performance, phase })))
    .sort((first, second) => compareFavoritePhases(first.phase, second.phase))
    .slice(0, FAVORITE_NEXT_LIMIT);
  favoritesNext.hidden = upcoming.length === 0;
  if (upcoming.length === 0) {
    favoritesNext.replaceChildren();
    return;
  }
  favoritesNext.replaceChildren(
    createFavoriteNextHero(upcoming[0]),
    ...upcoming.slice(1).map(createFavoriteNextMini)
  );
}

function createFavoriteStub(entry) {
  const stub = createElement("div", "fav-ticket__stub");
  const phase = entry.activePhases[0];
  if (phase) {
    const isNow = phase.status === "in-progress";
    const endDate = formatFavoriteEndDate(phase.ticketingEndDate);
    const parts = getFavoriteAlarmParts(Date.parse(phase.ticketingAt));
    stub.append(
      createElement("b", isNow ? "is-now" : "", isNow ? "NOW" : getFavoriteDdayLabel(phase.ticketingAt)),
      createElement("span", "", phase.label),
      createElement("span", "", isNow ? (endDate ? `~${endDate}` : "예매 중") : `${parts.month}.${parts.day} ${parts.hour}:${parts.minute}`)
    );
  } else if (entry.hasAlarm) {
    stub.append(createElement("span", "fav-ticket__stub-icon", "✓"), createElement("span", "", "예매 종료"));
  } else {
    stub.append(createElement("span", "fav-ticket__stub-icon", "🔕"), createElement("span", "", "알림 없음"));
  }
  return stub;
}

function createFavoriteTicket(entry) {
  const { performance } = entry;
  const ticket = createElement("article", `fav-ticket${entry.showStatus === "ended" ? " is-ended" : ""}`);
  const info = createElement("div", "fav-ticket__info");

  const badges = createElement("div", "fav-ticket__badges");
  if (entry.showStatus) {
    badges.append(createElement(
      "span",
      `performance-status-badge performance-status-badge--${entry.showStatus}`,
      FAVORITE_SHOW_STATUS_LABELS[entry.showStatus]
    ));
  }
  badges.append(createElement("span", "fav-ticket__genre", getGenreLabel(performance)));

  const title = createElement("h3", "fav-ticket__title");
  const titleButton = createElement("button", "", performance.title);
  titleButton.type = "button";
  titleButton.dataset.detailId = performance.id;
  titleButton.setAttribute("aria-haspopup", "dialog");
  title.append(titleButton);

  const actions = createElement("div", "fav-ticket__actions");
  const detailButton = createElement("button", "fav-ticket__detail", "상세 · 예매처");
  detailButton.type = "button";
  detailButton.dataset.detailId = performance.id;
  detailButton.setAttribute("aria-haspopup", "dialog");
  const alarmButton = createElement("button", "fav-ticket__icon-button", "🔔");
  alarmButton.type = "button";
  alarmButton.dataset.alarmId = performance.id;
  alarmButton.title = entry.hasAlarm ? "알림 추가·확인" : "알림 설정";
  alarmButton.setAttribute("aria-label", `${performance.title} ${alarmButton.title}`);
  const favoriteButton = createElement("button", "fav-ticket__icon-button is-favorite");
  favoriteButton.type = "button";
  favoriteButton.dataset.favoriteId = performance.id;
  favoriteButton.disabled = pendingFavoriteIds.has(performance.id);
  favoriteButton.title = "관심 공연 해제";
  favoriteButton.setAttribute("aria-label", `${performance.title} 관심 공연 해제`);
  favoriteButton.append(createHeartIcon());
  actions.append(detailButton, alarmButton, favoriteButton);

  info.append(
    badges,
    title,
    createElement("p", "", performance.venue || "공연장 정보 없음"),
    createElement("p", "", performance.period || "기간 정보 없음"),
    actions
  );
  ticket.append(createFavoritePoster(performance, "fav-ticket__poster"), info, createFavoriteStub(entry));
  return ticket;
}

function renderFavoriteFilters(entries) {
  const counts = {
    all: entries.length,
    live: entries.filter((entry) => entry.showStatus === "live").length,
    upcoming: entries.filter((entry) => entry.showStatus === "upcoming").length,
    alarm: entries.filter((entry) => entry.hasAlarm).length
  };
  favoritesFilterButtons.forEach((button) => {
    const filter = button.dataset.favoriteFilter;
    const isActive = filter === activeFavoriteFilter;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
    button.querySelector("b").textContent = String(counts[filter] ?? 0);
  });
  return counts;
}

// 항목이 줄어 페이지가 사라지면 마지막 페이지로 맞춘다.
function getFavoritePageEntries(entries) {
  const totalPages = Math.max(1, Math.ceil(entries.length / FAVORITE_PAGE_SIZE));
  const page = Math.min(Math.max(1, favoritePageByFilter[activeFavoriteFilter]), totalPages);
  favoritePageByFilter[activeFavoriteFilter] = page;
  favoritesPager.hidden = totalPages <= 1;
  favoritesPagerStatus.textContent = `${page} / ${totalPages} 페이지`;
  favoritesPager.querySelector('[data-favorite-page-step="-1"]').disabled = page <= 1;
  favoritesPager.querySelector('[data-favorite-page-step="1"]').disabled = page >= totalPages;
  const start = (page - 1) * FAVORITE_PAGE_SIZE;
  return entries.slice(start, start + FAVORITE_PAGE_SIZE);
}

// script.js의 renderPerformances에서 호출된다.
function renderFavoritesPage() {
  if (!hasRequestedFavoriteAlarms) {
    void loadFavoriteAlarms();
  }
  favoritesAlarmError.hidden = !favoriteAlarmError;
  favoritesAlarmError.textContent = favoriteAlarmError
    ? `예매 알림 정보를 불러오지 못했어요. ${favoriteAlarmError}`
    : "";

  favoritesPager.hidden = true;
  if (favoriteLoadError) {
    favoritesPageCount.textContent = "";
    favoritesNext.hidden = true;
    favoritesPageList.replaceChildren(
      createEmptyState("관심 공연을 불러오지 못했어요", favoriteLoadError)
    );
    return;
  }

  const entries = getFavoriteEntries();
  const counts = renderFavoriteFilters(entries);
  favoritesPageCount.textContent = `담아둔 공연 ${counts.all}개 · 알림 설정 ${counts.alarm}개`;
  renderFavoritesNext(entries);

  if (entries.length === 0) {
    favoritesPageList.replaceChildren(
      createEmptyState("아직 담아둔 공연이 없어요", "공연 둘러보기에서 마음에 드는 공연의 하트를 눌러 추가해 보세요.")
    );
    return;
  }
  const visibleEntries = sortFavoriteEntries(entries.filter(matchesFavoriteFilter));
  if (visibleEntries.length === 0) {
    favoritesPageList.replaceChildren(
      createEmptyState("조건에 맞는 관심 공연이 없어요", "다른 분류를 선택해 보세요.")
    );
    return;
  }
  favoritesPageList.replaceChildren(...getFavoritePageEntries(visibleEntries).map(createFavoriteTicket));
}

function isFavoritesViewVisible() {
  return !favoritesPage.hidden && document.visibilityState === "visible";
}

favoritesFilterButtons.forEach((button) => {
  button.addEventListener("click", () => {
    activeFavoriteFilter = button.dataset.favoriteFilter;
    renderFavoritesPage();
  });
});

favoritesPager.addEventListener("click", (event) => {
  const button = event.target.closest("[data-favorite-page-step]");
  if (!button || button.disabled) {
    return;
  }
  favoritePageByFilter[activeFavoriteFilter] += Number(button.dataset.favoritePageStep);
  renderFavoritesPage();
  favoritesPage.scrollIntoView({ block: "start", behavior: "smooth" });
});

favoritesNext.addEventListener("click", (event) => {
  const detailTarget = event.target.closest("[data-detail-id]");
  if (detailTarget) {
    void openPerformanceDetail(detailTarget.dataset.detailId);
  }
});

document.querySelector("#favorites-page-list").addEventListener("click", (event) => {
  const alarmButton = event.target.closest("[data-alarm-id]");
  if (alarmButton) {
    void openPerformanceDetail(alarmButton.dataset.alarmId, { openAlarm: true });
  }
});

// 확장 프로그램에서 일정이 바뀌면(사이드 패널 수정·삭제, 홈페이지 등록) 바로 다시 읽는다.
window.addEventListener("message", (event) => {
  const data = event.data;
  if (
    event.source === window
    && data?.channel === "ticketing-helper"
    && data.direction === "to-page"
    && data.event === "schedules-changed"
  ) {
    void loadFavoriteAlarms();
  }
});

// D-day와 예매 진행 상태가 시간에 따라 바뀌므로 화면을 보고 있을 때 1분마다 다시 읽는다.
window.setInterval(() => {
  if (isFavoritesViewVisible()) {
    void loadFavoriteAlarms();
  }
}, FAVORITE_ALARM_REFRESH_MS);

document.addEventListener("visibilitychange", () => {
  if (isFavoritesViewVisible()) {
    void loadFavoriteAlarms();
  }
});
