// 사이드 패널 라이트·다크 모드. 첫 화면이 깜빡이지 않도록 <head>에서 모듈보다 먼저 실행한다.
// 기본값은 라이트이며, 화면 설정이라 확장 프로그램 페이지의 localStorage에만 저장한다.
(() => {
  const THEME_STORAGE_KEY = "ticketMateTheme";
  const DARK_THEME = "dark";
  const LIGHT_THEME = "light";
  const TOGGLE_LABELS = { light: "다크 모드로 전환", dark: "라이트 모드로 전환" };
  const root = document.documentElement;

  function readSavedTheme() {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === DARK_THEME ? DARK_THEME : LIGHT_THEME;
    } catch (error) {
      console.error("저장된 화면 테마를 읽지 못했습니다.", error);
      return LIGHT_THEME;
    }
  }

  function saveTheme(theme) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (error) {
      console.error("화면 테마를 저장하지 못했습니다.", error);
    }
  }

  function applyTheme(theme) {
    root.dataset.theme = theme;
    const toggle = document.querySelector("#theme-toggle");
    if (toggle) {
      toggle.setAttribute("aria-label", TOGGLE_LABELS[theme]);
      toggle.title = TOGGLE_LABELS[theme];
    }
  }

  applyTheme(readSavedTheme());

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.querySelector("#theme-toggle");
    if (!toggle) {
      return;
    }
    applyTheme(root.dataset.theme);
    toggle.addEventListener("click", () => {
      const nextTheme = root.dataset.theme === DARK_THEME ? LIGHT_THEME : DARK_THEME;
      applyTheme(nextTheme);
      saveTheme(nextTheme);
    });
  });
})();
