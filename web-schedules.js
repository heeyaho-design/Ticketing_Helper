// TICKET MATE 홈페이지에서 보낸 티켓팅 알림 등록 요청을 처리한다.
// 홈페이지의 다른 스크립트도 같은 요청을 보낼 수 있으므로 일정 추가만 허용하고,
// 공연 정보는 요청 값 대신 KOPIS 상세정보로 채운다. 수정·삭제는 사이드 패널에서만 한다.
import { TICKETING_SITES, getSiteForUrl } from "./server-time.js";
import {
  EXTRA_PHASE_ID_PREFIX,
  getScheduleOverview,
  isValidScheduleDate
} from "./schedule-phases.js";

const SCHEDULES_STORAGE_KEY = "schedules";
const WEB_SCHEDULE_SOURCE = "ticketpick";
const OTHER_SITE_ID = "other";
const PERFORMANCE_ID_PATTERN = /^PF\d+$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_EXTRA_SALES = 10;
const MAX_EXTRA_NAME_LENGTH = 30;
const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  dayBefore: true,
  sameDay9am: true,
  minutes10: true,
  minutes5: true,
  minutes3: true,
  minute1: true
});

let pendingWrite = Promise.resolve();

class WebScheduleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WebScheduleError";
    this.code = code;
  }
}

function isStoredPhase(value) {
  return Boolean(value) && typeof value === "object" && typeof value.ticketingAt === "string";
}

function validatePerformanceId(performanceId) {
  if (typeof performanceId !== "string" || !PERFORMANCE_ID_PATTERN.test(performanceId)) {
    throw new WebScheduleError("invalid-request", "공연 ID가 올바르지 않습니다.");
  }
}

async function readSchedules() {
  const stored = await chrome.storage.local.get(SCHEDULES_STORAGE_KEY);
  const schedules = stored[SCHEDULES_STORAGE_KEY];
  if (schedules === undefined) {
    return [];
  }
  if (!Array.isArray(schedules)) {
    throw new Error("저장된 일정 데이터 형식이 올바르지 않습니다.");
  }
  return schedules;
}

function findScheduleIndex(schedules, performanceId) {
  return schedules.findIndex((schedule) => schedule?.kopisId === performanceId);
}

function summarizeSchedule(schedule, nowMs) {
  if (!schedule) {
    return null;
  }
  const overview = getScheduleOverview(schedule, nowMs);
  return {
    status: overview.status,
    phases: overview.phases.map((phase) => ({
      kind: phase.kind,
      label: phase.label,
      ticketingAt: phase.ticketingAt,
      ticketingEndDate: phase.ticketingEndDate,
      status: phase.status
    }))
  };
}

function parsePhaseInput(input, label) {
  if (!input || typeof input !== "object") {
    throw new WebScheduleError("invalid-request", `${label} 정보가 올바르지 않습니다.`);
  }
  const { date, time } = input;
  const endDate = input.endDate ?? "";
  if (!isValidScheduleDate(date) || typeof time !== "string" || !TIME_PATTERN.test(time)) {
    throw new WebScheduleError("invalid-request", `${label}의 날짜와 시간을 확인해 주세요.`);
  }
  if (endDate !== "" && (typeof endDate !== "string" || !isValidScheduleDate(endDate) || endDate < date)) {
    throw new WebScheduleError(
      "invalid-request",
      `${label}의 예매 종료일은 예매 시작일과 같거나 이후여야 합니다.`
    );
  }
  return {
    ticketingAt: `${date}T${time}:00+09:00`,
    ticketingEndDate: endDate,
    notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS }
  };
}

function parseRequest(request) {
  if (!request || typeof request !== "object") {
    throw new WebScheduleError("invalid-request", "알림 등록 요청이 올바르지 않습니다.");
  }
  validatePerformanceId(request.performanceId);

  const extraInputs = request.extraSales ?? [];
  if (!Array.isArray(extraInputs) || extraInputs.length > MAX_EXTRA_SALES) {
    throw new WebScheduleError("invalid-request", `추가예매는 최대 ${MAX_EXTRA_SALES}개까지 등록할 수 있습니다.`);
  }
  const extraSales = extraInputs.map((input) => {
    const name = typeof input?.name === "string" ? input.name.trim() : "";
    if (!name || name.length > MAX_EXTRA_NAME_LENGTH) {
      throw new WebScheduleError(
        "invalid-request",
        `추가예매 명칭을 ${MAX_EXTRA_NAME_LENGTH}자 이내로 입력해 주세요.`
      );
    }
    return { name, ...parsePhaseInput(input, `추가예매 '${name}'`) };
  });

  return {
    performanceId: request.performanceId,
    bookingUrl: typeof request.bookingUrl === "string" ? request.bookingUrl : "",
    general: request.general ? parsePhaseInput(request.general, "일반예매") : null,
    presale: request.presale ? parsePhaseInput(request.presale, "선예매") : null,
    extraSales
  };
}

// KOPIS에 등록된 예매처 주소만 받고, 확장 프로그램이 아는 예매처면 해당 사이트로 연결한다.
function resolveBookingSite(detail, bookingUrl) {
  if (!bookingUrl) {
    return { site: OTHER_SITE_ID, siteUrl: "" };
  }
  const isKopisLink = detail.bookingLinks.some((link) => link.url === bookingUrl);
  if (!isKopisLink) {
    throw new WebScheduleError("invalid-request", "선택한 예매처가 공연 정보에 없습니다.");
  }
  const site = getSiteForUrl(bookingUrl);
  const isKnownSite = TICKETING_SITES.some((ticketingSite) => ticketingSite.id === site?.id);
  return isKnownSite
    ? { site: site.id, siteUrl: "" }
    : { site: OTHER_SITE_ID, siteUrl: bookingUrl };
}

function createScheduleFromDetail(detail, request) {
  return {
    id: crypto.randomUUID(),
    title: detail.title || "공연명 미입력",
    ticketingAt: request.general.ticketingAt,
    ticketingEndDate: request.general.ticketingEndDate,
    notificationSettings: request.general.notificationSettings,
    presale: null,
    extraSales: [],
    ...resolveBookingSite(detail, request.bookingUrl),
    venue: detail.venue || "",
    performanceFrom: "",
    performanceTo: "",
    performanceTimes: "",
    kopisId: detail.id,
    poster: detail.poster || "",
    source: WEB_SCHEDULE_SOURCE,
    notified: { dayBefore: false, sameDay: false },
    memo: ""
  };
}

export async function getWebScheduleSummary(performanceId, nowMs) {
  validatePerformanceId(performanceId);
  const schedules = await readSchedules();
  return summarizeSchedule(schedules[findScheduleIndex(schedules, performanceId)], nowMs);
}

// 홈페이지 관심 공연 화면용: 공연 ID(kopisId)가 있는 모든 일정의 예매 회차 요약.
export async function getWebScheduleSummaries(nowMs) {
  const schedules = await readSchedules();
  return schedules
    .filter((schedule) => typeof schedule?.kopisId === "string" && PERFORMANCE_ID_PATTERN.test(schedule.kopisId))
    .map((schedule) => ({ performanceId: schedule.kopisId, ...summarizeSchedule(schedule, nowMs) }));
}

// 같은 공연은 일정 하나로 묶는다. 이미 있는 일반예매·선예매는 바꾸지 않고,
// 같은 명칭·시각의 추가예매는 다시 만들지 않는다.
export async function addWebSchedule(rawRequest, detail, nowMs) {
  const request = parseRequest(rawRequest);
  if (detail?.id !== request.performanceId) {
    throw new WebScheduleError("invalid-request", "공연 정보가 요청과 일치하지 않습니다.");
  }

  const write = pendingWrite.then(async () => {
    const schedules = await readSchedules();
    const index = findScheduleIndex(schedules, request.performanceId);
    const existing = index >= 0 ? schedules[index] : null;
    const addedLabels = [];
    let schedule;

    if (existing) {
      if (request.general) {
        throw new WebScheduleError("duplicate", "일반예매는 이미 등록되어 있어요. 확장 프로그램에서 수정해 주세요.");
      }
      schedule = { ...existing };
      if (!schedule.poster && detail.poster) {
        schedule.poster = detail.poster;
      }
    } else {
      if (!request.general) {
        throw new WebScheduleError("invalid-request", "처음 등록할 때는 일반예매 날짜와 시간을 입력해 주세요.");
      }
      schedule = createScheduleFromDetail(detail, request);
      addedLabels.push("일반예매");
    }

    if (request.presale) {
      if (isStoredPhase(schedule.presale)) {
        throw new WebScheduleError("duplicate", "선예매는 이미 등록되어 있어요. 확장 프로그램에서 수정해 주세요.");
      }
      schedule.presale = request.presale;
      addedLabels.push("선예매");
    }

    const extraSales = Array.isArray(schedule.extraSales) ? schedule.extraSales.slice() : [];
    for (const extraSale of request.extraSales) {
      const isDuplicate = extraSales.some((item) =>
        item?.name === extraSale.name && item?.ticketingAt === extraSale.ticketingAt);
      if (!isDuplicate) {
        extraSales.push({ id: `${EXTRA_PHASE_ID_PREFIX}${crypto.randomUUID()}`, ...extraSale });
        addedLabels.push(extraSale.name);
      }
    }
    if (extraSales.length > MAX_EXTRA_SALES) {
      throw new WebScheduleError("invalid-request", `추가예매는 최대 ${MAX_EXTRA_SALES}개까지 등록할 수 있습니다.`);
    }
    schedule.extraSales = extraSales;

    if (addedLabels.length === 0) {
      throw new WebScheduleError("duplicate", "이미 등록된 예매 일정이에요.");
    }

    const nextSchedules = schedules.slice();
    if (index >= 0) {
      nextSchedules[index] = schedule;
    } else {
      nextSchedules.push(schedule);
    }
    await chrome.storage.local.set({ [SCHEDULES_STORAGE_KEY]: nextSchedules });
    return { addedLabels, alarm: summarizeSchedule(schedule, nowMs) };
  });
  pendingWrite = write.catch(() => {});
  return write;
}
