; 설치 폴더만 영문으로 한다. Tauri 는 제품 이름을 폴더 이름으로 쓰고 따로 정하는 설정이 없다.
; 전에 설치한 자리나 /D= 로 정한 자리가 있으면 그대로 따른다.
!define INSTALL_FOLDER "MubloSiteEditor"
!define MUI_CUSTOMFUNCTION_GUIINIT UseInstallFolder

!macro USE_INSTALL_FOLDER
  ${If} $CmdLineInstallDir == ""
  ${AndIf} $PreviousInstallDir == ""
    StrCpy $INSTDIR "$LOCALAPPDATA\${INSTALL_FOLDER}"
  ${EndIf}
!macroend

; 제품 이름과 .onInit 의 사이에 있는 자리라 여기서 정한다. 마침 화면과는 관계없다.
!macro NSIS_HOOK_PREFINISHPAGE
  ; "찾아보기"로 다른 곳을 고르면 그 아래에 붙는 폴더 이름
  !undef PLACEHOLDER_INSTALL_DIR
  !define PLACEHOLDER_INSTALL_DIR "placeholder\${INSTALL_FOLDER}"
  InstallDir "${PLACEHOLDER_INSTALL_DIR}"

  Function UseInstallFolder
    !insertmacro USE_INSTALL_FOLDER
  FunctionEnd
!macroend

; 창 없이 설치하면(/S) 위 함수가 불리지 않는다.
!macro NSIS_HOOK_PREINSTALL
  ${If} ${Silent}
    StrCpy $0 $INSTDIR
    !insertmacro USE_INSTALL_FOLDER
    ${If} $INSTDIR != $0
      SetOutPath $INSTDIR
      RMDir $0
    ${EndIf}
  ${EndIf}
!macroend

; 0.3.0 까지는 게시자가 MUBLO 였다. 그 이름으로 남은 설치 정보를 지운다.
; 전에 설치한 폴더는 게시자와 관계없는 제거 정보에서 찾으므로 그대로 이어진다.
!macro NSIS_HOOK_POSTINSTALL
  DeleteRegKey HKCU "Software\MUBLO\${PRODUCTNAME}"
  DeleteRegKey /ifempty HKCU "Software\MUBLO"
!macroend

; 제거할 때 "앱 자료 지우기"를 고르면 자격 증명 관리자에 둔 비밀값도 지운다.
; 자료 폴더는 이 뒤에 설치 프로그램이 지운다. 업데이트 중에는 아무것도 지우지 않는다.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; 앱이 떠 있어 제거를 그만두면 비밀값도 남아 있어야 한다.
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --forget'
  ${EndIf}
!macroend
