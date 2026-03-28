# openclaw-bridge — Project Context

## 项目概述

OpenClaw 跨主机 Agent 通信插件。让安装在不同主机的 OpenClaw 实例中的 agents（Telegram 机器人）能够互相委托任务、协同工作。

**核心场景**：用户对 A 主机的 Aa bot 说"让 Bb 帮我看一下登录逻辑" → Aa 调用插件工具 → 插件请求 B 主机的 Bb agent → 结果返回给 Aa → Aa 告知用户。

---

## 架构决策

### 为什么用 Plugin + Skill，不用 MCP

- OpenClaw Plugin 是 **in-process**（同进程），无需额外服务，直接注册 HTTP 路由和 Agent 工具
- MCP 需要独立进程，对于 OpenClaw 原生功能是多余的
- Skill（`SKILL.md`）教 agent **何时、如何**使用工具；Plugin 提供工具**实现**；两者互补

### 为什么 `/v1/models` 无法满足需求

OpenClaw 的 `/v1/models` 响应只有 `id/object/created/owned_by`，无法修改，没有职能描述字段。所以插件在每台主机上额外暴露 `/v1/agent-registry` 端点，提供人工维护的 agent 描述。

---

## 文件结构

```
openclaw_plugs_ai/
├── CLAUDE.md                               ← 本文件
├── README.md                               ← 安装与使用说明
├── agent-registry.example.json            ← Host B registry 模板（复制到 ~/.openclaw/）
├── config-examples/
│   ├── host-a.openclaw.json5              ← A 主机 openclaw.json 配置片段
│   └── host-b.openclaw.json5              ← B 主机 openclaw.json 配置片段
└── openclaw-bridge/                        ← 插件主体
    ├── openclaw.plugin.json               ← 插件清单（name/version/main）
    ├── package.json                        ← ESM, node >=22.14.0
    ├── src/
    │   └── index.js                       ← 插件全部逻辑（单文件）
    └── skills/
        └── remote-agent/
            └── SKILL.md                   ← 教 agent 委托工作流
```

---

## 核心文件说明

### `openclaw-bridge/src/index.js`

插件唯一入口，导出 `register(api, pluginConfig)`，注册四个扩展点：

| 扩展点 | 类型 | 作用 |
|--------|------|------|
| `GET /v1/agent-registry` | HTTP 路由 | 对外暴露本机 `~/.openclaw/agent-registry.json` |
| `bridge-registry-fetcher` | 后台服务 | 启动时拉取所有远端 registry，每 5 分钟刷新 |
| `list_remote_agents` | Agent 工具 | 返回内存缓存中的远端 agents 列表 |
| `delegate_to_remote_agent` | Agent 工具 | 调用远端 `/v1/chat/completions`，委托任务给指定 agent |

### `agent-registry.json`（部署在每台主机）

放在 `~/.openclaw/agent-registry.json`，手动维护，字段：

```json
{
  "host": "host-b",
  "agents": [
    {
      "id": "bb",              // 必须与 OpenClaw agentId 完全一致
      "name": "Bb",
      "description": "...",   // agent 的职能描述，供路由决策使用
      "capabilities": [],     // 机器可读的能力标签
      "tags": []              // 人类可读的关键词
    }
  ]
}
```

### `SKILL.md`

需加载到 OpenClaw 的 skills 搜索路径中。通过 `skills.load.extraDirs` 配置，或手动复制到 `~/.openclaw/skills/remote-agent/SKILL.md`。

---

## 运行时数据流

```
OpenClaw 启动
  └─ registerService("bridge-registry-fetcher").start()
       └─ 请求每台 remoteHost 的 /v1/agent-registry
       └─ 缓存结果到内存 cache{}
       └─ 每 5 分钟刷新

用户消息到达 Aa（Host A）
  └─ Skill 触发 → Aa 调用 list_remote_agents
       └─ 返回 cache 中的 agent 列表和描述
  └─ Aa 决策 → 调用 delegate_to_remote_agent(host, agent_id, task, context)
       └─ POST remoteHost.baseUrl/v1/chat/completions
            model: "openclaw/<agent_id>"
       └─ 返回 { delegated_to: {host, agent}, result: "..." }
  └─ Aa 整理结果 → 回复用户
```

---

## 开发注意事项

- **Plugin API 来源**：`api.registerHttpRoute / registerService / registerTool` 均为 OpenClaw 原生 Plugin API，详见 https://docs.openclaw.ai/plugins
- **config 访问方式**：同时支持 `register(api, config)` 和 `register(api)`（回退到 `api.config`），兼容不同版本
- **超时设置**：`/v1/agent-registry` 拉取超时 10s；委托任务超时 60s（agent 执行可能较慢）
- **缓存策略**：registry 只在内存中，OpenClaw 重启后会重新拉取；cache 为空时工具返回提示，不报错

## 扩展方向

- **新增主机**：在 Host A 的 `remoteHosts` 中加一条，并在新主机上部署插件 + registry
- **双向委托**：Host B 也配置 `remoteHosts` 指向 Host A，即可实现双向调用
- **流式结果**：当前使用非流式请求；如需流式可改用 `stream: true` + SSE 解析
- **任务队列**：目前同步等待结果；如需异步可加消息队列机制
