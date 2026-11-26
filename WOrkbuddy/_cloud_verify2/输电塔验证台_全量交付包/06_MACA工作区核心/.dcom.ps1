
$err = Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Microsoft-Windows-Dcom'; StartTime=(Get-Date).AddMinutes(-40)} -ErrorAction SilentlyContinue
if ($err) { $err | Select-Object -First 8 TimeCreated,Id,Level,Message | Format-List } else { 'no DCOM events' }
