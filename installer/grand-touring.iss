#define ProductName "Grand Touring 1:1"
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
UninstallDisplayIcon={app}\Grand.Touring.exe
SetupIconFile=..\site\grand-touring.ico
OutputDir=..\dist
OutputBaseFilename=Grand.Touring.Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=classic
DisableWelcomePage=no
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no
UsePreviousAppDir=yes

[Files]
Source: "{#BuildRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
Root: HKCU; Subkey: "{#ProductKey}"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletekey

#ifndef TestBuild
[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Icons]
Name: "{userprograms}\Grand Touring 1-1"; Filename: "{app}\Grand.Touring.exe"; WorkingDir: "{app}"; AppUserModelID: "GrandTouring11.Windows"
Name: "{userdesktop}\Grand Touring 1-1"; Filename: "{app}\Grand.Touring.exe"; WorkingDir: "{app}"; AppUserModelID: "GrandTouring11.Windows"; Tasks: desktopicon

[Run]
Filename: "{app}\Grand.Touring.exe"; Description: "Launch Grand Touring 1:1"; Flags: nowait postinstall skipifsilent
#endif
