# Поднимает окно мастерской на передний план — без новой вкладки.
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FocusStudio {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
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
}
"@
$h = [FocusStudio]::Find("СтройКрой")
if ($h -ne [IntPtr]::Zero) {
  [void][FocusStudio]::ShowWindow($h, 9)
  [void][FocusStudio]::SetForegroundWindow($h)
}
