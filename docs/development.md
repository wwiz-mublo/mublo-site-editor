# 구조와 개발 환경

Tauri 2 + React + TypeScript 앱이다. Node.js 22 이상, Rust(MSVC), Visual Studio C++ 빌드 도구가 필요하다.

```
npm install
npm run tauri dev                          # 앱 실행
npm test                                   # 화면 테스트
cargo test --manifest-path src-tauri/Cargo.toml
npm run package                            # 설치 파일과 SHA-256을 release/ 에
npm run site:dev                           # 소개 페이지
```

연결할 MUBLO 사이트에는 `AppConnect`(앱 연결) 플러그인이 켜져 있어야 한다. 개발용 `http://localhost` 사이트도 연결된다.

## 구조

- `src/` — 화면. 비밀값은 연결할 때 입력받아 넘기기만 한다.
  - `src/components/ui/` 는 shadcn/ui 가 만든 파일이다. `npx shadcn@latest add <이름>` 으로 더한다.
  - 사이트 화면은 앱 화면 위에 따로 그려지는 웹뷰다. 그 위로 목록이나 대화상자를 띄우면 가려지므로 양옆 구획에 둔다.
  - Windows 제목 표시줄을 끄고 맨 윗줄을 앱이 그린다(`TitleBar.tsx`).
- `src-tauri/src/` — 요청 서명, 사이트 API 호출, 저장, 사이트 웹뷰(`site_view.rs`), AI(`ai.rs`).
  - ChatGPT 로그인과 토큰은 `chatgpt.rs` 가 맡는다. [오픈소스·로컬 앱용 Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source)를 따르며 아직 미리보기 단계라 바뀔 수 있다. 갱신할 때마다 갱신 토큰이 바뀌므로 저장하지 못하면 다시 로그인해야 한다.
  - `codex.rs` 는 그 토큰으로 Codex를 띄워 묻기만 한다. 토큰이 바뀌면 다시 띄운다.
  - Codex는 `package.json` 에 고정한 버전의 `codex.exe` 를 담는다. 버전을 올리면 `cargo test codex` 로 실제 실행 파일을 확인하고, `licenses/codex.txt` 도 맞는지 본다.
  - AI에 주는 글과 답의 형식은 `src/prompt.ts` 에 있다. 도구와 파일 접근은 주지 않는다.
  - Codex 자료는 `%LOCALAPPDATA%\com.mublo.site-editor\codex` 에 따로 두어 사용자가 쓰는 Codex와 섞이지 않는다.
  - 사이트 목록은 `%LOCALAPPDATA%\com.mublo.site-editor\app.db`, 접속 정보는 Windows 자격 증명 관리자에 둔다.
- `src-tauri/installer.nsh` — 제거할 때 앱 자료 삭제를 고르면 `--forget` 으로 앱을 불러 자격 증명 관리자의 값도 지운다. 기본 설치 폴더 이름(`MubloSiteEditor`)도 여기서 정한다. Tauri에는 제품 이름과 따로 정하는 설정이 없다.
- `site/` — GitHub Pages 소개 페이지. `main` 에 올리면 자동으로 게시된다. 사용 설명서는 `docs/guide/` 의 마크다운으로 만들며(`site/guide.ts`), 차례는 그 폴더의 `README.md` 목차를 따른다. 글을 고친 뒤에는 `npm run site:dev` 를 다시 켠다.

## MUBLO와 버전 맞추기

에디터 1.x는 MUBLO 1.x와 함께 쓴다. 버전의 앞자리만 맞추고 나머지는 따로 매기며, 릴리즈도 따로 한다. 앱의 앞자리는 MUBLO의 앞자리가 바뀔 때만 올린다. 앱은 MUBLO 버전 번호로 할 수 있는 일을 판단하지 않는다. 사이트가 `capabilities` 로 알려 준 도구와 선택지만 쓰고, `mublo_version` 은 보여 주기만 한다.

1. **기능을 더할 때:** 각자 릴리즈한다. 앱은 새 필드나 도구가 없는 사이트에서도 돌아가야 한다. 새 필드는 없을 수 있는 값(`Option`)으로 읽는다.
2. **양쪽이 다 필요한 기능:** MUBLO를 먼저 릴리즈하고 앱을 나중에 낸다. 앱의 릴리즈 글에 필요한 MUBLO 버전을 적는다.
3. **있던 약속을 깰 때:** `protocol_version` 을 올린다. 앱은 모르는 번호의 사이트를 막으므로, 옛 번호와 새 번호를 모두 지원하는 앱을 먼저 릴리즈한다. 되도록 하지 않는다.
4. **필요한 최소 버전:** `docs/guide/install.md` 의 버전 표가 정본이다. 최소 버전을 올리면 `README.md` 와 설명서, 앱의 오류 문구에 적힌 버전도 함께 고친다.

## 릴리즈

앱은 켤 때 GitHub의 최신 릴리즈를 확인해 알리고, 설치 파일을 받아 두기까지만 한다(`update.rs`). 받은 파일은 GitHub이 릴리즈 파일마다 주는 SHA-256(`digest`)과 비교한다. 받는 중에 깨지거나 바뀐 것은 걸러 내지만, 릴리즈 자체가 바뀐 것은 알 수 없으므로 저장소 권한을 잘 지킨다.

1. `package.json` 과 `src-tauri/Cargo.toml` 의 버전을 올리고, `CHANGELOG.md` 의 `[Unreleased]` 를 그 버전으로 바꾼다. `docs/guide/install.md` 의 버전 표에도 한 줄 더한다. 소개 페이지가 이 둘에서 버전 정보를 읽으며, 빠지면 빌드가 멈춘다.
2. 버전 표에 적은 최소 버전의 MUBLO 사이트와 최신 MUBLO 사이트에 각각 연결해 미리보기까지 확인한다.
3. `npm run package` 를 실행한다.
4. 태그 `v<버전>` 으로 릴리즈를 만들어 `release/` 의 파일을 모두 올린다. 앱이 이름으로 찾으므로 파일 이름을 바꾸지 않는다. 릴리즈 글이 앱의 업데이트 창에 그대로 나온다. pre-release 로 표시하면 앱이 알리지 않는다. 소개 페이지의 내려받기 버튼은 `package.json` 의 버전으로 파일 주소를 만들므로, 버전을 올린 PR 을 머지하면 바로 릴리즈를 올린다. 그 사이에는 버튼이 열리지 않는다.

디버그 빌드는 `MUBLO_UPDATE_URL` 로 확인할 주소를 바꿔 시험할 수 있다.

## 설치 파일 시험

이미 쓰는 앱과 자료를 건드리지 않으려면 이름과 식별자를 바꿔 만든다. `productName`, `identifier`, `mainBinaryName` 을 바꾼 JSON 파일을 `npx tauri build --bundles nsis --config <파일>` 에 준다. 식별자를 그대로 두고 앱 자료까지 지우며 제거하면 실제 연결 정보가 지워진다.

## 계약

[mublo](https://github.com/wwiz-mublo/mublo) 저장소의 문서가 정본이다.

- 사이트 편집 API: `docs/reference/site-editor-protocol.md`
- 요청 서명: `plugins/AppConnect/README.md`

MUBLO 코어에서 바꿔야 하는 것은 [mublo-proposals.md](mublo-proposals.md) 에 적는다.
