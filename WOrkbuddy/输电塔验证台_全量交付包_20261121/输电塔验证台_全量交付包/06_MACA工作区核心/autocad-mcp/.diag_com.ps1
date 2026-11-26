
$ErrorActionPreference = "SilentlyContinue"
"=== our session ==="
(qm /sessions 2>&1 | Out-String).Trim()
"=== acad processes (PID/Session/CommandLine) ==="
Get-CimInstance Win32_Process -Filter "Name='acad.exe'" | ForEach-Object {
  "PID " + $_.ProcessId + "  Session=" + $_.SessionId + "  " + $_.CommandLine.Trim()
}
"=== acad integrity levels (via process token) ==="
Add-Type -Namespace N -Name ILQ -MemberDefinition @'
using System;using System.Diagnostics;using System.Runtime.InteropServices;
public class Q{
 [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int a,bool b,int c);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern bool OpenProcessToken(IntPtr h,uint u,ref IntPtr t);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern bool GetTokenInformation(IntPtr t,int i,byte[] b,int len,ref int r);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 public static string Get(int pid){
   IntPtr p=OpenProcess(0x0400,false,pid); if(p==IntPtr.Zero) return pid+": openproc fail";
   IntPtr t=IntPtr.Zero; if(!OpenProcessToken(p,8,ref t)) return pid+": opentoken fail";
   byte[] b=new byte[512]; int r=0;
   if(!GetTokenInformation(t,29,b,b.Length,ref r)) return pid+": gettokeninfo fail";
   // TOKEN_MANDATORY_LABEL(29): { SID_AND_ATTRIBUTES{SID* Sid; DWORD Attr}; }
   int sidPtr = r>=8 ? BitConverter.ToInt32(b,0) : 0; // actually Sid is a pointer (8 bytes on x64)
   byte[] sidBytes=new byte[r];
   IntPtr sidH=(IntPtr)sidPtr;
   for(int i=0;i<Math.Min(r,512);i++) sidBytes[i]=b[i];
   // On x64, TOKEN_MANDATORY_LABEL = { LONG_PTR Sid; DWORD Attributes; } -> first 8 bytes = pointer
   // We can't easily deref native ptr from managed without Marshal. Fallback: report level name by RID is hard.
   string info = pid + ": TMI len=" + r;
   CloseHandle(p); CloseHandle(t);
   return info;
 }
}
'@
foreach($p in (Get-Process acad -ErrorAction SilentlyContinue)){
  "  " + [N.ILQ]::Q::Get($p.Id)
}
