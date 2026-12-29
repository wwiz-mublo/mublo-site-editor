// 앱에 들어가는 오픈소스의 라이선스를 한 파일로 모은다. 설치 파일에 함께 넣는다.
import {execFileSync} from "node:child_process";
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const LICENSE_FILE = /^(licen[sc]e|copying|unlicense|notice|ofl)/i;

const textsIn = (dir) => readdirSync(dir, {withFileTypes: true})
  .filter((f) => f.isFile() && LICENSE_FILE.test(f.name))
  .map((f) => readFileSync(path.join(dir, f.name), "utf8").replaceAll("\r\n", "\n").trim());

/** 개발에만 쓰는 것과 다른 OS 용(설치되지 않음)은 뺀다. */
function npmPackages() {
  const {packages} = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
  return Object.entries(packages).filter(([dir, p]) => dir && !p.dev && !p.devOptional).flatMap(([dir, p]) => {
    const full = path.join(root, dir);
    try {
      const {name, version, license} = JSON.parse(readFileSync(path.join(full, "package.json"), "utf8"));
      return [{name, version, license, url: `https://www.npmjs.com/package/${name}`, texts: textsIn(full)}];
    } catch (error) {
      if (p.optional && error.code === "ENOENT") return [];
      throw error;
    }
  });
}

function crates() {
  const {packages, resolve} = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc",
    "--manifest-path", path.join(root, "src-tauri/Cargo.toml")], {encoding: "utf8", maxBuffer: 1 << 28}));
  const nodes = new Map(resolve.nodes.map((n) => [n.id, n]));
  const used = new Set();
  const visit = (id) => {
    if (used.has(id)) return;
    used.add(id);
    nodes.get(id).deps.filter((d) => d.dep_kinds.some((k) => k.kind === null)).forEach((d) => visit(d.pkg));
  };
  visit(resolve.root);
  return packages.filter((p) => used.has(p.id) && p.id !== resolve.root)
    .map((p) => ({name: p.name, version: p.version, license: p.license, url: p.repository, texts: textsIn(path.dirname(p.manifest_path))}));
}

const all = [...npmPackages(), ...crates()];
const unknown = all.filter((p) => !p.license && p.texts.length === 0);
if (unknown.length > 0) throw new Error(`라이선스를 알 수 없음: ${unknown.map((p) => p.name).join(", ")}`);

// 같은 전문은 한 번만 싣는다.
const byText = new Map();
for (const p of all) for (const text of p.texts) byText.set(text, [...(byText.get(text) ?? []), `${p.name} ${p.version}`]);
const line = "=".repeat(80);
const list = all.map((p) => `${p.name} ${p.version} (${p.license ?? "전문 참고"})${p.url ? ` ${p.url}` : ""}`).sort();
const out = [
  "MUBLO 사이트 에디터에 들어 있는 오픈소스", "", "Codex(codex.exe)의 라이선스는 codex-LICENSE.txt 에 있습니다.", "", ...list,
  ...[...byText].map(([text, names]) => `\n${line}\n${[...new Set(names)].join(", ")}\n${line}\n\n${text}`),
].join("\n");
mkdirSync(path.join(root, "build"), {recursive: true});
writeFileSync(path.join(root, "build/THIRD_PARTY_NOTICES.txt"), `\ufeff${out}\n`);
console.log(`오픈소스 ${all.length}개, 라이선스 ${[...new Set(all.map((p) => p.license))].join(" | ")}`);
