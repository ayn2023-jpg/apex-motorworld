#ifdef BrowserDemo
#define ProductName "GT 1:1"
#ifndef GameRoot
#define GameRoot "..\dist"
#endif
#else
#define ProductName "Grand Touring 1:1"
#endif
#ifndef AppVersion
#define AppVersion "1.4.0"
#endif
#ifndef BuildRoot
#define BuildRoot "..\build\installed\Grand.Touring"
#endif
#ifdef TestBuild
#define ProductId "GT11.Install.Verification"
#define ProductKey "Software\Grand Touring 1-1 Verification"
#else
#define ProductId "GrandTouring11.Windows"
#define ProductKey "Software\Grand Touring 1-1"
#endif

[Setup]
AppId={#ProductId}
AppName={#ProductName}
AppVersion={#AppVersion}
AppPublisher=Grand Touring
AppPublisherURL=https://ayn2023-jpg.github.io/apex-motorworld/
DefaultDirName={localappdata}\Programs\Grand Touring
DefaultGroupName=Grand Touring 1-1
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#ifdef BrowserDemo
UninstallDisplayIcon={app}\resources\app\grand-touring.ico
#else
UninstallDisplayIcon={app}\Grand.Touring.exe
#endif
SetupIconFile=..\site\grand-touring.ico
OutputDir=..\dist
OutputBaseFilename=Grand.Touring.Setup
Compression=lzma2/max
LZMANumBlockThreads=2
SolidCompression=yes
WizardStyle=classic
DisableWelcomePage=no
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no
UsePreviousAppDir=yes

[Files]
Source: "{#BuildRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
#ifdef BrowserDemo
#ifndef BrowserVersionFile
#error BrowserVersionFile must identify the compatibility version marker
#endif
Source: "{#GameRoot}\*"; DestDir: "{app}\resources\game"; Excludes: "*.exe,*.sha256,*.glb.part*"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#GameRoot}\assets\cars\*.glb.part*"; DestDir: "{app}\resources\game\assets\cars"; Flags: ignoreversion solidbreak
Source: "{#BrowserVersionFile}"; DestDir: "{app}\_internal"; DestName: "VERSION"; Flags: ignoreversion

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"
#ifndef TestBuild
Type: files; Name: "{userprograms}\Apex Motorworld GT 1-1.lnk"
#endif
#endif

[Registry]
Root: HKCU; Subkey: "{#ProductKey}"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletekey

#ifndef TestBuild
[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Icons]
#ifdef BrowserDemo
Name: "{userprograms}\GT 1-1"; Filename: "{app}\Grand.Touring.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\grand-touring.ico"; AppUserModelID: "GrandTouring11.Windows"
Name: "{userdesktop}\GT 1-1"; Filename: "{app}\Grand.Touring.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\grand-touring.ico"; AppUserModelID: "GrandTouring11.Windows"; Tasks: desktopicon
#else
Name: "{userprograms}\Grand Touring 1-1"; Filename: "{app}\Grand.Touring.exe"; WorkingDir: "{app}"; AppUserModelID: "GrandTouring11.Windows"
Name: "{userdesktop}\Grand Touring 1-1"; Filename: "{app}\Grand.Touring.exe"; WorkingDir: "{app}"; AppUserModelID: "GrandTouring11.Windows"; Tasks: desktopicon
#endif

[Run]
Filename: "{app}\Grand.Touring.exe"; Description: "Launch {#ProductName}"; Flags: nowait postinstall skipifsilent
#endif
