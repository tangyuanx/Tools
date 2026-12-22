# 三级包

Windows 10/11 x64 桌面工具，集成命令定向、日志采集、时间换算、进制转换和校验与编码。界面采用云灰背景与暖橙高亮，支持浅色与深色主题。拖动标题栏工具标签可调整顺序，按 `Ctrl+K` 可搜索并切换工具。切换工作区会保留编辑状态与正在运行的任务。

下载 **Tools-Workbench-版本号-Windows-x64-Setup.exe**，安装后启动「三级包」。安装包见 [GitHub Releases](https://github.com/tangyuanx/Tools/releases/latest)。

使用 v0.2.3 或更早版本的用户需要手动升级一次。从 v0.2.4 起，Windows 安装版会自动提醒后续更新。

Windows 安装版会在后台检查更新。发现新版本时，版本号下方会显示更新摘要。可立即下载、稍后提醒（24 小时）或跳过此版本，也可随时点击标题栏版本号查看详情和手动检查。下载期间可以收起或取消。下载并校验完成后，可继续工作，或选择「重启安装」并按提示保存文件、结束发送和采集任务。

## 命令定向

从文件与场景目录打开 UTF-8 TXT 文件。窄窗口可点击纸面右上角的文件名展开目录。按住底部「选择目标」拖到目标输入区，松开绑定。定位到命令或选中多条命令后，点击行号处的纸飞机或 Send，也可按 `Ctrl+Enter`。单轮投递完成后会定位到下一条有效命令。

编辑会自动保存，按 `Ctrl+S` 可立即保存，按 `Ctrl+F` 可在文档内查找。Send 旁的下拉菜单提供循环开关、定时发送和发送设置。多目标定时任务支持分组，可通过「从文件勾选」或「去编辑区框选」添加命令。

自研 Terminal v0.2.7 及以上支持通过[后台投递协议](docs/terminal-delivery-protocol.md)授权当前连接实例。Terminal 版本未提供该能力时，可勾选「自研 Terminal 使用前台兼容模式」后重新拖选，并手动切回已绑定的输入区。定时任务在到点后 60 秒内可以开始第一条，过期会提示且不会补发。

## 日志采集

在 MobaXterm 的 Settings → Configuration → Terminal 开启会话日志，配置保存目录，并重新连接会话。在三级包拖选 MobaXterm 会话，确认准备就绪后开始采集，最后点击「停止并保存」。采集期间可查看日志行数、大小和时长，切换工具后采集会在后台继续。归档按今天、昨天和更早分组。单击名称复制文件名，双击名称、按 F2 或点击铅笔可重命名。按 Enter 或移开输入焦点保存，按 Esc 取消。右键名称可打开日志所在目录或复制绝对路径。采集从当前日志末尾开始，边界与校验由原采集引擎处理。

三级包沿用 v0.2.8 的应用数据目录 `%APPDATA%\工具工作台`，保留命令文件列表、定时任务、窗口设置、日志保存目录与更新记录。窗口绑定需在打开目标应用后重新拖选，定时任务需手动启动。

## 离线实用工具

- **时间换算**支持日期时间与 Unix 时间戳互转。
- **进制转换**联动二进制、八进制、十进制、十六进制和 ASCII，支持 `BigInt`、补码、位翻转与逐字节转换。
- **校验与编码**支持 SHA-256、SHA-1、Base64 和 UTF-8 Hex。
- **二进制查看**以只读方式按需读取本地文件，支持偏移跳转、Hex / ASCII 查找、大小端检视和送入进制转换。

## 开发与构建

Windows x64 环境需要 Node.js 24、Python 3.12 和 Git。应用在 Windows 上验证与构建。Windows 安装包包含 Python 采集运行时。

    npm ci
    py -3.12 -m pip install -r collector/requirements-build.txt
    npm test
    $env:PYTHONPATH = 'collector'
    py -3.12 -m unittest discover -s collector/tests -v
    npm start
    npm run test:suite
    npm run build:win

设置 TOOLS_PYTHON 可指定开发和构建所用的 Python 可执行文件。构建输出到 artifacts 目录。GitHub Actions 先测试，再安装并启动实际安装包，最后发布与版本号对应的 Release。

命令定向基于 [cmd_send v0.1.27](https://github.com/tangyuanx/cmd_send/tree/7abb019680e9a4edb40d9204b203b8c489dcb0a0)。会话绑定和字节采集基于 [Log_Collector v0.1.11](https://github.com/tangyuanx/Log_Collector/tree/2fe1495380d650a857565a1159c982501fc1042a)。三级包统一管理窗口与更新。
