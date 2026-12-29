// 설치 파일을 만들어 release/ 에 영문 이름과 확인값(SHA-256)으로 둔다. 뒤에 적은 인자는 tauri build 에 넘긴다.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import "./notices.mjs";

const root = path.resolve(import.meta.dirname, "..");
const {version} = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const {productName} = JSON.parse(readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
const overlay = path.join(root, "build/package.conf.json");
writeFileSync(overlay, JSON.stringify({bundle: {resources: {"../build/THIRD_PARTY_NOTICES.txt": "THIRD_PARTY_NOTICES.txt"}}}));

execFileSync(process.execPath, [path.join(root, "node_modules/@tauri-apps/cli/tauri.js"), "build", "--bundles", "nsis", "--config", overlay, ...process.argv.slice(2)], {cwd: root, stdio: "inherit"});

const target = process.env.CARGO_TARGET_DIR ?? path.join(root, "src-tauri/target");
const name = `MUBLO-Site-Editor_${version}_x64-setup.exe`;
const release = path.join(root, "release");
rmSync(release, {recursive: true, force: true});
mkdirSync(release);
copyFileSync(path.join(target, "release/bundle/nsis", `${productName}_${version}_x64-setup.exe`), path.join(release, name));
const sum = createHash("sha256").update(readFileSync(path.join(release, name))).digest("hex");
writeFileSync(path.join(release, "SHA256SUMS.txt"), `${sum}  ${name}\n`);
console.log(`release/${name}\nSHA-256 ${sum}`);
