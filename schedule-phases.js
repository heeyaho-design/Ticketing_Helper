// 한 공연 일정 안의 예매 회차(일반예매·선예매·추가예매)를 다룬다.
// 이전 저장 형식과 호환되도록 일정의 최상위 ticketingAt·ticketingEndDate·notificationSettings를
// 일반예매로 취급하고, 선예매는 presale, 추가예매는 extraSales 배열에 저장한다.

export const GENERAL_PHASE_ID = "general";
export const PRESALE_PHASE_ID = "presale";
export const EXTRA_PHASE_ID_PREFIX = "extra-";
export const PHASE_KIND_LABELS = Object.freeze({
  general: "일반예매",
  presale: "선예매",
  extra: "추가예매"
});

const STATUS_PRIORITY = ["in-progress", "upcoming", "ended"];
const koreanDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function isValidScheduleDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000
    && date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function getKoreanDayNumber(unixMs) {
  const parts = koreanDayFormatter.formatToParts(new Date(unixMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day));
}

function isPhaseData(value) {
  return Boolean(value) && typeof value === "object" && typeof value.ticketingAt === "string";
}

function toPhase(id, kind, label, data) {
  return {
    id,
    kind,
    label,
    ticketingAt: data.ticketingAt,
    ticketingEndDate: typeof data.ticketingEndDate === "string" ? data.ticketingEndDate : "",
    notificationSettings: data.notificationSettings
  };
}

export function getSchedulePhases(schedule) {
  const phases = [toPhase(GENERAL_PHASE_ID, "general", PHASE_KIND_LABELS.general, schedule)];
  if (isPhaseData(schedule.presale)) {
    phases.push(toPhase(PRESALE_PHASE_ID, "presale", PHASE_KIND_LABELS.presale, schedule.presale));
  }
  if (Array.isArray(schedule.extraSales)) {
    for (const extraSale of schedule.extraSales) {
      if (isPhaseData(extraSale) && typeof extraSale.id === "string" && extraSale.id) {
        const name = typeof extraSale.name === "string" ? extraSale.name.trim() : "";
        phases.push(toPhase(extraSale.id, "extra", name || PHASE_KIND_LABELS.extra, extraSale));
      }
    }
  }
  return phases;
}

export function getPhaseStatus(phase, nowMs) {
  const ticketingAtMs = Date.parse(phase.ticketingAt);
  if (!Number.isFinite(ticketingAtMs) || nowMs < ticketingAtMs) {
    return "upcoming";
  }

  if (!phase.ticketingEndDate || !isValidScheduleDate(phase.ticketingEndDate)) {
    return "in-progress";
  }

  const endDateMs = Date.parse(`${phase.ticketingEndDate}T00:00:00+09:00`);
  return getKoreanDayNumber(nowMs) > getKoreanDayNumber(endDateMs)
    ? "ended"
    : "in-progress";
}

// 하나라도 진행 중이면 예매중, 아니면 하나라도 예정이면 예정, 모두 끝났으면 예매종료.
export function getOverallScheduleStatus(phaseStatuses) {
  return STATUS_PRIORITY.find((status) => phaseStatuses.includes(status)) || "ended";
}

function getPhaseTimeMs(phase, fallbackMs) {
  const unixMs = Date.parse(phase.ticketingAt);
  return Number.isFinite(unixMs) ? unixMs : fallbackMs;
}

// 공연 전체 상태와 같은 상태의 회차 중 대표 회차를 고른다.
// 예정이면 가장 먼저 열릴 회차, 진행 중·종료면 가장 최근에 열린 회차.
export function getScheduleOverview(schedule, nowMs) {
  const phases = getSchedulePhases(schedule).map((phase) => ({
    ...phase,
    status: getPhaseStatus(phase, nowMs)
  }));
  const status = getOverallScheduleStatus(phases.map((phase) => phase.status));
  const candidates = phases.filter((phase) => phase.status === status);
  const representative = status === "upcoming"
    ? candidates.reduce((best, phase) =>
      getPhaseTimeMs(phase, Infinity) < getPhaseTimeMs(best, Infinity) ? phase : best)
    : candidates.reduce((best, phase) =>
      getPhaseTimeMs(phase, -Infinity) > getPhaseTimeMs(best, -Infinity) ? phase : best);
  const orderedPhases = phases.slice().sort((first, second) =>
    getPhaseTimeMs(first, Infinity) - getPhaseTimeMs(second, Infinity));
  return { status, representative, phases: orderedPhases };
}
