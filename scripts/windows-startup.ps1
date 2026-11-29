# Optional per-user startup for this checkout.
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Install', 'Remove', 'Status')]
    [string]$Action,
    [ValidateRange(1, 65535)]
    [int]$Port = 4317
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Este comando requer Windows.' }

$root = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$hash = [System.Security.Cryptography.SHA256]::Create()
try {
    $identity = $user.User.Value + '|' + $root.ToLowerInvariant()
    $suffix = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))).Replace('-', '').Substring(0, 12)
} finally {
    $hash.Dispose()
}
$taskName = "Claude Office - $suffix"
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue

if ($Action -eq 'Status') {
    if ($task) { $task | Select-Object TaskName, State }
    else { Write-Output 'Inicializacao automatica desativada para esta pasta.' }
    return
}

if ($Action -eq 'Remove') {
    if ($task -and $PSCmdlet.ShouldProcess($taskName, 'Desregistrar tarefa de logon')) {
        Unregister-ScheduledTask -InputObject $task -Confirm:$false
        Write-Output 'Inicializacao automatica removida.'
    } elseif (!$task) {
        Write-Output 'Nenhuma tarefa registrada para esta pasta.'
    }
    return
}

function Quote-Literal([string]$Value) {
    return "'" + $Value.Replace("'", "''") + "'"
}

$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$script = Join-Path $root 'server/index.js'
$log = Join-Path $root 'data/startup.log'
$command = @"
Set-Location -LiteralPath $(Quote-Literal $root)
New-Item -ItemType Directory -Force -Path 'data' | Out-Null
& $(Quote-Literal $node) $(Quote-Literal $script) --port $Port *> $(Quote-Literal $log)
exit `$LASTEXITCODE
"@
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$start = New-ScheduledTaskAction -Execute $powershell -Argument "-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
$principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

if ($PSCmdlet.ShouldProcess($taskName, 'Registrar inicializacao no logon')) {
    Register-ScheduledTask -TaskName $taskName -Action $start -Trigger $trigger -Principal $principal -Settings $settings -Description 'Inicia o servidor local do Claude Office ao entrar no Windows.' -Force | Out-Null
    Write-Output "Inicializacao automatica ativada. Apos entrar no Windows, abra http://localhost:$Port."
}
