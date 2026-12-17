# dsh-bigmodel-quota

A DSH (DeepSeek Harness) plugin that shows the BigModel / 智谱 GLM Coding Plan quota as a pill in the conversation composer.

在会话输入框下方的状态栏显示一枚「套餐余量」胶囊，用来查看智谱 GLM Coding Plan 的 5 小时池与每周池剩余额度。

## What it shows / 显示什么

- A pill in the composer status bar whose label is the remaining percentage of the 5-hour pool (e.g. `剩余 83%`).
- Clicking the pill opens a popover with the plan tier (lite / pro …), the 5-hour and weekly pool percentages with progress bars, and the next reset time.
- Refreshes every 60 seconds, plus a manual refresh button in the popover. The host caches the upstream response in memory for 60 seconds.

## Credentials / 凭据

The plugin reads `ZAI_CODING_CN_API_KEY` from the DSH credential store — the same key the `zai-coding-cn` provider uses. The key is used only inside the host process to call the upstream endpoint; it is never sent to the browser and is never written into plugin config.

If the key is not configured, the pill shows a hint instead of failing.

## Install / 安装

```sh
dsh plugin add github:gbm777/dsh-bigmodel-quota
```

Then configure the key in the DSH credential store if you have not already.

## Configuration / 配置

Optional, via the plugin's Config:

| key | default | meaning |
| --- | --- | --- |
| `endpoint` | `https://bigmodel.cn/api/monitor/usage/quota/limit` | override the upstream quota endpoint |
| `cacheTtlMs` | `60000` | host-side cache duration in milliseconds |

## Upstream field semantics / 上游字段语义

Verified against the live endpoint. Each row returned by `https://bigmodel.cn/api/monitor/usage/quota/limit` carries:

- `usage` = total quota, `currentValue` = used, `remaining` = left (`currentValue + remaining ≈ usage`)
- `percentage` = **used** percent 0–100, not remaining — do not use it directly as a progress width
- remaining percent = `remaining / usage`

See [docs/DETAIL.md](docs/DETAIL.md) for the full notes.

## Privacy / 隐私

The browser only receives normalized quota numbers (remaining, used, reset time). The API key never leaves the host's credential service.

## Manifest

`package.json` declares the bundle manifest required for `dsh plugin add`:

```jsonc
{
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web" }
  }
}
```

## License

MIT
