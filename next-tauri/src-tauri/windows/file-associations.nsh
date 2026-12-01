; Advertise MooTool in Open With / Default Apps without replacing the user's
; current default. SHCTX follows NSIS's per-user or per-machine install scope.
!macro MooToolFileType EXT
  WriteRegStr SHCTX "Software\Classes\${BUNDLEID}.${EXT}" "" "MooTool ${EXT} document"
  WriteRegStr SHCTX "Software\Classes\${BUNDLEID}.${EXT}\DefaultIcon" "" '$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0'
  WriteRegStr SHCTX "Software\Classes\${BUNDLEID}.${EXT}\shell\open\command" "" '$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\"'
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${BUNDLEID}.${EXT}" ""
  WriteRegStr SHCTX "Software\${BUNDLEID}\Capabilities\FileAssociations" ".${EXT}" "${BUNDLEID}.${EXT}"
!macroend

!macro MooToolRemoveFileType EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${BUNDLEID}.${EXT}"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.${EXT}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.${EXT}"
  DeleteRegKey SHCTX "Software\Classes\${BUNDLEID}.${EXT}"
!macroend

!macro MooToolTextTypes ACTION
  !insertmacro ${ACTION} "json"
  !insertmacro ${ACTION} "jsonc"
  !insertmacro ${ACTION} "txt"
  !insertmacro ${ACTION} "log"
  !insertmacro ${ACTION} "md"
  !insertmacro ${ACTION} "markdown"
  !insertmacro ${ACTION} "xml"
  !insertmacro ${ACTION} "yaml"
  !insertmacro ${ACTION} "yml"
  !insertmacro ${ACTION} "html"
  !insertmacro ${ACTION} "htm"
  !insertmacro ${ACTION} "js"
  !insertmacro ${ACTION} "ts"
  !insertmacro ${ACTION} "java"
  !insertmacro ${ACTION} "py"
  !insertmacro ${ACTION} "sql"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\${BUNDLEID}\Capabilities" "ApplicationName" "MooTool Next Tauri"
  WriteRegStr SHCTX "Software\${BUNDLEID}\Capabilities" "ApplicationDescription" "MooTool text and JSON workspaces"
  WriteRegStr SHCTX "Software\RegisteredApplications" "MooTool Next Tauri" "Software\${BUNDLEID}\Capabilities"
  !insertmacro MooToolTextTypes MooToolFileType
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro MooToolTextTypes MooToolRemoveFileType
  DeleteRegValue SHCTX "Software\RegisteredApplications" "MooTool Next Tauri"
  DeleteRegKey SHCTX "Software\${BUNDLEID}\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\${BUNDLEID}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
