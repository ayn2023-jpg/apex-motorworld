param([Parameter(Mandatory)] [string] $JobsFile,[Parameter(Mandatory)] [string] $Destination)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing.Common
$jobs=Get-Content -LiteralPath $JobsFile -Raw | ConvertFrom-Json
$codec=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -EQ 'image/jpeg'
$encoder=[System.Drawing.Imaging.EncoderParameters]::new(1)
$encoder.Param[0]=[System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality,[long]88)
$count=0
$missing=0
foreach($job in $jobs){
  $sheet=[System.Drawing.Bitmap]::new([int]$job.width,[int]$job.height,[System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $surface=[System.Drawing.Graphics]::FromImage($sheet)
  try {
    $surface.Clear([System.Drawing.Color]::FromArgb(127,128,129))
    $surface.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $surface.PixelOffsetMode=[System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $wrap=[System.Drawing.Imaging.ImageAttributes]::new()
    $wrap.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    foreach($image in $job.images){
      try {
        $img=[System.Drawing.Image]::FromFile($image.path)
        try {
          $rect=[System.Drawing.Rectangle]::new([int]$image.x,[int]$image.y,[int]$image.w,[int]$image.h)
          $surface.DrawImage($img,$rect,0,0,$img.Width,$img.Height,[System.Drawing.GraphicsUnit]::Pixel,$wrap)
        } finally {$img.Dispose()}
      } catch {$missing++}
    }
    $wrap.Dispose()
    if($job.name -notmatch '^t-?\d+_-?\d+_\d+\.jpg$'){throw 'Invalid texture atlas filename'}
    $sheet.Save((Join-Path $Destination $job.name),$codec,$encoder)
    $count++
  } finally {$surface.Dispose();$sheet.Dispose()}
}
$encoder.Dispose()
Write-Output "$count texture atlases written, $missing unreadable source images"
