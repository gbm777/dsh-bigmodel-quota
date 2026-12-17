# BigModel 套餐余量

在会话输入框下方的状态栏显示一枚「套餐余量」小胶囊（与活动/用量胶囊并排）：

- 胶囊标题显示 5 小时池剩余百分比（如「剩余 83%」）
- 点击胶囊展开浮层，查看套餐等级（lite / pro …）、5 小时池与每周池的剩余百分比、进度条与下次重置时间
- 进度条宽度与「剩余」文字同源：`remaining / usage`（同一个 helper 算出，不会互相矛盾）
- 60 秒自动刷新 + 浮层内手动刷新按钮；读数在 host 内存缓存 60 秒

## 凭据

读取 DSH 凭据库中的 `ZAI_CODING_CN_API_KEY`（即 `zai-coding-cn` provider 使用的同一把 key）。key 只在 host 进程内用于调用上游，不进入浏览器、不写入插件配置。未配置时胶囊显示指引，不报错崩溃。

## 配置

可选（通过插件 Config）：

- `endpoint`：覆盖默认的 `https://bigmodel.cn/api/monitor/usage/quota/limit`
- `cacheTtlMs`：缓存毫秒数，默认 60000

## 上游字段语义（已对真实接口验证）

`https://bigmodel.cn/api/monitor/usage/quota/limit` 返回的每行：

- `usage` = 额度**总量**，`currentValue` = 已用，`remaining` = 剩余（`currentValue + remaining ≈ usage`）
- `percentage` = **已用**百分比 0–100（不是剩余！）——不要直接拿它当进度条宽度
- 剩余百分比 = `remaining / usage`

## 隐私

浏览器只收到归一化后的额度数字（剩余/已用/重置时间），不接触 key。
