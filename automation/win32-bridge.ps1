$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ViolettaWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HARDWAREINPUT {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    private const uint INPUT_MOUSE = 0;
    private const uint MOUSEEVENTF_MOVE = 0x0001;
    private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    private const uint MOUSEEVENTF_LEFTUP = 0x0004;
    private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    private const int SM_XVIRTUALSCREEN = 76;
    private const int SM_YVIRTUALSCREEN = 77;
    private const int SM_CXVIRTUALSCREEN = 78;
    private const int SM_CYVIRTUALSCREEN = 79;
    private const uint DESKTOP_SWITCHDESKTOP = 0x0100;

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int vKey);

    public static void InitDpi() {
        try {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch { }
        }
    }

    public static int InputStructSize() {
        return Marshal.SizeOf(typeof(INPUT));
    }

    public static bool IsDesktopLocked() {
        IntPtr desk = OpenInputDesktop(0, false, DESKTOP_SWITCHDESKTOP);
        if (desk == IntPtr.Zero) return true;
        CloseDesktop(desk);
        return false;
    }

    public static bool IsKeyDown(int vk) {
        if (vk <= 0) return false;
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    public static int[] GetVirtualScreen() {
        return new int[] {
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN)
        };
    }

    public static Dictionary<string, object> InspectWindow(string titleSubstr, string procSubstr, int emergencyVk) {
        var vs = GetVirtualScreen();
        var result = new Dictionary<string, object>();
        result["virtualScreen"] = new Dictionary<string, object> {
            { "left", vs[0] }, { "top", vs[1] }, { "width", vs[2] }, { "height", vs[3] }
        };
        result["desktopLocked"] = IsDesktopLocked();
        result["emergencyKeyPressed"] = IsKeyDown(emergencyVk);
        result["found"] = false;
        result["foreground"] = false;
        result["minimized"] = false;

        IntPtr fg = GetForegroundWindow();
        IntPtr matched = IntPtr.Zero;
        string matchedTitle = "";
        string matchedProc = "";
        bool matchedFg = false;
        var procCache = new Dictionary<uint, string>();

        Func<IntPtr, bool> checkWindow = (hWnd) => {
            if (hWnd == IntPtr.Zero || !IsWindowVisible(hWnd)) return false;
            int len = GetWindowTextLength(hWnd);
            string title = "";
            if (len > 0) {
                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                title = sb.ToString();
            }
            bool titleMatch = !string.IsNullOrEmpty(titleSubstr) &&
                title.IndexOf(titleSubstr, StringComparison.OrdinalIgnoreCase) >= 0;
            string procName = "";
            bool procMatch = false;
            if (!titleMatch && !string.IsNullOrEmpty(procSubstr)) {
                try {
                    uint pid;
                    GetWindowThreadProcessId(hWnd, out pid);
                    if (pid != 0) {
                        if (!procCache.TryGetValue(pid, out procName)) {
                            procName = Process.GetProcessById((int)pid).ProcessName;
                            procCache[pid] = procName;
                        }
                        procMatch = procName.IndexOf(procSubstr, StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                } catch { }
            }
            if (!titleMatch && !procMatch) return false;
            matched = hWnd;
            matchedTitle = title;
            matchedProc = procName;
            matchedFg = (hWnd == fg);
            return true;
        };

        // Fast path: check foreground window first (< 1ms when game is focused).
        if (!checkWindow(fg)) {
            EnumWindows((hWnd, lParam) => {
                if (hWnd == fg) return true;
                return !checkWindow(hWnd);
            }, IntPtr.Zero);
        }

        if (matched != IntPtr.Zero) {
            result["found"] = true;
            result["hwnd"] = matched.ToInt64();
            result["title"] = matchedTitle;
            result["processName"] = matchedProc;
            result["foreground"] = matchedFg;
            result["minimized"] = IsIconic(matched);
            RECT cr;
            POINT origin = new POINT { X = 0, Y = 0 };
            if (GetClientRect(matched, out cr) && ClientToScreen(matched, ref origin)) {
                int w = cr.Right - cr.Left;
                int h = cr.Bottom - cr.Top;
                if (w > 0 && h > 0) {
                    result["clientRect"] = new Dictionary<string, object> {
                        { "left", origin.X }, { "top", origin.Y }, { "width", w }, { "height", h }
                    };
                }
            }
        }
        return result;
    }

    public static Dictionary<string, object> ClickAt(int x, int y, int holdMs, int emergencyVk) {
        var res = new Dictionary<string, object>();
        if (IsKeyDown(emergencyVk)) {
            res["ok"] = false;
            res["reason"] = "emergency-key-pressed";
            return res;
        }
        if (IsDesktopLocked()) {
            res["ok"] = false;
            res["reason"] = "desktop-locked";
            return res;
        }
        var vs = GetVirtualScreen();
        int vx = vs[0], vy = vs[1], vw = Math.Max(1, vs[2]), vh = Math.Max(1, vs[3]);
        int cx = Math.Max(vx, Math.Min(vx + vw - 1, x));
        int cy = Math.Max(vy, Math.Min(vy + vh - 1, y));
        int dx = (int)Math.Round(((double)(cx - vx) * 65535.0) / Math.Max(1, vw - 1));
        int dy = (int)Math.Round(((double)(cy - vy) * 65535.0) / Math.Max(1, vh - 1));

        int cb = Marshal.SizeOf(typeof(INPUT));
        var move = new INPUT[1];
        move[0].type = INPUT_MOUSE;
        move[0].U.mi.dx = dx;
        move[0].U.mi.dy = dy;
        move[0].U.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;

        uint sentMove = SendInput(1, move, cb);
        if (sentMove != 1) {
            res["ok"] = false;
            res["reason"] = "sendinput-move-failed";
            res["win32Error"] = Marshal.GetLastWin32Error();
            return res;
        }
        if (holdMs > 0) Thread.Sleep(Math.Min(holdMs, 50));

        var down = new INPUT[1];
        down[0].type = INPUT_MOUSE;
        down[0].U.mi.dx = dx;
        down[0].U.mi.dy = dy;
        down[0].U.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
        uint sentDown = SendInput(1, down, cb);

        if (holdMs > 0) Thread.Sleep(Math.Min(holdMs, 80));

        var up = new INPUT[1];
        up[0].type = INPUT_MOUSE;
        up[0].U.mi.dx = dx;
        up[0].U.mi.dy = dy;
        up[0].U.mi.dwFlags = MOUSEEVENTF_LEFTUP;
        uint sentUp = SendInput(1, up, cb);

        res["ok"] = (sentDown == 1 && sentUp == 1);
        res["x"] = cx;
        res["y"] = cy;
        if (!(bool)res["ok"]) {
            res["reason"] = "sendinput-click-failed";
            res["win32Error"] = Marshal.GetLastWin32Error();
        }
        return res;
    }

    public static string CaptureRgbaBase64(int left, int top, int width, int height, int outW, int outH) {
        if (width <= 0 || height <= 0 || outW <= 0 || outH <= 0) return "";
        using (var src = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
            using (var g = Graphics.FromImage(src)) {
                g.CopyFromScreen(left, top, 0, 0, new Size(width, height), CopyPixelOperation.SourceCopy);
            }
            using (var dst = new Bitmap(outW, outH, PixelFormat.Format32bppArgb)) {
                using (var g2 = Graphics.FromImage(dst)) {
                    g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
                    g2.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Half;
                    g2.DrawImage(src, new Rectangle(0, 0, outW, outH), new Rectangle(0, 0, width, height), GraphicsUnit.Pixel);
                }
                var bd = dst.LockBits(new Rectangle(0, 0, outW, outH), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try {
                    int total = outW * outH * 4;
                    byte[] raw = new byte[total];
                    Marshal.Copy(bd.Scan0, raw, 0, total);
                    for (int i = 0; i < total; i += 4) {
                        byte b = raw[i];
                        raw[i] = raw[i + 2];
                        raw[i + 2] = b;
                        raw[i + 3] = 255;
                    }
                    return Convert.ToBase64String(raw);
                } finally {
                    dst.UnlockBits(bd);
                }
            }
        }
    }
}
"@
[ViolettaWin32]::InitDpi()
$ready = @{ ready = $true; inputStructSize = [ViolettaWin32]::InputStructSize() } | ConvertTo-Json -Compress
[Console]::Out.WriteLine($ready)
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    try {
        $cmd = $line | ConvertFrom-Json
        $op = [string]$cmd.op
        if ($op -eq 'ping') {
            $out = @{ id = $cmd.id; ok = $true; inputStructSize = [ViolettaWin32]::InputStructSize() }
        } elseif ($op -eq 'inspect') {
            $vk = if ($null -ne $cmd.emergencyVk) { [int]$cmd.emergencyVk } else { 0x13 }
            $state = [ViolettaWin32]::InspectWindow([string]$cmd.windowTitle, [string]$cmd.processName, $vk)
            $out = @{ id = $cmd.id; ok = $true; state = $state }
        } elseif ($op -eq 'click') {
            $holdMs = if ($null -ne $cmd.holdMs) { [int]$cmd.holdMs } else { 15 }
            $vk = if ($null -ne $cmd.emergencyVk) { [int]$cmd.emergencyVk } else { 0x13 }
            $res = [ViolettaWin32]::ClickAt([int]$cmd.x, [int]$cmd.y, $holdMs, $vk)
            $out = @{ id = $cmd.id; ok = [bool]$res.ok; result = $res }
        } elseif ($op -eq 'capture') {
            $b64 = [ViolettaWin32]::CaptureRgbaBase64([int]$cmd.left, [int]$cmd.top, [int]$cmd.width, [int]$cmd.height, [int]$cmd.outW, [int]$cmd.outH)
            $out = @{ id = $cmd.id; ok = ($b64.Length -gt 0); width = [int]$cmd.outW; height = [int]$cmd.outH; rgbaBase64 = $b64 }
        } elseif ($op -eq 'quit') {
            $out = @{ id = $cmd.id; ok = $true }
            [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 6))
            [Console]::Out.Flush()
            break
        } else {
            $out = @{ id = $cmd.id; ok = $false; reason = 'unknown-op' }
        }
        [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 6))
        [Console]::Out.Flush()
    } catch {
        $err = @{ id = $cmd.id; ok = $false; reason = 'bridge-exception'; error = $_.Exception.Message }
        [Console]::Out.WriteLine(($err | ConvertTo-Json -Compress -Depth 4))
        [Console]::Out.Flush()
    }
}
