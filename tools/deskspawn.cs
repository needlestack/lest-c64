// deskspawn.exe <desktop> <exe> [args...] -- run <exe> on a separate, never-displayed desktop
// (created if need be), wait for it, and exit with its exit code. A window on another desktop can
// never take this desktop's focus or its keyboard. The child gets this process's stdout/stderr, and
// it is this process's child, so "taskkill /T" on this process takes it too.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Linq;

static class DeskSpawn {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateDesktop(string name, IntPtr dev, IntPtr mode, int flags, uint access, IntPtr sa);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcess(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
    uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);

  static string Quote(string a) {
    return a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0 ? a : "\"" + a.Replace("\"", "\\\"") + "\"";
  }

  static int Main(string[] argv) {
    if (argv.Length < 2) { Console.Error.WriteLine("usage: deskspawn <desktop> <exe> [args...]"); return 2; }
    const uint GENERIC_ALL = 0x10000000;
    // left open on purpose: the desktop lives while a handle or a process on it does
    IntPtr d = CreateDesktop(argv[0], IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
    if (d == IntPtr.Zero) { Console.Error.WriteLine("deskspawn: CreateDesktop failed: " + Marshal.GetLastWin32Error()); return 1; }
    var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.lpDesktop = argv[0];
    si.dwFlags = 0x100;                                   // STARTF_USESTDHANDLES: ours, inherited
    si.hStdInput = GetStdHandle(-10); si.hStdOutput = GetStdHandle(-11); si.hStdError = GetStdHandle(-12);
    var cmd = new StringBuilder(string.Join(" ", argv.Skip(1).Select(Quote)));
    PROCESS_INFORMATION pi;
    if (!CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi)) {
      Console.Error.WriteLine("deskspawn: CreateProcess failed: " + Marshal.GetLastWin32Error()); return 1;
    }
    CloseHandle(pi.hThread);
    WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
    uint code; GetExitCodeProcess(pi.hProcess, out code);
    CloseHandle(pi.hProcess);
    return (int)code;
  }
}
