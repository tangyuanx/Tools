$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase
# Some providers retain/reuse tab peers after removal. RuntimeId alone is not
# a lifetime token: invalidate the binding when its item/container is removed.
# The C# callback runs on UIA's worker thread, without a PowerShell runspace.
Add-Type -ReferencedAssemblies UIAutomationClient,UIAutomationTypes -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Windows.Automation;
public sealed class CmdSessionLifetime : IDisposable {
    private readonly AutomationElement root;
    private readonly StructureChangedEventHandler handler;
    private readonly HashSet<string> items = new HashSet<string>();
    private readonly HashSet<string> containers = new HashSet<string>();
    private volatile bool valid = true;
    private static string Key(int[] id) { return String.Join(":", id); }
    public bool IsValid { get { return valid; } }
    public CmdSessionLifetime(AutomationElement root, AutomationElement[] tabs) {
        this.root = root;
        foreach (AutomationElement tab in tabs) {
            items.Add(Key(tab.GetRuntimeId()));
            SelectionItemPattern pattern = (SelectionItemPattern)tab.GetCurrentPattern(SelectionItemPattern.Pattern);
            AutomationElement container = pattern.Current.SelectionContainer;
            if (container != null) containers.Add(Key(container.GetRuntimeId()));
        }
        handler = delegate(object sender, StructureChangedEventArgs args) {
            try {
                string changed = Key(args.GetRuntimeId());
                AutomationElement element = sender as AutomationElement;
                string owner = element == null ? "" : Key(element.GetRuntimeId());
                if ((args.StructureChangeType == StructureChangeType.ChildRemoved && (items.Contains(changed) || containers.Contains(changed))) ||
                    ((args.StructureChangeType == StructureChangeType.ChildrenInvalidated || args.StructureChangeType == StructureChangeType.ChildrenBulkRemoved) && containers.Contains(owner))) valid = false;
            } catch { valid = false; }
        };
        Automation.AddStructureChangedEventHandler(root, TreeScope.Subtree, handler);
    }
    public void Dispose() { Automation.RemoveStructureChangedEventHandler(root, handler); }
}
'@
$targets = @{}
function Runtime-Key($element) { return ($element.GetRuntimeId() -join ':') }
function Throw-InputWait($message) {
    $exception = [System.InvalidOperationException]::new($message)
    $exception.Data['terminalCode'] = 'UIA_WAIT'
    throw $exception
}
function In-Root($element, $rootRuntime) {
    for ($depth = 0; $null -ne $element -and $depth -lt 48; $depth++) {
        if ((Runtime-Key $element) -eq $rootRuntime) { return $true }
        $element = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($element)
    }
    return $false
}
function Checked-Session($targetId, $select = $false) {
    if (-not $targets.ContainsKey($targetId)) { throw '目标输入区已失效，请重新绑定' }
    $target = $targets[$targetId]
    if ($null -ne $target.lifetime -and -not $target.lifetime.IsValid) { throw '绑定的会话已关闭或被替换，请重新绑定' }
    if ($null -ne $target.root -and (($target.root.Current.ProcessId -ne $target.hostProcessId) -or (Runtime-Key $target.root) -ne $target.rootRuntime)) { throw '目标会话窗口已关闭或被替换，请重新绑定' }
    foreach ($tab in $target.tabs) {
        if ($tab.element.Current.ProcessId -ne $tab.processId -or (Runtime-Key $tab.element) -ne $tab.runtime -or -not $tab.element.Current.IsEnabled -or -not (In-Root $tab.element $target.rootRuntime)) { throw '绑定的会话已关闭或被替换，请重新绑定' }
        $pattern = $null
        if (-not $tab.element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) { throw '无法验证绑定的会话，请重新绑定' }
        if (-not $pattern.Current.IsSelected -and $select) { $pattern.Select() }
        if (-not $pattern.Current.IsSelected) { Throw-InputWait '会话已切换，已停止投递' }
    }
    return $target
}
function Session-Tabs($root) {
    if ($null -eq $root) { return }
    $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
    $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($item in $items) {
        $pattern = $null
        if ($item.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern) -and $pattern.Current.IsSelected) {
            @{ element = $item; runtime = (Runtime-Key $item); processId = $item.Current.ProcessId; name = $item.Current.Name }
        }
    }
}
function Checked-Element($targetId) {
    if (-not $targets.ContainsKey($targetId)) { throw '目标输入区已失效，请重新绑定' }
    $target = $targets[$targetId]
    $current = $target.element.Current
    if ($current.ProcessId -ne $target.processId -or -not $current.IsEnabled -or (Runtime-Key $target.element) -ne $target.runtime) {
        throw '目标输入区已关闭或不可输入，请重新绑定'
    }
    if ($current.IsOffscreen) { Throw-InputWait '目标输入区当前不可见' }
    if ($null -ne $target.screen) {
        $screen = $target.screen.Current
        $value = $target.element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if ($screen.IsOffscreen) { Throw-InputWait '目标输入区当前不可见' }
        if (-not $screen.IsEnabled -or $screen.ClassName -ne 'xterm-screen' -or
            (Runtime-Key $target.screen) -ne $target.screenRuntime -or -not (In-Root $target.element $target.screenRuntime) -or
            $current.ClassName -ne 'xterm-helper-textarea' -or -not $current.IsKeyboardFocusable -or $value.Current.IsReadOnly) {
            throw '绑定的终端输入区已失效，请重新绑定'
        }
    }
    return $target.element
}
# Initialize UIA and the JSON serializer before the first drop, without
# inspecting an application window, its selected tab, or the pointer.
try { $null = [System.Windows.Automation.AutomationElement]::RootElement } catch { }
[Console]::WriteLine((@{ type = 'ready' } | ConvertTo-Json -Compress))
while ($null -ne ($line = [Console]::ReadLine())) {
    $request = $null
    try {
        $request = $line | ConvertFrom-Json
        $errorCode = 'UIA_UNAVAILABLE'
        $result = $null
        switch ($request.method) {
            'pick' {
                $position = [System.Windows.Point]::new([double]$request.x, [double]$request.y)
                $element = [System.Windows.Automation.AutomationElement]::FromPoint($position)
                $root = $null
                if ($request.window) { $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new([long]$request.window)) }
                $tabs = @(Session-Tabs $root)
                # A cold WebView2 may expose just the containing pane on its first hit.
                if ($request.terminalWebView) { $element = [System.Windows.Automation.AutomationElement]::FromPoint($position) }
                $found = $null
                $screen = $null
                for ($depth = 0; $null -ne $element -and $depth -lt 24; $depth++) {
                    $current = $element.Current
                    if ($current.ProcessId -ne [int]$request.processId) { break }
                    if ($depth -eq 0 -and $current.ControlType.ProgrammaticName -match '\.(Button|CheckBox|RadioButton|MenuItem|ScrollBar|Slider|TabItem|Hyperlink)$') {
                        $errorCode = 'UIA_REJECTED'
                        throw '此区域不是文本输入区，请选择实际文本框或终端输入区'
                    }
                    if ($request.terminalWebView) {
                        # The WebView document accepts UIA focus but does not forward keys to xterm.
                        if ($current.ClassName -eq 'xterm-screen') {
                            $screen = $element
                            $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'xterm-helper-textarea')
                            $inputs = $screen.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
                            if ($inputs.Count -eq 1 -and $inputs[0].Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and $inputs[0].Current.IsKeyboardFocusable) { $found = $inputs[0] }
                            break
                        }
                        $element = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($element)
                        continue
                    }
                    $textPattern = $null
                    $hasText = $element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$textPattern)
                    $isEdit = $current.ControlType -eq [System.Windows.Automation.ControlType]::Edit
                    if ($current.IsEnabled -and $current.IsKeyboardFocusable -and ($isEdit -or $hasText)) {
                        $valuePattern = $null
                        $hasValue = $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)
                        if ($isEdit -and $hasValue -and $valuePattern.Current.IsReadOnly) { $errorCode = 'UIA_REJECTED'; throw '此输入区为只读，不能绑定' }
                        $found = $element
                        break
                    }
                    $element = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($element)
                }
                if ($request.terminalWebView -and ($null -eq $found -or $tabs.Count -ne 1 -or -not (In-Root $screen (Runtime-Key $root)))) {
                    $errorCode = 'UIA_REJECTED'
                    throw '请拖到可确认页签的 Terminal 终端正文区域'
                }
                if ($null -eq $found -and $tabs.Count -eq 0) { $result = @{ supported = $false }; break }
                $targetId = [guid]::NewGuid().ToString()
                $runtime = if ($null -ne $found) { Runtime-Key $found } else { '' }
                $rootRuntime = if ($null -ne $root) { Runtime-Key $root } else { '' }
                $lifetime = $null
                if ($tabs.Count -gt 0) { $lifetime = [CmdSessionLifetime]::new($root, [System.Windows.Automation.AutomationElement[]]@($tabs | ForEach-Object { $_.element })) }
                $screenRuntime = if ($null -ne $screen) { Runtime-Key $screen }
                $targets[$targetId] = @{ element = $found; processId = [int]$request.processId; runtime = $runtime; root = $root; rootRuntime = $rootRuntime; hostProcessId = [int]$request.hostProcessId; tabs = $tabs; lifetime = $lifetime; screen = $screen; screenRuntime = $screenRuntime }
                $detail = if ($null -ne $found) { $found.Current.LocalizedControlType } else { '会话输入区' }
                $result = @{ targetId = $targetId; detail = $detail; sessionBound = ($tabs.Count -gt 0); sessionName = (($tabs | ForEach-Object { $_.name }) -join ' / '); requiresNativeFocus = ($null -eq $found) }
            }
            'focus' {
                $screen = $targets[$request.targetId].screen
                $target = Checked-Session $request.targetId ($null -eq $screen)
                if ($null -ne $screen) {
                    if ($null -eq $request.x -or $null -eq $request.y) { throw '无法定位所选终端输入区，请重新绑定' }
                    $hit = [System.Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($request.x, $request.y))
                    if (-not (In-Root $hit $target.screenRuntime)) { throw '所选位置已不属于绑定的终端输入区，请重新绑定' }
                }
                if ($null -ne $target.element) { $element = Checked-Element $request.targetId; $element.SetFocus() }
                $result = $true
            }
            'drop' {
                if ($targets.ContainsKey($request.targetId)) {
                    if ($null -ne $targets[$request.targetId].lifetime) { $targets[$request.targetId].lifetime.Dispose() }
                    $targets.Remove($request.targetId)
                }
                $result = @{ dropped = $true }
            }
            'commit' {
                $target = Checked-Session $request.targetId
                if ($null -ne $target.element) { $null = Checked-Element $request.targetId }

                $result = $true
            }
            'verify' {
                $target = Checked-Session $request.targetId
                if ($null -eq $target.element) { $result = $true; break }
                $element = Checked-Element $request.targetId
                $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
                if ($null -eq $focused -or (Runtime-Key $focused) -ne (Runtime-Key $element)) { Throw-InputWait '目标输入区的焦点已改变，已停止投递' }
                $result = $true
            }
            default { throw '未知的控件请求' }
        }
        $response = @{ id = $request.id; ok = $true; value = $result }
    } catch {
        $code = if ($_.Exception.Data['terminalCode']) { $_.Exception.Data['terminalCode'] } else { $errorCode }
        $response = @{ id = $request.id; ok = $false; error = $_.Exception.Message; code = $code }
    }
    [Console]::WriteLine(($response | ConvertTo-Json -Compress -Depth 5))
}


