# 把 ScheduleLauncher.cs 編譯成 ScheduleLauncher.exe（用 Windows 內建的 .NET Framework，不用另外安裝東西）
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src  = Join-Path $here 'ScheduleLauncher.cs'
$out  = Join-Path $here 'ScheduleLauncher.exe'
if (Test-Path $out) { Remove-Item $out -Force }
Add-Type -TypeDefinition ([IO.File]::ReadAllText($src, [Text.Encoding]::UTF8)) -OutputAssembly $out -OutputType WindowsApplication
if (Test-Path $out) { "built: $out" } else { throw 'build failed' }
