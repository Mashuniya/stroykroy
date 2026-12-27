# Поднимает окно редактора на передний план (через AttachThreadInput — иначе Windows не даёт).
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class FocusEditor2 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  public static IntPtr Find(string part) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (IsWindowVisible(h)) {
        var t = new StringBuilder(512);
        GetWindowText(h, t, 512);
        if (t.ToString().Contains(part)) { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void Raise(IntPtr target) {
    uint pid1, pid2;
    IntPtr fg = GetForegroundWindow();
    uint t1 = GetWindowThreadProcessId(fg, out pid1);
    uint t2 = GetWindowThreadProcessId(target, out pid2);
    AttachThreadInput(t1, t2, true);
    ShowWindow(target, 9);
    BringWindowToTop(target);
    SetForegroundWindow(target);
    AttachThreadInput(t1, t2, false);
  }
}
"@
$h = [FocusEditor2]::Find("Visual Studio Code")
if ($h -ne [IntPtr]::Zero) { [FocusEditor2]::Raise($h) }
