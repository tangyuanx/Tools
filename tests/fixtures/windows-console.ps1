$ErrorActionPreference = 'Stop'
try {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
public static class ConsoleFixture {
    [StructLayout(LayoutKind.Sequential)]
    private struct ConsoleOptions {
        public int Mode;
        public int UseShowWindow;
        public ushort ShowWindow;
    }
    // INPUT_RECORD and its KEY_EVENT_RECORD union member, using the wide API.
    [StructLayout(LayoutKind.Explicit, Size = 20)]
    private struct InputRecord {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(4)] public int Down;
        [FieldOffset(10)] public ushort VirtualKey;
        [FieldOffset(12)] public ushort ScanCode;
        [FieldOffset(14)] public ushort Character;
    }
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool AllocConsole();
    [DllImport("kernel32.dll")] private static extern int AllocConsoleWithOptions(ref ConsoleOptions options, out int result);
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint GetConsoleProcessList([Out] uint[] processes, uint capacity);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetConsoleMode(IntPtr handle, uint mode);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetNumberOfConsoleInputEvents(IntPtr handle, out uint count);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool ReadConsoleInputW(IntPtr handle, out InputRecord record, uint length, out uint read);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
    public static IntPtr CreateConsoleInput(uint fixturePid) {
        if (!FreeConsole()) throw new Win32Exception();
        try {
            var options = new ConsoleOptions { Mode = 1, UseShowWindow = 1, ShowWindow = 1 };
            int result;
            Marshal.ThrowExceptionForHR(AllocConsoleWithOptions(ref options, out result));
            if (result != 1) throw new InvalidOperationException("Expected a new console window.");
        } catch (EntryPointNotFoundException) {
            if (!AllocConsole()) throw new Win32Exception();
        }
        uint[] clients = new uint[2];
        if (GetConsoleProcessList(clients, (uint)clients.Length) != 1 || clients[0] != fixturePid)
            throw new InvalidOperationException("The input console must belong exclusively to the fixture.");
        // Open the new console's buffer explicitly because the launcher redirected stdin.
        IntPtr handle = CreateFile("CONIN$", 0xc0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (handle == new IntPtr(-1)) throw new Win32Exception();
        // Enable extended console flags and disable Quick Edit for the fixture.
        if (!SetConsoleMode(handle, 0x80)) throw new Win32Exception();
        return handle;
    }
    public static void Poll(IntPtr handle, string output) {
        uint count;
        if (!GetNumberOfConsoleInputEvents(handle, out count)) throw new Win32Exception();
        for (uint i = 0; i < count; i++) {
            InputRecord record;
            uint read;
            if (!ReadConsoleInputW(handle, out record, 1, out read)) throw new Win32Exception();
            if (read == 1 && record.Type == 1 && record.Down != 0) {
                File.AppendAllText(output, String.Format("[{0},{1},{2}]\n", record.Character, record.VirtualKey, record.ScanCode));
            }
        }
    }
}
'@
    if ($env:GITHUB_ACTIONS -eq 'true') {
        # The hosted runner may delegate new consoles to Windows Terminal. Select
        # Console Host during fixture allocation only and restore the runner's values.
        $startup = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Console\%%Startup')
        $backup = @{}
        try {
            foreach ($name in @('DelegationConsole', 'DelegationTerminal')) {
                if ($startup.GetValueNames() -contains $name) {
                    $backup[$name] = @{
                        Value = $startup.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                        Kind = $startup.GetValueKind($name)
                    }
                } else {
                    $backup[$name] = $null
                }
                $startup.SetValue($name, '{B23D10C0-E52E-411E-9D5B-C09FDF709C7D}', [Microsoft.Win32.RegistryValueKind]::String)
            }
            $inputHandle = [ConsoleFixture]::CreateConsoleInput([uint32]$PID)
        } finally {
            foreach ($name in $backup.Keys) {
                if ($null -eq $backup[$name]) { $startup.DeleteValue($name, $false) }
                else { $startup.SetValue($name, $backup[$name].Value, $backup[$name].Kind) }
            }
            $startup.Dispose()
        }
    } else {
        $inputHandle = [ConsoleFixture]::CreateConsoleInput([uint32]$PID)
    }
    $consoleWindow = [ConsoleFixture]::GetConsoleWindow()
    if ($consoleWindow -eq [IntPtr]::Zero) { throw 'The fixture did not get a console HWND.' }
    [ConsoleFixture]::ShowWindow($consoleWindow, 5) | Out-Null
    [Console]::Title = 'Tools Workbench console regression fixture'
    $readyTemp = $env:TOOLS_CONSOLE_READY + '.tmp'
    $ready = @{ handle = $consoleWindow.ToInt64().ToString(); pid = $PID } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($readyTemp, $ready)
    [IO.File]::Move($readyTemp, $env:TOOLS_CONSOLE_READY)
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while ([DateTime]::UtcNow -lt $deadline) {
        [ConsoleFixture]::Poll($inputHandle, $env:TOOLS_CONSOLE_RECORDS)
        Start-Sleep -Milliseconds 20
    }
} catch {
    [IO.File]::WriteAllText($env:TOOLS_CONSOLE_ERROR, $_.ToString())
    exit 1
}
