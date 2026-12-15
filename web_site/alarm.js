"use strict";

// 공연 상세 창의 "알림 설정": 예매 일정을 골라 확장 프로그램 티켓팅 알림에 등록한다.
// script.js의 requestExtension, createElement, createDatePicker, dialogPerformanceId 등을 함께 쓴다.
// 홈페이지에서는 추가만 하고, 수정·삭제는 확장 프로그램에서 한다.

const ALARM_STATUS_LABELS = { upcoming: "예정", "in-progress": "예매중", ended: "예매종료" };
const ALARM_TIME_OPTIONS = {
  period: [
    { value: "AM", label: "오전" },
    { value: "PM", label: "오후" }
  ],
  hour: Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0")),
  minute: Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0"))
};
const alarmDateTimeFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

const dialogAlarmToggle = document.querySelector("#performance-dialog-alarm-toggle");
const dialogAlarmSection = document.querySelector("#performance-dialog-alarm");
const dialogAlarmStatus = document.querySelector("#dialog-alarm-status");
const dialogAlarmRegistered = document.querySelector("#dialog-alarm-registered");
const dialogAlarmRegisteredList = document.querySelector("#dialog-alarm-registered-list");
const dialogAlarmForm = document.querySelector("#dialog-alarm-form");
const dialogAlarmSiteField = document.querySelector("#dialog-alarm-site-field");
const dialogAlarmSite = document.querySelector("#dialog-alarm-site");
const dialogAlarmGeneral = document.querySelector("#dialog-alarm-general");
const dialogAlarmPresale = document.querySelector("#dialog-alarm-presale");
const dialogAlarmPresaleToggle = document.querySelector("#dialog-alarm-presale-toggle");
const dialogAlarmPresaleCheckbox = document.querySelector("#dialog-alarm-presale-enabled");
const dialogAlarmExtraCheckbox = document.querySelector("#dialog-alarm-extra-enabled");
const dialogAlarmExtra = document.querySelector("#dialog-alarm-extra");
const dialogAlarmExtraList = document.querySelector("#dialog-alarm-extra-list");
const dialogAlarmExtraAdd = document.querySelector("#dialog-alarm-extra-add");
const dialogAlarmCancel = document.querySelector("#dialog-alarm-cancel");
const dialogAlarmSubmit = document.querySelector("#dialog-alarm-submit");
const dialogAlarmDone = document.querySelector("#dialog-alarm-done");
const dialogAlarmDoneTitle = document.querySelector("#dialog-alarm-done-title");
const dialogAlarmDoneConfirm = document.querySelector("#dialog-alarm-done-confirm");
const dialogAlarmPhaseTemplate = document.querySelector("#dialog-alarm-phase-template");

const alarmTimePickers = new Set();
let alarmBlockSequence = 0;
let dialogAlarmDetail = null;
let dialogAlarmSummary = null;
let dialogAlarmRequestId = 0;
let isSubmittingAlarm = false;
let generalAlarmBlock = null;
let presaleAlarmBlock = null;
let extraAlarmBlocks = [];

function createAlarmTimePicker(root, labelId) {
  const button = root.querySelector(".time-picker__display");
  const panel = root.querySelector(".time-picker__panel");
  const text = root.querySelector(".time-picker__text");
  const parts = { period: "", hour: "", minute: "" };
  button.setAttribute("aria-labelledby", labelId);

  panel.querySelectorAll(".time-picker__column").forEach((column) => {
    const part = column.dataset.timePart;
    ALARM_TIME_OPTIONS[part].forEach((option) => {
      const value = typeof option === "string" ? option : option.value;
      const label = typeof option === "string" ? option : option.label;
      const optionButton = createElement("button", "time-picker__option", label);
      optionButton.type = "button";
      optionButton.role = "option";
      optionButton.dataset.timePart = part;
      optionButton.dataset.value = value;
      column.append(optionButton);
    });
  });

  const picker = {
    root,
    button,
    isOpen: () => !panel.hidden,
    render() {
      const periodLabel = ALARM_TIME_OPTIONS.period.find((option) => option.value === parts.period)?.label;
      text.textContent = `${periodLabel || "--"} ${parts.hour || "--"}:${parts.minute || "--"}`;
      button.classList.toggle("is-empty", !parts.period && !parts.hour && !parts.minute);
      panel.querySelectorAll(".time-picker__option").forEach((option) => {
        option.setAttribute("aria-selected", String(parts[option.dataset.timePart] === option.dataset.value));
      });
    },
    setOpen(isOpen) {
      panel.hidden = !isOpen;
      button.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) {
        panel.querySelectorAll('.time-picker__option[aria-selected="true"]').forEach((option) => {
          option.scrollIntoView({ block: "center" });
        });
      }
    },
    // 24시간 "HH:MM"
    getValue() {
      if (!parts.period || !parts.hour || !parts.minute) {
        return "";
      }
      const hour24 = (Number(parts.hour) % 12) + (parts.period === "PM" ? 12 : 0);
      return `${String(hour24).padStart(2, "0")}:${parts.minute}`;
    }
  };

  button.addEventListener("click", () => {
    const willOpen = panel.hidden;
    closeAlarmTimePickers();
    picker.setOpen(willOpen);
  });
  panel.addEventListener("click", (event) => {
    const option = event.target.closest(".time-picker__option");
    if (option) {
      parts[option.dataset.timePart] = option.dataset.value;
      picker.render();
    }
  });
  picker.render();
  alarmTimePickers.add(picker);
  return picker;
}

function closeAlarmTimePickers() {
  alarmTimePickers.forEach((picker) => picker.setOpen(false));
}

function createAlarmBlock(kind) {
  alarmBlockSequence += 1;
  const element = dialogAlarmPhaseTemplate.content.firstElementChild.cloneNode(true);
  const startField = element.querySelector("[data-alarm-start]");
  const endField = element.querySelector("[data-alarm-end]");
  const timeLabel = element.querySelector("[data-alarm-time-label]");
  timeLabel.id = `dialog-alarm-time-label-${alarmBlockSequence}`;
  [[startField, "[data-alarm-date-label]", "date"], [endField, "[data-alarm-end-label]", "end"]]
    .forEach(([field, labelSelector, name]) => {
      const label = field.querySelector(labelSelector);
      label.id = `dialog-alarm-${name}-label-${alarmBlockSequence}`;
      field.querySelector(".date-picker__display").setAttribute("aria-labelledby", label.id);
      field.querySelector(".date-picker").setAttribute("aria-labelledby", label.id);
    });

  const block = {
    kind,
    element,
    checkbox: element.querySelector("[data-alarm-phase-check]"),
    body: element.querySelector("[data-alarm-phase-body]"),
    nameInput: element.querySelector("[data-alarm-name]"),
    removeButton: element.querySelector("[data-alarm-remove]"),
    datePicker: createDatePicker(startField),
    endDatePicker: createDatePicker(endField),
    timePicker: createAlarmTimePicker(element.querySelector(".time-picker"), timeLabel.id)
  };
  element.querySelector("[data-alarm-phase-title]").textContent =
    { general: "일반예매", presale: "선예매", extra: "추가예매" }[kind];

  // 선예매·추가예매는 폼의 체크박스로 블록 전체를 열고 닫으므로, 블록 안 체크박스는 쓰지 않는다.
  block.checkbox.hidden = true;
  block.checkbox.checked = true;
  element.querySelector("[data-alarm-name-field]").hidden = kind !== "extra";
  block.removeButton.hidden = kind !== "extra";
  return block;
}

function destroyAlarmBlock(block) {
  if (!block) {
    return;
  }
  removeDatePicker(block.datePicker);
  removeDatePicker(block.endDatePicker);
  alarmTimePickers.delete(block.timePicker);
  block.element.remove();
}

function addExtraAlarmBlock() {
  const block = createAlarmBlock("extra");
  block.removeButton.addEventListener("click", () => {
    extraAlarmBlocks = extraAlarmBlocks.filter((item) => item !== block);
    destroyAlarmBlock(block);
    if (extraAlarmBlocks.length === 0) {
      dialogAlarmExtraCheckbox.checked = false;
      updateExtraAlarmVisibility();
    }
    updateAlarmSubmitLabel();
  });
  extraAlarmBlocks.push(block);
  dialogAlarmExtraList.append(block.element);
  updateAlarmSubmitLabel();
  return block;
}

function updateExtraAlarmVisibility() {
  const isEnabled = dialogAlarmExtraCheckbox.checked;
  if (isEnabled && extraAlarmBlocks.length === 0) {
    addExtraAlarmBlock();
  }
  dialogAlarmExtra.hidden = !isEnabled;
  updateAlarmSubmitLabel();
}

function getEnabledAlarmBlocks() {
  return [
    generalAlarmBlock,
    dialogAlarmPresaleCheckbox.checked ? presaleAlarmBlock : null,
    ...(dialogAlarmExtraCheckbox.checked ? extraAlarmBlocks : [])
  ].filter(Boolean);
}

function updateAlarmSubmitLabel() {
  const count = getEnabledAlarmBlocks().length;
  dialogAlarmSubmit.textContent = count > 0
    ? `확장 프로그램에 알림 ${count}개 등록`
    : "등록할 예매 일정을 선택해 주세요";
  dialogAlarmSubmit.disabled = count === 0 || isSubmittingAlarm;
}

function showDialogAlarmStatus(message, state = "") {
  dialogAlarmStatus.textContent = message;
  dialogAlarmStatus.dataset.state = state;
  dialogAlarmStatus.hidden = !message;
}

function formatAlarmTime(ticketingAt) {
  const unixMs = Date.parse(ticketingAt);
  return Number.isFinite(unixMs) ? alarmDateTimeFormatter.format(new Date(unixMs)) : "날짜 확인 필요";
}

function renderAlarmToggle() {
  const count = dialogAlarmSummary?.phases.length || 0;
  dialogAlarmToggle.textContent = count > 0 ? `🔔 알림 ${count}개 등록됨` : "🔔 알림 설정";
  dialogAlarmToggle.classList.toggle("is-registered", count > 0);
}

function renderRegisteredAlarms() {
  const phases = dialogAlarmSummary?.phases || [];
  dialogAlarmRegistered.hidden = phases.length === 0;
  dialogAlarmRegisteredList.replaceChildren(...phases.map((phase) => {
    const item = createElement("li", "dialog-alarm__item");
    const badge = createElement("span", "dialog-alarm__badge", ALARM_STATUS_LABELS[phase.status] || "");
    badge.dataset.status = phase.status;
    item.append(
      createElement("b", "", phase.label),
      createElement("span", "dialog-alarm__time", formatAlarmTime(phase.ticketingAt)),
      badge
    );
    return item;
  }));
}

function renderBookingSiteOptions() {
  const links = (dialogAlarmDetail?.bookingLinks || [])
    .map((link) => ({ name: link.name, url: getSafeHttpUrl(link.url) }))
    .filter((link) => link.url);
  const options = links.map((link) => {
    const option = createElement("option", "", link.name);
    option.value = link.url;
    return option;
  });
  const noneOption = createElement("option", "", "예매처 미지정");
  noneOption.value = "";
  dialogAlarmSite.replaceChildren(...options, noneOption);
}

// 이미 등록된 회차는 다시 입력받지 않는다. 처음이면 일반예매부터 입력한다.
function buildAlarmForm() {
  [generalAlarmBlock, presaleAlarmBlock, ...extraAlarmBlocks].forEach(destroyAlarmBlock);
  generalAlarmBlock = null;
  presaleAlarmBlock = null;
  extraAlarmBlocks = [];
  dialogAlarmExtraCheckbox.checked = false;
  dialogAlarmExtra.hidden = true;
  dialogAlarmPresaleCheckbox.checked = false;
  dialogAlarmPresale.hidden = true;

  const registeredKinds = new Set((dialogAlarmSummary?.phases || []).map((phase) => phase.kind));
  const isNew = !dialogAlarmSummary;
  dialogAlarmSiteField.hidden = !isNew;
  if (isNew) {
    renderBookingSiteOptions();
    generalAlarmBlock = createAlarmBlock("general");
    dialogAlarmGeneral.append(generalAlarmBlock.element);
  }
  const canAddPresale = !registeredKinds.has("presale");
  dialogAlarmPresaleToggle.hidden = !canAddPresale;
  if (canAddPresale) {
    presaleAlarmBlock = createAlarmBlock("presale");
    dialogAlarmPresale.append(presaleAlarmBlock.element);
  }
  updateAlarmSubmitLabel();
}

function showAlarmView(view) {
  dialogAlarmForm.hidden = view !== "form";
  dialogAlarmDone.hidden = view !== "done";
}

function setDialogAlarmOpen(isOpen) {
  dialogAlarmSection.hidden = !isOpen;
  dialogAlarmToggle.setAttribute("aria-expanded", String(isOpen));
  if (!isOpen) {
    closeAlarmTimePickers();
  }
}

async function refreshDialogAlarmSummary() {
  const requestId = ++dialogAlarmRequestId;
  const performanceId = dialogAlarmDetail?.id;
  const response = await requestExtension("ALARM_GET", { performanceId });
  if (requestId !== dialogAlarmRequestId || dialogAlarmDetail?.id !== performanceId) {
    return false;
  }
  dialogAlarmSummary = response.alarm || null;
  renderAlarmToggle();
  renderRegisteredAlarms();
  return true;
}

async function openDialogAlarm() {
  setDialogAlarmOpen(true);
  showAlarmView("");
  showDialogAlarmStatus("등록된 알림을 확인하는 중이에요.");
  try {
    if (!(await refreshDialogAlarmSummary())) {
      return;
    }
    showDialogAlarmStatus("");
    buildAlarmForm();
    showAlarmView("form");
  } catch (error) {
    showDialogAlarmStatus(`알림 정보를 불러오지 못했어요. ${error.message}`, "error");
    console.error("티켓팅 알림 정보를 불러오지 못했습니다.", error);
  }
}

function readAlarmBlock(block) {
  const label = block.kind === "extra" ? "추가예매" : block.kind === "presale" ? "선예매" : "일반예매";
  const name = block.nameInput.value.trim();
  if (block.kind === "extra" && !name) {
    return { error: "추가예매 명칭을 입력해 주세요. (예: 취소표, 추가 회차, 2차 오픈)" };
  }
  const phaseName = block.kind === "extra" ? `추가예매 '${name}'` : label;
  const date = block.datePicker.input.value;
  const time = block.timePicker.getValue();
  const endDate = block.endDatePicker.input.value;
  if (!date || !time) {
    return { error: `${phaseName}의 날짜와 시간을 모두 선택해 주세요.` };
  }
  if (endDate && endDate < date) {
    return { error: `${phaseName}의 예매 종료일은 예매 날짜와 같거나 이후여야 해요.` };
  }
  return { value: block.kind === "extra" ? { name, date, time, endDate } : { date, time, endDate } };
}

async function submitDialogAlarm(event) {
  event.preventDefault();
  if (isSubmittingAlarm || !dialogAlarmDetail) {
    return;
  }

  const payload = {
    performanceId: dialogAlarmDetail.id,
    bookingUrl: dialogAlarmSummary ? "" : dialogAlarmSite.value,
    extraSales: []
  };
  for (const block of getEnabledAlarmBlocks()) {
    const result = readAlarmBlock(block);
    if (result.error) {
      showDialogAlarmStatus(result.error, "error");
      return;
    }
    if (block.kind === "extra") {
      payload.extraSales.push(result.value);
    } else {
      payload[block.kind] = result.value;
    }
  }

  const performanceId = dialogAlarmDetail.id;
  isSubmittingAlarm = true;
  updateAlarmSubmitLabel();
  showDialogAlarmStatus("확장 프로그램에 등록하는 중이에요.");
  try {
    const response = await requestExtension("ALARM_ADD", { alarm: payload });
    if (dialogAlarmDetail?.id !== performanceId) {
      return;
    }
    dialogAlarmSummary = response.alarm || null;
    renderAlarmToggle();
    renderRegisteredAlarms();
    showDialogAlarmStatus("");
    dialogAlarmDoneTitle.textContent =
      `${response.addedLabels.join(", ")} 알림 ${response.addedLabels.length}개를 등록했어요`;
    showAlarmView("done");
  } catch (error) {
    showDialogAlarmStatus(`알림을 등록하지 못했어요. ${error.message}`, "error");
    console.error("티켓팅 알림을 등록하지 못했습니다.", error);
  } finally {
    isSubmittingAlarm = false;
    updateAlarmSubmitLabel();
  }
}

// script.js: 상세 창을 열거나 닫을 때 알림 영역을 비운다.
function resetDialogAlarm() {
  dialogAlarmRequestId += 1;
  dialogAlarmDetail = null;
  dialogAlarmSummary = null;
  [generalAlarmBlock, presaleAlarmBlock, ...extraAlarmBlocks].forEach(destroyAlarmBlock);
  generalAlarmBlock = null;
  presaleAlarmBlock = null;
  extraAlarmBlocks = [];
  setDialogAlarmOpen(false);
  showDialogAlarmStatus("");
  dialogAlarmRegistered.hidden = true;
  dialogAlarmToggle.disabled = true;
  renderAlarmToggle();
}

// script.js: 상세정보를 받은 뒤 알림 버튼을 켜고, 이미 등록된 알림 수를 버튼에 표시한다.
function setDialogAlarmDetail(detail, shouldOpen = false) {
  dialogAlarmDetail = detail;
  dialogAlarmToggle.disabled = false;
  if (shouldOpen) {
    void openDialogAlarm().then(() => {
      dialogAlarmSection.scrollIntoView({ block: "nearest" });
    });
    return;
  }
  refreshDialogAlarmSummary().catch((error) => {
    console.error("등록된 티켓팅 알림을 확인하지 못했습니다.", error);
  });
}

dialogAlarmToggle.addEventListener("click", () => {
  if (dialogAlarmSection.hidden) {
    void openDialogAlarm();
  } else {
    setDialogAlarmOpen(false);
  }
});
dialogAlarmCancel.addEventListener("click", () => setDialogAlarmOpen(false));
dialogAlarmDoneConfirm.addEventListener("click", () => {
  buildAlarmForm();
  setDialogAlarmOpen(false);
});
dialogAlarmExtraCheckbox.addEventListener("change", updateExtraAlarmVisibility);
dialogAlarmPresaleCheckbox.addEventListener("change", () => {
  dialogAlarmPresale.hidden = !dialogAlarmPresaleCheckbox.checked;
  updateAlarmSubmitLabel();
});
dialogAlarmExtraAdd.addEventListener("click", () => {
  addExtraAlarmBlock().nameInput.focus();
});
dialogAlarmForm.addEventListener("submit", submitDialogAlarm);
document.addEventListener("click", (event) => {
  alarmTimePickers.forEach((picker) => {
    if (picker.isOpen() && !picker.root.contains(event.target)) {
      picker.setOpen(false);
    }
  });
});
