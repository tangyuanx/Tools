# 工具工作台

Windows 10/11 x64 桌面工具，集成命令定向、日志采集、时间换算、进制转换和校验与编码。界面采用 Loop 的黑白风格，支持浅色与深色主题，适合窄窗口并排使用。拖动左栏图标可调整顺序，按 `Ctrl+K` 可搜索并切换工具。切换工作区会保留编辑状态与正在运行的任务。

下载 **Tools-Workbench-版本号-Windows-x64-Setup.exe**，安装后启动「工具工作台」。安装包见 [GitHub Releases](https://github.com/tangyuanx/Tools/releases/latest)。

使用 v0.2.3 或更早版本的用户需要手动升级一次。从 v0.2.4 起，Windows 安装版会自动提醒后续更新。

Windows 安装版会在后台检查更新。发现新版本时，右下角会显示版本和更新摘要。可立即下载、稍后提醒（24 小时）或跳过此版本，也可随时点击右上角版本号查看详情和手动检查。下载期间可以收起或取消。下载并校验完成后，可继续工作，或选择「重启安装」并按提示保存文件、结束发送和采集任务。

## 命令定向

从顶部文件菜单打开 UTF-8 TXT 文件，按住左下角「目标」准星拖到要发送的输入区，松开绑定。选择当前命令或连续选区后发送。按 `Ctrl+F` 打开悬浮查找，点击右下角「发送设置」配置发送方式。支持场景目录、保存、目标备注、暂停、继续、停止、循环发送、倒计时与指定时间发送。多目标定时任务支持按组折叠，可通过「从文件勾选」或「去编辑区框选」添加命令。首次可用仓库附带的 **快速验证.txt**，将目标选为一个空白文本编辑器。

## 日志采集

在 MobaXterm 的 Settings → Configuration → Terminal 开启会话日志，配置保存目录，并重新连接会话。在工作台拖选 MobaXterm 会话，确认准备就绪后开始采集，最后点击「停止并保存」。采集期间可查看日志行数、大小和时长，切换工具后采集会在后台继续。保存后可打开日志，单击名称复制文件名，双击名称重命名。重命名时按 Enter 保存，按 Esc 取消。右键名称可打开日志所在目录或复制绝对路径。采集从当前日志末尾开始，边界与校验由原采集引擎处理。

工作台使用独立的应用数据目录。首次可读取已保存的旧版命令文件列表、定时任务与日志保存目录。各工具的窗口绑定需要在工作台重新拖选，定时任务需手动启动。

## 离线实用工具

- **时间换算**支持日期时间与 Unix 时间戳互转。
- **进制转换**联动二进制、八进制、十进制、十六进制和 ASCII，支持 `BigInt`、补码、位翻转与逐字节转换。
- **校验与编码**支持 SHA-256、SHA-1、Base64 和 UTF-8 Hex。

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

命令定向基于 [cmd_send v0.1.27](https://github.com/tangyuanx/cmd_send/tree/7abb019680e9a4edb40d9204b203b8c489dcb0a0)。会话绑定和字节采集基于 [Log_Collector v0.1.11](https://github.com/tangyuanx/Log_Collector/tree/2fe1495380d650a857565a1159c982501fc1042a)。工作台统一管理窗口与更新。
