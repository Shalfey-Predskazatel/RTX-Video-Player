#requires -Version 7.2
[CmdletBinding()]
param([string]$RuntimeRoot,[string]$OutputDirectory=(Join-Path $PSScriptRoot 'outputs'),[switch]$Offline,[switch]$ReuseNodeModules)
$ErrorActionPreference='Stop'
if(!$IsWindows -or ![Environment]::Is64BitProcess){throw "Use Windows x64 Developer PowerShell."}
$before=$env:CARGO_TARGET_DIR
$config=$env:TAURI_CONFIG
if($RuntimeRoot){$RuntimeRoot=(Resolve-Path -LiteralPath $RuntimeRoot).Path}
$dest=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
function Invoke-ReleaseTool([string]$tool,[string[]]$params){
 & $tool @params
 if($LASTEXITCODE){throw "$tool ended with $LASTEXITCODE"}
}
Push-Location $PSScriptRoot
try{
 $env:TAURI_CONFIG=$null
 if(!$before){$env:CARGO_TARGET_DIR=Join-Path $PSScriptRoot 'target'}
 $target=Join-Path $env:CARGO_TARGET_DIR 'release'
 $flags=@('--locked','--release')
 if($Offline){$flags+='--offline'}
 Push-Location frontend
 try{
  if(!$ReuseNodeModules){
   $npmArgs=@('ci','--no-audit','--no-fund')
   if($Offline){$npmArgs+='--offline'}
   Invoke-ReleaseTool npm.cmd $npmArgs
  }
  Invoke-ReleaseTool npm.cmd @('run','build')
  if('player' -eq 'screen'){Invoke-ReleaseTool node @('--test','test/*.test.js')}
 }finally{Pop-Location}
 Invoke-ReleaseTool cargo (@('build','--manifest-path','player/Cargo.toml')+$flags)
 Invoke-ReleaseTool cargo (@('test','--manifest-path','player/Cargo.toml')+$flags)
 [void][IO.Directory]::CreateDirectory("$PSScriptRoot/installer/icons")
 Copy-Item -LiteralPath 'player/icons/icon.ico' -Destination 'installer/icons/player.ico'
 Copy-Item -LiteralPath 'player/icons/brand.png' -Destination 'installer/ui/player.png'
 Invoke-ReleaseTool cargo (@('build','--manifest-path','installer/Cargo.toml')+$flags)
 Copy-Item -LiteralPath "$target/rtx-setup.exe" -Destination "$target/setup-player.exe"
 if($RuntimeRoot){
  $cache=Join-Path $env:CARGO_TARGET_DIR 'package-cache'
  Invoke-ReleaseTool node @('release/pack.cjs','player',$RuntimeRoot,$target,$dest,$cache)
  $slug='RTX Video Player'.Replace(' ','-')
  $version=(Get-Content installer/tauri.conf.json -Raw |ConvertFrom-Json).version
  $lines=foreach($tail in 'Setup-win-x64.exe','Portable-win-x64.zip'){
   $path="$dest/$slug-$version-$tail"
   $line=(Get-Content -LiteralPath "$path.sha256" -Raw).Trim()
   if($line -ne ((Get-FileHash -LiteralPath $path).Hash+'  '+[IO.Path]::GetFileName($path))){throw "Failed verification $tail"}
   $line
  }
  Set-Content -LiteralPath "$dest/SHA256SUMS.txt" -Value $lines -Encoding ascii
  $test=Start-Process -FilePath "$dest/$slug-$version-Setup-win-x64.exe" -ArgumentList @('--test-package',('"'+$cache+'"')) -WindowStyle Hidden -PassThru -Wait
  if($test.ExitCode){throw "Setup self-test failed"}
 }
}finally{
 $env:CARGO_TARGET_DIR=$before
 $env:TAURI_CONFIG=$config
 Pop-Location
}
