
try {
  $ca = New-Object -ComObject "DCOMCNFG.COMAdmin"
  $ca.Connect()
  $machine = $ca.Machines.Item(0)
  $dc = $machine.DCOM
  $cid = $dc.Clsids.Item("{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}")
  $perm = $cid.LaunchAndActivationPermissions
  $sddl = $perm.GetSecurityDescriptorAsString()
  "LAUNCH PERMS SDDL: $sddl"
} catch {
  "COMAdmin FAIL: " + $_.Exception.Message
}
