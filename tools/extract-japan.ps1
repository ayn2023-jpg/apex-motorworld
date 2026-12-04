param([Parameter(Mandatory)] [string] $InputFolder, [Parameter(Mandatory)] [string] $StagingFolder,
  [Parameter(Mandatory)] [string] $SapporoZip)
$ErrorActionPreference='Stop'
$regions=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'japan-regions.json') -Raw | ConvertFrom-Json
function Test-Mesh($name,$lat,$lon,$latRadius,$lonRadius) {
  if ($name -notmatch '^(\d{2})(\d{2})(\d)(\d)(?:(\d)(\d))?') { return $false }
  $south=([int]$Matches[1])*2/3+([int]$Matches[3])/12
  $west=100+([int]$Matches[2])+([int]$Matches[4])/8
  $height=1/12
  $width=1/8
  if($Matches.ContainsKey(5)){
    $south+=([int]$Matches[5])/120
    $west+=([int]$Matches[6])/80
    $height=1/120
    $width=1/80
  }
  return $south -le $lat+$latRadius -and $south+$height -ge $lat-$latRadius -and
    $west -le $lon+$lonRadius -and $west+$width -ge $lon-$lonRadius
}
foreach($region in $regions){
  $src=if($region.id -eq 'sapporo'){$SapporoZip}else{Join-Path $InputFolder $region.zip}
  $dest=Join-Path $StagingFolder $region.id
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $zip=[IO.Compression.ZipFile]::OpenRead($src)
  $lat,$lon=$region.center
  $radius=$region.extent+160
  $latRadius=$radius/111132
  $lonRadius=$radius/(111320*[Math]::Cos($lat*[Math]::PI/180))
  $count=0
  try{
    foreach($entry in $zip.Entries){
      $name=$entry.FullName
      if($name -notmatch '(?:^|/)udx/(?:bldg|tran|luse|wtr)/(?<mesh>\d{6,11})_'){continue}
      if(!(Test-Mesh $Matches.mesh $lat $lon $latRadius $lonRadius)){continue}
      if($name -notmatch '\.(?:gml|jpe?g|png|webp)$' -or $entry.Length -gt 250MB){continue}
      $local=$name.Substring($name.IndexOf('udx/')+4)
      if($local -match '(^|/)\.\.(/|$)' -or $local -match '[:\\]'){continue}
      $file=Join-Path $dest $local
      New-Item -Path (Split-Path -Parent $file) -ItemType Directory -Force | Out-Null
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$file,$true)
      $count++
    }
  }finally{$zip.Dispose()}
  Write-Output "$($region.id): $count source assets"
}
