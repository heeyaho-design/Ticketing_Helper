"use strict";

// 홈페이지(window.postMessage)와 서비스 워커(chrome.runtime) 사이의 메시지를 중계한다.
// 확장 프로그램 페이지(chrome-extension://.../web_site/)에서는 index.html이 직접 불러오고,
// Live Server 개발 주소에서는 콘텐츠 스크립트로 주입된다.
(() => {
  // 일반 웹페이지가 이 파일을 직접 불러온 경우에는 확장 API가 없으므로 중계하지 않는다.
  // (연결 확인에 가짜로 응답하면 콘텐츠 스크립트와 응답이 겹친다.)
  if (!globalThis.chrome?.runtime?.id) {
    return;
  }

  const CHANNEL = "ticketing-helper";
  const FAVORITES_STORAGE_KEY = "favoritePerformances";
  const SCHEDULES_STORAGE_KEY = "schedules";
  const FORWARDED_TYPES = new Set([
    "KOPIS_LIST",
    "KOPIS_DETAIL",
    "FAVORITES_GET",
    "FAVORITES_ADD",
    "FAVORITES_REMOVE",
    "ALARM_GET",
    "ALARM_LIST",
    "ALARM_ADD"
  ]);
  const CONTEXT_INVALIDATED_MESSAGE =
    "확장 프로그램이 다시 로드되었습니다. 페이지를 새로고침해 주세요.";

  function postToPage(message) {
    window.postMessage({ channel: CHANNEL, direction: "to-page", ...message }, window.location.origin);
  }

  async function forwardRequest(request) {
    if (request.type === "PING") {
      return { success: true };
    }
    if (!FORWARDED_TYPES.has(request.type)) {
      return { success: false, message: "지원하지 않는 요청입니다." };
    }

    try {
      const response = await chrome.runtime.sendMessage({
        type: request.type,
        state: request.payload?.state,
        page: request.payload?.page,
        filters: request.payload?.filters,
        performanceId: request.payload?.performanceId,
        alarm: request.payload?.alarm
      });
      return response || { success: false, message: "확장 프로그램이 응답하지 않았습니다." };
    } catch (error) {
      console.error("티켓 메이트 확장 프로그램에 요청하지 못했습니다.", error);
      return {
        success: false,
        message: chrome.runtime?.id ? error.message : CONTEXT_INVALIDATED_MESSAGE
      };
    }
  }

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (
      event.source !== window
      || event.origin !== window.location.origin
      || data?.channel !== CHANNEL
      || data.direction !== "to-extension"
      || typeof data.requestId !== "string"
      || typeof data.type !== "string"
    ) {
      return;
    }

    void forwardRequest(data).then((response) => {
      postToPage({ requestId: data.requestId, response });
    });
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[FAVORITES_STORAGE_KEY]) {
      postToPage({
        event: "favorites-changed",
        favorites: changes[FAVORITES_STORAGE_KEY].newValue || []
      });
    }
    // 일정 내용은 보내지 않고 바뀌었다는 사실만 알린다. 홈페이지가 ALARM_LIST로 다시 읽는다.
    if (areaName === "local" && changes[SCHEDULES_STORAGE_KEY]) {
      postToPage({ event: "schedules-changed" });
    }
  });
})();
