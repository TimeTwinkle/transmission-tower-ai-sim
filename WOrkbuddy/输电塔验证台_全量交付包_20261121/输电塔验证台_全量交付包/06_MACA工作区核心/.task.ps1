
$ErrorActionPreference = "Stop"
try { Unregister-ScheduledTask -TaskName "acma_comtest" -Force -ErrorAction SilentlyContinue } catch {}
$action = New-ScheduledTaskAction -Execute "C:\Program Files\Autodesk\AutoCAD 2027\acad.exe" -Argument "/Automation"
$principal = New-ScheduledTaskPrincipal -UserId "TimeTwinkle" -LogonType Interactive
Register-ScheduledTask -TaskName "acma_comtest" -Action $action -Principal $principal | Out-Null
"task registered"
Start-ScheduledTask -TaskName "acma_comtest"
"task started"
