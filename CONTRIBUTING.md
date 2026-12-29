# 기여 가이드

관심 가져 주셔서 감사합니다. 큰 변경은 먼저 이슈로 이야기해 주세요.

## 시작하기

개발 환경과 구조는 [docs/development.md](docs/development.md)에 있습니다.

```
npm install
npm run tauri dev
```

## 보내기 전에

```
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

PR을 올리면 같은 검사가 자동으로 돕니다. `main`에는 PR로만, 스쿼시 머지로 들어갑니다.

## 지켜야 할 것

- **적용은 항상 사용자가 누릅니다.** 미리보기 없이 적용하거나 AI가 스스로 적용하게 만들지 않습니다.
- **비밀값은 Windows 자격 증명 관리자에만 둡니다.** 파일, 로그, 주소, 화면에 내보내지 않습니다.
- **사이트가 알려 준 도구와 선택지만 씁니다.** 프로토콜에 없는 것은 앱에서 우회하지 않고 [docs/mublo-proposals.md](docs/mublo-proposals.md)에 적습니다.
- **사이트 화면 위에 목록이나 대화상자를 띄우지 않습니다.** 사이트 화면이 앱 화면 위에 따로 그려져 가려집니다.
- `src/components/ui/`는 shadcn/ui가 만든 파일입니다. `npx shadcn@latest add <이름>`으로 더합니다.

## 커밋과 PR

- 커밋 제목은 한글로, `feat:` `fix:` `docs:` `refactor:` `test:`로 시작합니다.
- 사용자에게 보이는 변경은 [CHANGELOG.md](CHANGELOG.md)의 `[Unreleased]`에 적습니다.
- 화면을 바꿨으면 라이트와 다크 사진을 붙여 주세요.
