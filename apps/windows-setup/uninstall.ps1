# Desinstalador de NovaStream. El instalador lo copia a la carpeta de instalación.
Add-Type -AssemblyName System.Windows.Forms
$ErrorActionPreference = 'SilentlyContinue'
$folder = Split-Path -Parent $MyInvocation.MyCommand.Path

$answer = [System.Windows.Forms.MessageBox]::Show(
    "¿Quieres desinstalar NovaStream Server y NovaStream Player?",
    "Desinstalar NovaStream", 'YesNo', 'Question')
if ($answer -ne 'Yes') { exit 0 }

Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($folder, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force
Start-Sleep -Seconds 1

$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('Desktop')
foreach ($name in 'NovaStream Server.lnk', 'NovaStream Player.lnk') {
    Remove-Item -LiteralPath (Join-Path $programs $name), (Join-Path $desktop $name) -Force
}
Remove-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaStream' -Recurse -Force
Remove-Item -LiteralPath 'HKCU:\Software\Classes\novastream-player' -Recurse -Force

$data = [System.Windows.Forms.MessageBox]::Show(
    "¿Borrar también tus cuentas, bibliotecas, progreso y ajustes?`n`nSi eliges No, se conservan para una próxima instalación.",
    "Desinstalar NovaStream", 'YesNo', 'Warning', 'Button2')
if ($data -eq 'Yes') {
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    Remove-Item -LiteralPath (Join-Path $local 'NovaStream'), (Join-Path $local 'NovaStream Player') -Recurse -Force
}

Remove-Item -LiteralPath $folder -Recurse -Force
[System.Windows.Forms.MessageBox]::Show("NovaStream se ha desinstalado.", "Desinstalar NovaStream") | Out-Null
