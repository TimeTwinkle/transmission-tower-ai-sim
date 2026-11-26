
"=== our session id ==="
$us = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
"Our process SessionId = $us"
"=== our IL ==="
whoami /groups 2>&1 | Select-String "Mandatory Label"
"=== acad IL levels ==="
Add-Type -Namespace N2 -Name ILQ -MemberDefinition @'
using System;using System.Diagnostics;using System.Runtime.InteropServices;using System.Security;
public class Q2{
 [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int a,bool b,int c);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern bool OpenProcessToken(IntPtr h,uint u,ref IntPtr t);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern bool GetTokenInformation(IntPtr t,int i,byte[] b,int len,ref int r);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 public static string Get(int pid){
   IntPtr p=OpenProcess(0x0400,false,pid); if(p==IntPtr.Zero) return pid+": openproc fail";
   IntPtr t=IntPtr.Zero; if(!OpenProcessToken(p,8,ref t)) return pid+": opentoken fail";
   byte[] buf=new byte[512]; int r=0;
   if(!GetTokenInformation(t,29,buf,buf.Length,ref r)){CloseHandle(p);CloseHandle(t);return pid+": tmi fail";}
   // TOKEN_MANDATORY_LABEL = { IntPtr Sid; DWORD Attributes; }
   long sidPtr = RuntimeInformation.Is64BitProcess ? BitConverter.ToInt64(buf,0) : BitConverter.ToInt32(buf,0);
   byte[] sid = Marshal.CopySidFromNative((IntPtr)sidPtr);
   // parse RID = last DWORD of SID byte array
   string name = MapRid(sid, sidPtr);
   CloseHandle(p); CloseHandle(t);
   return pid+": IL=" + name;
 }
 static byte[] CopySidFromNative(IntPtr h){ int len=0; byte[] tmp=new byte[256];
   // read length of SID: first DWORD
   int sidLen = BitConverter.ToInt32(new byte[4],0);
   byte[] b=new byte[256];
   // read the native bytes directly
   for(int i=0;i<256;i++){ int v = Marshal.ReadInt8(h,(int)i); b[i]=(byte)v; }
   int realLen = b[0]*256*256*256 + b[1]*256*256 + b[2]*256 + b[3];
   if(realLen<=0 || realLen>256) return b;
   Array.Resize(ref b, realLen);
   return b;
 }
 static string MapRid(byte[] sid, IntPtr h){
   // For integrity SIDs (S-1-16-...), the RID is at offset: SubAuthorityCount-1
   if(sid.Length<8) return "unknown";
   int subCnt = BitConverter.ToInt32(sid,4);
   if(subCnt<1) return "unknown";
   int ridOff = 8 + 4*(subCnt-1);
   if(ridOff+4>sid.Length) return "unknown";
   uint rid = (uint)(sid[ridOff]*256*256*256 + (sid[ridOff+1])*256*256 + (sid[ridOff+2])*256 + sid[ridOff+3]);
   switch((int)rid){ case 0: return "Untrusted"; case 1024: return "Low"; case 2048: return "Medium"; case 3072: return "High"; case 4096: return "System"; default: return "RID="+rid; }
 }
}
'@
foreach($p in (Get-Process acad -ErrorAction SilentlyContinue)){
  "  " + [N2.ILQ]::Q2::Get($p.Id)
}
