---
name: remote-agent-bridge
description: 将任务委托给其他主机上的远端 agent 执行，并向用户汇报结果
---

## 使用场景

- 用户明确点名某个远端 agent（如"让 Bb 帮我..."、"让 Ba 去处理..."）
- 任务内容属于某个远端 agent 的专长（如代码审查、登录逻辑分析）
- 需要跨主机协作完成任务

## 标准工作流

### 第一步：了解可用的远端 agents
调用 `list_remote_agents` 获取所有远端主机上 agents 的职能描述。

### 第二步：选择最合适的 agent
- 用户点名时直接使用指定的 agent
- 未点名时根据任务内容与 agent 的职能描述匹配选择

### 第三步：委托任务
调用 `delegate_to_remote_agent`：
- `host`：目标主机标识符（从 list_remote_agents 结果中获取）
- `agent_id`：目标 agent 的 ID
- `task`：完整清晰的任务描述
- `context`：相关背景信息（项目路径、文件位置、具体需求等）

### 第四步：汇报结果
收到结果后向用户说明：
1. 任务由哪台主机的哪个 agent 完成
2. 完整的执行结果

## 示例

**用户说：** "让 Bb 机器人查看一下项目 C 的登录逻辑"

**处理过程：**
1. `list_remote_agents` → 确认 host-b 上有 bb agent（认证/登录专家）
2. `delegate_to_remote_agent(host="host-b", agent_id="bb", task="查看并整理项目 C 的登录逻辑流程", context="项目路径: /path/to/project-c")`
3. 回复用户：「Bb 已完成分析，以下是项目 C 的登录流程：...」
