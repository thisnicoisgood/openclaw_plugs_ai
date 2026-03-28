# openclaw-bridge

OpenClaw 跨主机 Agent 通信插件。让安装在不同主机上的 OpenClaw agents 能够互相委托任务。

## 工作原理

```
用户 → Telegram → Aa（Host A）
                      │
         Aa 调用插件工具：list_remote_agents / delegate_to_remote_agent
                      │
         Plugin 查询 Host B 的 /v1/agent-registry（缓存中）
                      │ 选择 Bb
         POST Host B /v1/chat/completions  →  Bb 执行任务
                      │
         Aa 将结果整理后回复用户
```

## 前置条件

- 两台主机均已安装并运行 OpenClaw
- Node.js >= 22.14.0
- 两台主机的 OpenClaw HTTP API 已互相可达

---

## 安装

### 1. 打包（本地执行）

```bash
./scripts/pack.sh
```

生成 `dist/openclaw-bridge-v1.0.0.tar.gz`。

### 2. 上传并安装到服务器

**自动上传 + 安装：**
```bash
REMOTE=user@your-server ./scripts/pack.sh
```

**手动上传：**
```bash
scp dist/openclaw-bridge-v1.0.0.tar.gz user@your-server:/tmp/
ssh user@your-server 'cd /tmp && tar -xzf openclaw-bridge-v1.0.0.tar.gz && bash scripts/install.sh'
```

`install.sh` 会自动创建 `~/.openclaw/extensions/` 目录并安装插件。

---

## 配置

### Host B（执行方）

在 `~/.openclaw/openclaw.json` 中添加（参考 `config-examples/host-b.openclaw.json5`）：

```json5
{
  plugins: {
    enabled: true,
    load: { paths: ["~/.openclaw/extensions/openclaw-bridge"] },
    entries: {
      "openclaw-bridge": {
        enabled: true,
        config: {
          selfBaseUrl: "http://127.0.0.1:18789",   // OpenClaw 默认地址
          selfToken: "your-local-gateway-token",    // gateway.auth.token 的值
        },
      },
    },
  },
}
```

**Agent 描述来源（优先级从高到低）：**

| 方式 | 说明 |
|------|------|
| `~/.openclaw/agent-registry.json` | 手动维护，内容最精确，优先使用 |
| 自动发现（需配置 `selfToken`） | 启动时询问每个 agent「你的职能是什么」，结果缓存 30 分钟 |

**手动维护 registry（可选，用于精确控制描述）：**

```json
{
  "host": "host-b",
  "agents": [
    {
      "id": "ba",
      "name": "Ba",
      "description": "通用助手，处理日常问答和简单任务",
      "capabilities": ["general", "chat"],
      "tags": ["通用"]
    },
    {
      "id": "bb",
      "name": "Bb",
      "description": "代码审查专家，擅长分析登录逻辑、权限系统、安全漏洞",
      "capabilities": ["code_review", "auth_analysis", "security_audit"],
      "tags": ["代码", "登录", "安全"]
    }
  ]
}
```

> `id` 必须与 OpenClaw 配置中的 `agentId` 完全一致。

---

### Host A（发起方）

在 `~/.openclaw/openclaw.json` 中添加（参考 `config-examples/host-a.openclaw.json5`）：

```json5
{
  plugins: {
    enabled: true,
    load: { paths: ["~/.openclaw/extensions/openclaw-bridge"] },
    entries: {
      "openclaw-bridge": {
        enabled: true,
        config: {
          remoteHosts: {
            "host-b": {
              baseUrl: "https://your-host-b-domain.com",
              token: "your-host-b-gateway-token",
            },
          },
        },
      },
    },
  },
  skills: {
    load: {
      extraDirs: ["~/.openclaw/extensions/openclaw-bridge/skills"],
    },
  },
}
```

---

## 验证安装

重启 OpenClaw 后，查看日志：

```
[openclaw-bridge] ✓ host-b: 2 agent(s) loaded     ← 远端 registry 加载成功
[openclaw-bridge] → 开始自动发现本机 agents...     ← Host B 自动发现（无手动 registry 时）
[openclaw-bridge]   ✓ bb: 我是 Bb，代码审查专家...
```

手动测试 Host B 的 registry 接口：

```bash
curl -sS "https://your-host-b-domain.com/v1/agent-registry" \
  -H "Authorization: Bearer your-token"
```

---

## 使用示例

### 点名委托

> 和 Aa 说：**"让 Bb 帮我查看一下项目 C 的登录逻辑"**

Aa 会自动：
1. 查询远端 agents 列表，确认 host-b 上有 `bb`
2. 将任务委托给 Bb 并等待结果
3. 回复：「Bb 已完成分析，以下是登录流程：...」

### 按职能路由

> 和 Aa 说：**"帮我做一个代码安全审查"**

Aa 根据 registry 中的 `description` 和 `capabilities` 自动选择最合适的远端 agent。

---

## 添加更多远端主机

在 Host A 的配置中扩展 `remoteHosts`，并在新主机上部署插件：

```json5
remoteHosts: {
  "host-b": { baseUrl: "...", token: "..." },
  "host-c": { baseUrl: "...", token: "..." },
}
```

---

## 常见问题

| 问题 | 原因 | 解决 |
|------|------|------|
| `No remote hosts configured` | Host A 未填 `remoteHosts` | 检查 openclaw.json 插件配置 |
| `/v1/agent-registry` 返回 404 | 无手动 registry 且未配置 `selfToken` | 添加 `selfToken` 启用自动发现 |
| 自动发现描述不准确 | Agent 系统提示未定义职能 | 手动创建 `agent-registry.json` 覆盖 |
| `Remote returned HTTP 404` | agent_id 不存在 | 检查 id 与 OpenClaw agentId 是否一致 |
| Cache 为空 | 插件刚启动 | 等几秒后重试，或重启 OpenClaw |
| 委托超时 | 任务过重或网络问题 | 当前超时为 60s，可在 `src/index.js` 中调整 |
