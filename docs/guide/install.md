# 설치

## 필요한 것

| 항목 | 조건 |
|---|---|
| PC | Windows 10 또는 11 (64비트), 빈 공간 약 1GB |
| 사이트 | MUBLO 1.13.0 이상 |
| 사이트 계정 | 도메인 운영자 이상. 사이트에 앱을 등록할 때 필요합니다. |
| ChatGPT 계정 | Plus나 Pro 요금제. 글로 요청할 때 필요합니다. |

ChatGPT 계정이 없어도 앱을 쓸 수는 있습니다. 블록을 눌러 옮기기, 복제, 숨기기, 삭제, 글 고치기는 AI 없이 됩니다.

macOS와 Linux용은 아직 없습니다.

## 내려받기

[최신 릴리즈](https://github.com/wwiz-mublo/mublo-site-editor/releases/latest)의 **Assets**에서 `MUBLO-Site-Editor_버전_x64-setup.exe`를 내려받습니다. 파일은 약 110MB입니다.

함께 있는 `Source code`는 개발자용이라 받지 않아도 됩니다.

## 설치하기

1. 내려받은 파일을 실행합니다. 관리자 권한은 필요 없습니다.
2. "Windows의 PC 보호" 창이 뜨면 **추가 정보**를 누르고 **실행**을 누릅니다. 까닭은 아래에 있습니다.
3. 안내에 따라 설치를 마칩니다. 설치 폴더는 그대로 두어도 됩니다.
4. **MUBLO 사이트 에디터**를 켭니다. **사이트 연결** 화면이 나오면 설치가 끝난 것입니다.

![앱을 처음 켜면 나오는 사이트 연결 화면](images/first-run.png)

이어서 [사이트를 연결](connect.md)합니다.

## "Windows의 PC 보호" 창이 뜨는 까닭

아직 코드 서명을 하지 않은 앱이라 Windows가 만든 곳을 확인하지 못해 나오는 경고입니다. 이 저장소의 릴리즈에서 받은 파일이 맞을 때만 실행하세요.

파일이 바뀌지 않았는지는 직접 확인할 수 있습니다. 파일을 받은 폴더에서 PowerShell을 열고 아래 명령을 실행합니다.

```powershell
Get-FileHash .\MUBLO-Site-Editor_*_x64-setup.exe
```

나온 `Hash` 값이 릴리즈의 `SHA256SUMS.txt`에 적힌 값과 같으면 됩니다. 대문자와 소문자는 달라도 괜찮습니다.

## 설치가 안 될 때

- **실행 버튼이 없거나 앱이 바로 막힘:** Windows 11의 스마트 앱 컨트롤이 켜져 있으면 서명 없는 앱이 막힐 수 있습니다. 회사 PC라면 관리자가 막아 두었을 수도 있으니 담당자에게 문의해 주세요.
- **설치 중 인터넷 연결 오류:** 화면을 그리는 데 쓰는 Microsoft Edge WebView2가 PC에 없으면 설치하면서 내려받습니다. 인터넷에 연결한 뒤 다시 실행해 주세요.

## 설치되는 곳

| 항목 | 위치 |
|---|---|
| 앱 | `%LOCALAPPDATA%\MubloSiteEditor` (약 440MB) |
| 연결한 사이트 목록과 앱 자료 | `%LOCALAPPDATA%\com.mublo.site-editor` |
| 사이트 비밀값과 ChatGPT 로그인 정보 | Windows 자격 증명 관리자 |
