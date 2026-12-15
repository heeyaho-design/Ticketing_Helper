// 라이트·다크 모드. 첫 화면이 깜빡이지 않도록 <head>에서 defer 없이 먼저 실행한다.
// 기본값은 라이트이며, 사용자가 고른 값만 localStorage에 저장한다.
(() => {
  const THEME_STORAGE_KEY = "ticketMateTheme";
  const DARK_THEME = "dark";
  const LIGHT_THEME = "light";
  const THEME_COLORS = { light: "#fbf8ff", dark: "#15111f" };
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
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.content = THEME_COLORS[theme];
    }
    const toggle = document.querySelector("#theme-toggle");
    if (toggle) {
      toggle.setAttribute("aria-checked", String(theme === DARK_THEME));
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
