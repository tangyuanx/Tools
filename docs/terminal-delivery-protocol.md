# Terminal 后台投递协议 v1

Tools 在 Windows 上识别自研 Terminal 的宿主窗口及输入区后，将指针释放位置交给目标进程核验。连接仅使用 `\\.\pipe\orca-terminal-tools-v1-<Terminal PID>`。Tools 在写入请求前对**同一管道句柄**调用 `GetNamedPipeServerProcessId`，核对拖放宿主的 PID、进程创建时间和映像路径。客户端设置 `SECURITY_IDENTIFICATION`。

Terminal 服务端需使用本地专用的双向字节管道，设置 `PIPE_REJECT_REMOTE_CLIENTS`。DACL 仅允许当前用户和登录会话，服务端还需核对客户端进程身份。默认无授权。授权时在 Terminal 内明确显示连接与发起应用，要求用户同意。授权令牌仅绑定该客户端身份、Terminal 进程实例和当前连接实例。会话关闭、断线重连、客户端退出、权限撤销或应用退出后作废。协议不提供会话枚举、建连或凭据操作。

每条连接发送一条 UTF-8 JSON 请求和一条 UTF-8 JSON 响应，均以 LF 结尾，上限 128 KiB。公共字段 `v` 为 `1`，`id` 为请求 UUID，响应回显该 ID。对不支持的版本返回 `not-written` 和 `unsupported`。所有字节数以 UTF-8 计算。请求和日志不携带凭据，服务端不得记录正文或令牌。

| `op` | 请求字段 | 结果 |
|---|---|---|
| `bind` | `window` 为宿主 HWND 的十进制字符串，`x`、`y` 为桌面物理像素整数 | 接收端用当前窗口及实际窗格命中唯一 `connected` 会话，拒绝歧义或认证中的窗格。授权成功返回 `status: "bound"`、不透明的 `instance`（16–96 位 URL 安全字符）、随机 `capability`（32–128 位 URL 安全字符）、用于显示的 `label` 和 `maxLineBytes`（1–16384）。挂起的同意操作应在客户端断开时取消，未确认收到的授权应到期。 |
| `claim` | `instance`、`capability` | Tools 收到 `bound` 后从同一进程确认授权。15 秒内返回 `status: "claimed"` 才能开始写入。超时或绑定取消时回收未领取的授权。 |
| `write-line` | `instance`、`capability`、`text`、`cr`、`characterInterval`、`expiresAt` | 校验受限单行、UTF-8 字节上限、`0–1000` 整数间隔和发起第一字节的截止时间（Unix 毫秒）。`text` 禁止 CR、LF、NUL。按该连接的 Rust writer 有序写入正文和可选单个 CR，同一行内不与键盘或其他请求交错。`0` 不做人为逐字节等待，正间隔按 Unicode 码点节流，末字与 CR 之间不加字符间隔。 |
| `cancel` | `instance`、`capability`、`requestId` 为被取消的写请求 ID | 回显 `requestId`，返回该写请求的结算状态。即使尚未见到该写请求，只能在保护该 ID 的取消记录已生效后返回零写入，防止晚到帧继续写。 |
| `revoke` | `instance`、`capability` | 撤销本授权并取消尚未开始的请求，返回 `status: "revoked"`。 |

写入和取消的结果使用相同字段。

- `written` 带 `bodyBytes` 和 `cr`，只在本地 writer 写入及 flush 完成，或 SSH writer 成功提交整行后返回。此回执不确认 shell 执行。
- `not-written` 带 `bodyBytes: 0`、`cr: false` 和错误 `code`。`busy` 只用于确知未接收任何输入的暂态繁忙，客户端可在截止时间前用同一 ID 重新尝试。`stale`、`denied`、`expired`、`cancelled`、`unsupported`、`invalid` 均停止该行。绑定命中失败可返回 `no-pane`。
- `partial` 带确定的正文写入字节数和 `cr: false`。无法确认正文边界或 CR 时返回 `unknown`，不能用零写入代替。

Terminal 将每个授权固定到实际管道客户端的进程对象、当前用户及登录会话和命中的连接实例。授权弹窗显示客户端实际映像路径和 PID，必须手动允许。管道只接受 `tools-workbench.exe`，进程名本身不代表可信发布者。每个目标同时接收一条管道投递，服务端限制 32 个客户端连接、16 个授权及 16384 条跨连接的结算与取消记录。只保留 ID、写入结果和校验重复请求的进程内 HMAC，不记录协议正文或凭据。连接关闭后清除其记录。若取消时原连接或授权已失效，返回 `unknown`，因为该行可能已在关闭前写入。

同一个连接实例和请求 ID 对最多开始一次实际写入。重复帧返回同一状态，载荷不一致则拒绝。已接受请求与取消记录在授权有效期内保留，超过服务端容量时拒绝新的请求。收到 `cancel` 后阻止未开始的写入，并阻止尚可取消的余量。已写入数据不可撤回。客户端对未知状态只尝试取消或结算，不重发正文、不补 CR、不切换到前台通道。部分写入或仍未知时，Tools 暂停使用本进程里指向同一连接实例的旧授权，用户核对输入后可重新拖选并授权。旧版本可由用户明确选择前台兼容模式后重新绑定。

定时任务在原到点时间后 60 秒内可以开始第一行，仲裁和待焦点也受这个期限约束。已经开始的批次维持其后续命令间隔。重启只读取任务配置，不恢复活动绑定和启用状态。
