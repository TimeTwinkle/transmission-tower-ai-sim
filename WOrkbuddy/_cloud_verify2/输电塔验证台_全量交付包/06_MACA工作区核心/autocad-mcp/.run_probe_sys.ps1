
$ErrorActionPreference = "Stop"
Remove-Item "D:\AIToolboxConsole\maca\autocad-mcp\.com_probe_result.json" -ErrorAction SilentlyContinue
Add-Type -Path "D:\AIToolboxConsole\maca\autocad-mcp\.deelev.cs"
$r = [DeElev]::Main(@("2", "cmd /c ""D:\AIToolboxConsole\maca\autocad-mcp\.venv\Scripts\pythonw.exe D:\AIToolboxConsole\maca\autocad-mcp\.com_probe.py""", "120000"))
Set-Content "D:\AIToolboxConsole\maca\autocad-mcp\.sys_probe_rc.txt" ("rc=" + $r)
