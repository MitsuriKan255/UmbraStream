# Desinstalador de UmbraStream. El instalador lo copia a la carpeta de instalación.
Add-Type -AssemblyName System.Windows.Forms
$ErrorActionPreference = 'SilentlyContinue'
$folder = Split-Path -Parent $MyInvocation.MyCommand.Path

$answer = [System.Windows.Forms.MessageBox]::Show(
    "¿Quieres desinstalar UmbraStream Server y UmbraStream Player?",
    "Desinstalar UmbraStream", 'YesNo', 'Question')
if ($answer -ne 'Yes') { exit 0 }

Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($folder, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('Desktop')
foreach ($name in 'UmbraStream Server.lnk', 'UmbraStream Player.lnk', 'NovaStream Server.lnk', 'NovaStream Player.lnk') {
    Remove-Item -LiteralPath (Join-Path $programs $name), (Join-Path $desktop $name) -Force -ErrorAction SilentlyContinue
}
Remove-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaStream' -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath 'HKCU:\Software\Classes\novastream-player' -Recurse -Force -ErrorAction SilentlyContinue

$data = [System.Windows.Forms.MessageBox]::Show(
    "¿Borrar también tus cuentas, bibliotecas, progreso y ajustes?`n`nSi eliges No, se conservan para una próxima instalación.",
    "Desinstalar UmbraStream", 'YesNo', 'Warning', 'Button2')
if ($data -eq 'Yes') {
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    Remove-Item -LiteralPath (Join-Path $local 'NovaStream'), (Join-Path $local 'NovaStream Player') -Recurse -Force -ErrorAction SilentlyContinue
}

Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
[System.Windows.Forms.MessageBox]::Show("UmbraStream se ha desinstalado.", "Desinstalar UmbraStream") | Out-Null
