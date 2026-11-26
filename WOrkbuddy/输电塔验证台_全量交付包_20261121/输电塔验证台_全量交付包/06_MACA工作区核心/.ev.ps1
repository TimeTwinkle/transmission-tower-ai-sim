
$w = Get-WinEvent -FilterHashtable @{LogName='System'; StartTime=(Get-Date).AddMinutes(-70)} -ErrorAction SilentlyContinue
$hits = $w | Where-Object { $_.Message -match 'DCOM|10005|10016|E-DSM' } | Select-Object -First 10
if ($hits) { $hits | Select-Object TimeCreated, Id, ProviderName, @{n='Msg';e={$_.Message.Substring(0,[Math]::Min(400,$_.Message.Length))}} | Format-List } else { 'no DCOM errors in System log' }
$w2 = Get-WinEvent -FilterHashtable @{LogName='Application'; StartTime=(Get-Date).AddMinutes(-70)} -ErrorAction SilentlyContinue
$hits2 = $w2 | Where-Object { $_.Message -match 'DCOM|AUTOCAD|acad' } | Select-Object -First 5
if ($hits2) { $hits2 | Select-Object TimeCreated, Id, ProviderName, @{n='Msg';e={$_.Message.Substring(0,[Math]::Min(300,$_.Message.Length))}} | Format-List } else { 'no DCOM/autocad in Application log' }
