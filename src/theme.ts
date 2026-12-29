/** 앱 화면의 밝기. 사이트 화면의 라이트/다크와는 관계없다. */
export type Theme = "light" | "system" | "dark";

const KEY = "app.theme";
const system = () => window.matchMedia("(prefers-color-scheme: dark)");

export function readTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function paint() {
  const theme = readTheme();
  document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && system().matches));
}

export function saveTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  paint();
}

/** 화면을 그리기 전에 한 번 부른다. 시스템을 따를 때는 Windows 설정이 바뀌면 같이 바꾼다. */
export function startTheme() {
  paint();
  system().addEventListener("change", paint);
}
