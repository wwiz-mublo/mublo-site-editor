import {readFileSync} from "node:fs";
import path from "node:path";
import {version} from "../package.json";

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");
const escaped = version.replaceAll(".", "\\.");

/** 소개 페이지에 적을 지금 버전의 정보. 날짜는 CHANGELOG, 필요한 MUBLO 는 설명서의 표가 정본이다. */
export function releaseInfo() {
  const date = new RegExp(`^## \\[${escaped}\\] - (\\d{4})-(\\d{2})-(\\d{2})`, "m").exec(read("CHANGELOG.md"));
  const mublo = new RegExp(`^\\| ${escaped} \\| ([\\d.]+) 이상 \\|`, "m").exec(read("docs/guide/install.md"));
  if (!date) throw new Error(`CHANGELOG.md 에 ${version} 의 날짜가 없습니다.`);
  if (!mublo) throw new Error(`docs/guide/install.md 의 버전 표에 ${version} 이 없습니다.`);
  // 파일 이름은 scripts/package.mjs, src-tauri/src/update.rs 와 같아야 한다.
  const download = `https://github.com/wwiz-mublo/mublo-site-editor/releases/download/v${version}/MUBLO-Site-Editor_${version}_x64-setup.exe`;
  return {version, download, date: date.slice(1, 4).join("-"), dateText: `${date[1]}년 ${Number(date[2])}월 ${Number(date[3])}일`, mublo: mublo[1]!};
}
