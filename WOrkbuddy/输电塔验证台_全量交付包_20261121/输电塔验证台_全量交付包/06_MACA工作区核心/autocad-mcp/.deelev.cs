
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class DeElev
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO
    {
        public int cb;
        public IntPtr lpReserved, lpDesktop, lpHeap, hInput, hOutput, hError, saAttribute;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hEvent;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }
    [DllImport("wtsapi32.dll", SetLastError = true)]
    public static extern bool WTSQueryUserToken(uint SessionId, out IntPtr Token);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool CreateProcessWithTokenW(IntPtr hToken, uint dwLogonFlags, IntPtr lpApplicationName, string lpCommandLine, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll")]
    public static extern bool CloseHandle(IntPtr hObject);

    public static int Main(string[] args)
    {
        int session = int.Parse(args[0]);
        string cmd = args[1];
        int waitMs = args.Length > 2 ? int.Parse(args[2]) : 100000;
        IntPtr tok;
        if (!WTSQueryUserToken((uint)session, out tok))
        {
            Console.WriteLine("WTSQueryUserToken FAILED err=" + Marshal.GetLastWin32Error());
            return 1;
        }
        STARTUPINFO si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        PROCESS_INFORMATION pi;
        if (!CreateProcessWithTokenW(tok, 0, IntPtr.Zero, cmd, 0, IntPtr.Zero, null, ref si, out pi))
        {
            Console.WriteLine("CreateProcessWithTokenW FAILED err=" + Marshal.GetLastWin32Error());
            CloseHandle(tok);
            return 2;
        }
        Console.WriteLine("spawned pid=" + pi.dwProcessId + " session=" + session);
        Thread.Sleep(waitMs);
        CloseHandle(tok);
        return 0;
    }
}
