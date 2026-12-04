; Fenêtre d'installation « un clic » aux couleurs de BZ Télécom.
;
; electron-builder affiche normalement une petite fenêtre standard (SpiderBanner),
; toujours claire. Ici, la page de progression est réduite à une image claire ou
; sombre selon le thème de Windows (images générées par scripts/installer-images.py),
; avec la barre de progression en orange par-dessus.
;
; Inclus automatiquement par electron-builder (build/installer.nsh).

!include "LogicLib.nsh"

!ifdef ONE_CLICK

  ; Vérification « l'app est-elle ouverte ? » : on reprend celle d'electron-builder,
  ; précédée de la remise en place de notre fenêtre (voir bzRestoreWindow).
  !include "getProcessInfo.nsh"
  Var pid

  !macro customCheckAppRunning
    !ifndef BUILD_UNINSTALLER
      ${IfNot} ${Silent}
      ${AndIf} $bzInner != ""
        Call bzRestoreWindow
      ${EndIf}
    !endif
    ; electron-builder 26 : _CHECK_APP_RUNNING lit $IsPowerShellAvailable, que
    ; seule IS_POWERSHELL_AVAILABLE déclare et calcule. electron-builder saute
    ; cette étape quand customCheckAppRunning existe : on la fait donc ici.
    !ifmacrodef IS_POWERSHELL_AVAILABLE
      !insertmacro IS_POWERSHELL_AVAILABLE
    !endif
    !insertmacro _CHECK_APP_RUNNING
  !macroend

  !ifndef BUILD_UNINSTALLER

    ManifestDPIAware true
    InstProgressFlags smooth

    ; Dimensions à 100 % : identiques à scripts/installer-images.py
    !define BZ_WIDTH 420
    !define BZ_HEIGHT 128
    !define BZ_BAR_X 180
    !define BZ_BAR_Y 72
    !define BZ_BAR_W 212
    !define BZ_BAR_H 6
    !define BZ_BAR_COLOR 0x00008CFF ; orange #ff8c00 (format 0x00BBGGRR)

    Var bzInner  ; page de progression
    Var bzWinX
    Var bzWinY
    Var bzWinW
    Var bzWinH
    Var bzImgW
    Var bzImgH

    !define MUI_PAGE_CUSTOMFUNCTION_SHOW bzInstallShow

    !macro bzExtractImage THEME LANG SCALE
      ${If} "$R0-$R1-$R2" == "${THEME}-${LANG}-${SCALE}"
        File "/oname=$PLUGINSDIR\bz-install.bmp" "${BUILD_RESOURCES_DIR}\installer\install-${THEME}-${LANG}-${SCALE}.bmp"
      ${EndIf}
    !macroend

    !macro bzExtractImages THEME LANG
      !insertmacro bzExtractImage ${THEME} ${LANG} 100
      !insertmacro bzExtractImage ${THEME} ${LANG} 125
      !insertmacro bzExtractImage ${THEME} ${LANG} 150
      !insertmacro bzExtractImage ${THEME} ${LANG} 200
    !macroend

    ; Valeur à 100 % convertie à l'échelle de l'image ($R2 %)
    !macro bzScale OUT VALUE
      IntOp ${OUT} ${VALUE} * $R2
      IntOp ${OUT} ${OUT} / 100
    !macroend

    Function bzInstallShow
      InitPluginsDir

      ; Thème : AppsUseLightTheme = 0 quand Windows est en mode sombre
      StrCpy $R0 "light"
      ClearErrors
      ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
      ${IfNot} ${Errors}
      ${AndIf} $0 == 0
        StrCpy $R0 "dark"
      ${EndIf}

      StrCpy $R1 "en"
      ${If} $LANGUAGE == 1036
        StrCpy $R1 "fr"
      ${EndIf}

      ; Échelle d'affichage (GetDpiForWindow n'existe qu'à partir de Windows 10)
      System::Call "user32::GetDpiForWindow(p $HWNDPARENT) i .r0"
      ${If} $0 < 96
        StrCpy $0 96
      ${EndIf}
      ${If} $0 >= 192
        StrCpy $R2 200
      ${ElseIf} $0 >= 144
        StrCpy $R2 150
      ${ElseIf} $0 >= 120
        StrCpy $R2 125
      ${Else}
        StrCpy $R2 100
      ${EndIf}

      !insertmacro bzExtractImages light fr
      !insertmacro bzExtractImages light en
      !insertmacro bzExtractImages dark fr
      !insertmacro bzExtractImages dark en

      !insertmacro bzScale $bzImgW ${BZ_WIDTH}
      !insertmacro bzScale $bzImgH ${BZ_HEIGHT}

      ; Taille de la fenêtre : celle de l'image + bordures et barre de titre
      System::Call "*(i, i, i, i) p .r5"
      System::Call "user32::GetWindowRect(p $HWNDPARENT, p r5)"
      System::Call "*$5(i .r6, i .r7, i .r8, i .r9)"
      IntOp $6 $8 - $6
      IntOp $7 $9 - $7
      System::Call "user32::GetClientRect(p $HWNDPARENT, p r5)"
      System::Call "*$5(i, i, i .r8, i .r9)"
      IntOp $6 $6 - $8
      IntOp $7 $7 - $9
      IntOp $bzWinW $bzImgW + $6
      IntOp $bzWinH $bzImgH + $7

      ; Centrée dans la zone de travail de l'écran principal
      System::Call "user32::SystemParametersInfo(i 0x30, i 0, p r5, i 0)"
      System::Call "*$5(i .r6, i .r7, i .r8, i .r9)"
      System::Free $5
      IntOp $8 $8 - $6
      IntOp $9 $9 - $7
      IntOp $bzWinX $8 - $bzWinW
      IntOp $bzWinX $bzWinX / 2
      IntOp $bzWinX $bzWinX + $6
      IntOp $bzWinY $9 - $bzWinH
      IntOp $bzWinY $bzWinY / 2
      IntOp $bzWinY $bzWinY + $7

      ; Barre de titre sombre (Windows 10 2004+ : 20, versions antérieures : 19)
      ${If} $R0 == "dark"
        System::Call "dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i .r0"
        ${If} $0 != 0
          System::Call "dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)"
        ${EndIf}
      ${EndIf}

      FindWindow $bzInner "#32770" "" $HWNDPARENT
      Call bzRestoreWindow

      ; Image en fond de la page, la barre de progression placée dessus
      GetDlgItem $3 $bzInner 1004
      System::Call "user32::GetWindow(p $bzInner, i 5) p .r0"
      ${DoWhile} $0 != 0
        ${If} $0 != $3
          ShowWindow $0 0
        ${EndIf}
        System::Call "user32::GetWindow(p r0, i 2) p .r0"
      ${Loop}

      ; L'image est une sœur de la barre, placée derrière elle. La barre doit rester
      ; enfant de la page : l'extraction de l'app (Nsis7z) la retrouve par son numéro
      ; (1004) sur la page pour la faire avancer. Déplacée dans l'image, elle restait vide.
      ; WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | SS_BITMAP
      System::Call "user32::CreateWindowEx(i 0, t 'STATIC', t '', i 0x5400000E, i 0, i 0, i $bzImgW, i $bzImgH, p $bzInner, p 0, p 0, p 0) p .r4"
      System::Call "user32::LoadImage(p 0, t '$PLUGINSDIR\bz-install.bmp', i 0, i 0, i 0, i 0x10) p .r1"
      SendMessage $4 0x0172 0 $1 ; STM_SETIMAGE
      ; HWND_BOTTOM ; SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
      System::Call "user32::SetWindowPos(p r4, p 1, i 0, i 0, i 0, i 0, i 0x13)"

      ; Barre plate : sans style visuel ni bordure, couleurs imposées
      System::Call "uxtheme::SetWindowTheme(p r3, w '', w '')"
      System::Call "user32::GetWindowLong(p r3, i -16) i .r5"
      IntOp $6 0x00800000 ~
      IntOp $5 $5 & $6
      System::Call "user32::SetWindowLong(p r3, i -16, i r5)"
      System::Call "user32::SetWindowLong(p r3, i -20, i 0)"
      SendMessage $3 0x0409 0 ${BZ_BAR_COLOR} ; PBM_SETBARCOLOR
      ${If} $R0 == "dark"
        SendMessage $3 0x2001 0 0x00383838 ; PBM_SETBKCOLOR
      ${Else}
        SendMessage $3 0x2001 0 0x00E6E6E6
      ${EndIf}
      !insertmacro bzScale $5 ${BZ_BAR_X}
      !insertmacro bzScale $6 ${BZ_BAR_Y}
      !insertmacro bzScale $7 ${BZ_BAR_W}
      !insertmacro bzScale $8 ${BZ_BAR_H}
      ; SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
      System::Call "user32::SetWindowPos(p r3, p 0, i r5, i r6, i r7, i r8, i 0x34)"
    FunctionEnd

    ; Cache tout sauf la page de progression et remet la fenêtre à sa taille.
    ; Appelée à l'affichage, puis après l'apparition de la fenêtre standard
    ; d'electron-builder pendant l'installation.
    Function bzRestoreWindow
      System::Call "user32::GetWindow(p $HWNDPARENT, i 5) p .r0"
      ${DoWhile} $0 != 0
        ${If} $0 != $bzInner
          ShowWindow $0 0
        ${EndIf}
        System::Call "user32::GetWindow(p r0, i 2) p .r0"
      ${Loop}
      ShowWindow $bzInner 5
      System::Call "user32::SetWindowPos(p $HWNDPARENT, p 0, i $bzWinX, i $bzWinY, i $bzWinW, i $bzWinH, i 0x34)"
      System::Call "user32::SetWindowPos(p $bzInner, p 0, i 0, i 0, i $bzImgW, i $bzImgH, i 0x14)"
    FunctionEnd

  !endif
!endif

; Désinstallation : retire la déclaration « application d'appel » de Windows
; (écrite au démarrage de l'app, voir electron/win-call-app.cjs). Rien à faire
; pendant une mise à jour : la nouvelle version la réécrit à son lancement.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\RegisteredApplications" "BZ Connect"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Bz Direct" ; ancien nom
    DeleteRegKey HKCU "Software\BZ Telecom\Bz Direct"
    DeleteRegKey /ifempty HKCU "Software\BZ Telecom"
    DeleteRegKey HKCU "Software\Classes\BzDirect.Url"
  ${endIf}
!macroend
