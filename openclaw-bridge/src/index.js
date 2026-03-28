import { readFileSync, existsSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

const OPENCLAW_DIR   = join(homedir(), '.openclaw');
const REGISTRY_PATH  = join(OPENCLAW_DIR, 'agent-registry.json');       // 手动维护
const AUTO_REG_PATH  = join(OPENCLAW_DIR, 'agent-registry.auto.json');  // 自动发现缓存

const REFRESH_MS       = 5  * 60 * 1000;  // 远端 registry 刷新间隔：5 分钟
const AUTO_DISCOVER_MS = 30 * 60 * 1000;  // 本机自动发现缓存 TTL：30 分钟

// 远端 registry 内存缓存：{ [hostKey]: { host, agents, fetchedAt } }
const remoteCache = {};

// 本机自动发现缓存
let autoCache = null;  // { agents, discoveredAt (ms) }

/**
 * OpenClaw plugin entry point.
 * Supports both register(api, config) and register(api) call signatures.
 */
export function register(api, pluginConfig) {
  const cfg         = pluginConfig ?? api.config ?? {};
  const remoteHosts = cfg.remoteHosts ?? {};
  const selfBaseUrl = cfg.selfBaseUrl ?? 'http://127.0.0.1:18789';
  const selfToken   = cfg.selfToken   ?? null;

  // ── 1. HTTP 路由：对外暴露本机 registry ────────────────────────────────
  api.registerHttpRoute('GET', '/v1/agent-registry', async (_req, res) => {
    // 优先使用手动维护的文件
    if (existsSync(REGISTRY_PATH)) {
      try {
        return res.json(JSON.parse(readFileSync(REGISTRY_PATH, 'utf8')));
      } catch (err) {
        console.error('[openclaw-bridge] Failed to read manual registry:', err.message);
      }
    }

    // 降级：自动发现
    if (selfToken) {
      try {
        const registry = await getAutoRegistry(selfBaseUrl, selfToken);
        if (registry) return res.json(registry);
      } catch (err) {
        console.error('[openclaw-bridge] Auto-discovery error:', err.message);
      }
    }

    res.status(404).json({
      error: 'No registry available',
      hint: [
        `手动方式：创建 ${REGISTRY_PATH}`,
        `自动方式：在插件 config 中添加 selfToken（本机 gateway token）`,
      ],
    });
  });

  // ── 2. 后台服务：拉取并缓存所有远端 registry ──────────────────────────
  api.registerService('bridge-registry-fetcher', {
    async start() {
      await refreshAllRemote(remoteHosts);
      setInterval(() => refreshAllRemote(remoteHosts), REFRESH_MS);
    },
  });

  // ── 3. 工具：列出所有远端 agents ──────────────────────────────────────
  api.registerTool('list_remote_agents', {
    description:
      '列出所有已连接的远端主机及其可用 agents 的名称、职能描述和擅长领域。' +
      '在委托任务之前应先调用此工具，了解哪些 agents 可以使用以及各自的专长。',
    parameters: {
      type: 'object',
      properties: {
        host: {
          type: 'string',
          description: '只查询某台主机的 agents（可选，不填则返回全部主机）',
        },
      },
    },
    async execute({ host } = {}) {
      if (Object.keys(remoteHosts).length === 0) {
        return {
          error: 'No remote hosts configured.',
          hint: 'Add remoteHosts to the openclaw-bridge plugin config in openclaw.json',
        };
      }
      if (host) {
        return remoteCache[host]
          ? { [host]: remoteCache[host] }
          : { error: `No cached registry for "${host}"`, available: Object.keys(remoteCache) };
      }
      return Object.keys(remoteCache).length > 0
        ? remoteCache
        : { status: 'Cache is empty — still loading. Try again in a moment.', hosts: Object.keys(remoteHosts) };
    },
  });

  // ── 4. 工具：委托任务给指定远端 agent ────────────────────────────────
  api.registerTool('delegate_to_remote_agent', {
    description:
      '将任务委托给指定远端主机上的某个 agent 执行，等待并返回结果。' +
      '适用场景：用户点名要求某个远端 agent 处理、或任务属于某个远端 agent 的专长领域。',
    parameters: {
      type: 'object',
      required: ['host', 'agent_id', 'task'],
      properties: {
        host: {
          type: 'string',
          description: '远端主机标识符，例如 "host-b"。用 list_remote_agents 查看可用主机列表。',
        },
        agent_id: {
          type: 'string',
          description: '目标 agent 的 ID，例如 "bb"，对应远端的 openclaw/bb。',
        },
        task: {
          type: 'string',
          description: '清晰完整的任务描述，用中文或英文说明需要做什么。',
        },
        context: {
          type: 'string',
          description: '任务的补充上下文（可选），如项目路径、相关代码片段、背景信息等。',
        },
      },
    },
    async execute({ host, agent_id, task, context }) {
      const hostCfg = remoteHosts[host];
      if (!hostCfg) {
        const known = Object.keys(remoteHosts).join(', ') || '(none configured)';
        return { error: `Unknown host "${host}". Configured hosts: ${known}` };
      }

      const content = context ? `${task}\n\n---\n上下文：${context}` : task;

      let response;
      try {
        response = await fetch(`${hostCfg.baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${hostCfg.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: `openclaw/${agent_id}`,
            messages: [{ role: 'user', content }],
          }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch (err) {
        return { error: `Network error reaching "${host}": ${err.message}` };
      }

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        return { error: `Remote returned HTTP ${response.status}`, detail: body };
      }

      const data = await response.json();
      return {
        delegated_to: { host, agent: agent_id },
        result: data.choices?.[0]?.message?.content ?? '',
      };
    },
  });
}

// ── 远端 registry 刷新 ────────────────────────────────────────────────────

async function refreshAllRemote(remoteHosts) {
  for (const [key, cfg] of Object.entries(remoteHosts)) {
    try {
      const res = await fetch(`${cfg.baseUrl}/v1/agent-registry`, {
        headers: { Authorization: `Bearer ${cfg.token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const data = await res.json();
        remoteCache[key] = { ...data, fetchedAt: new Date().toISOString() };
        console.log(`[openclaw-bridge] ✓ ${key}: ${data.agents?.length ?? 0} agent(s) loaded`);
      } else {
        console.warn(`[openclaw-bridge] ✗ ${key}: HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn(`[openclaw-bridge] ✗ ${key}: ${err.message}`);
    }
  }
}

// ── 本机自动发现 ───────────────────────────────────────────────────────────

/**
 * 返回本机 registry（内存缓存 → 磁盘缓存 → 重新发现）。
 */
async function getAutoRegistry(selfBaseUrl, selfToken) {
  // 内存缓存仍在有效期内
  if (autoCache && Date.now() - autoCache.discoveredAt < AUTO_DISCOVER_MS) {
    return autoCache.data;
  }

  // 磁盘缓存：上次自动发现的结果（跨重启保留）
  if (existsSync(AUTO_REG_PATH)) {
    try {
      const disk = JSON.parse(readFileSync(AUTO_REG_PATH, 'utf8'));
      const age  = Date.now() - new Date(disk.discoveredAt).getTime();
      if (age < AUTO_DISCOVER_MS) {
        autoCache = { data: disk, discoveredAt: Date.now() - age };
        console.log(`[openclaw-bridge] ✓ 使用磁盘自动发现缓存（${disk.agents?.length ?? 0} agents）`);
        return disk;
      }
    } catch (_) { /* 缓存损坏，重新发现 */ }
  }

  // 重新发现
  console.log('[openclaw-bridge] → 开始自动发现本机 agents...');
  const registry = await discoverLocalAgents(selfBaseUrl, selfToken);
  if (!registry) return null;

  // 持久化到磁盘
  try {
    writeFileSync(AUTO_REG_PATH, JSON.stringify(registry, null, 2), 'utf8');
  } catch (err) {
    console.warn('[openclaw-bridge] 无法写入自动发现缓存:', err.message);
  }

  autoCache = { data: registry, discoveredAt: Date.now() };
  return registry;
}

/**
 * 调用本机 /v1/models，对每个 agent 发问「你是谁」，生成 registry。
 */
async function discoverLocalAgents(selfBaseUrl, selfToken) {
  // 1. 获取 models 列表
  let models;
  try {
    const res = await fetch(`${selfBaseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${selfToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.warn(`[openclaw-bridge] /v1/models 返回 HTTP ${res.status}`);
      return null;
    }
    ({ data: models } = await res.json());
  } catch (err) {
    console.warn('[openclaw-bridge] 无法获取 models 列表:', err.message);
    return null;
  }

  // 2. 过滤出具体 agent（跳过 "openclaw" / "openclaw/default" 等通用别名）
  const agentModels = models.filter(m => {
    const parts = m.id.split('/');
    return parts.length === 2 && parts[1] !== 'default' && parts[1] !== 'main';
  });

  if (agentModels.length === 0) {
    // main / default 也算，没有具体 ID 时把全部都问一遍
    agentModels.push(...models);
  }

  // 3. 依次询问每个 agent 自我介绍
  const agents = [];
  for (const model of agentModels) {
    const agentId = model.id.includes('/') ? model.id.split('/')[1] : model.id;
    console.log(`[openclaw-bridge]   发现中: ${model.id}`);
    try {
      const res = await fetch(`${selfBaseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${selfToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: model.id,
          messages: [{
            role: 'user',
            content:
              '请用一到两句话介绍你自己：你叫什么名字，你的主要职能和擅长领域是什么？' +
              '只需要回答这个问题，不要说其他内容。',
          }],
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (res.ok) {
        const data = await res.json();
        const description = data.choices?.[0]?.message?.content?.trim() ?? '';
        agents.push({ id: agentId, name: agentId, description, capabilities: [], tags: [], autoDiscovered: true });
        console.log(`[openclaw-bridge]   ✓ ${agentId}: ${description.slice(0, 60)}...`);
      }
    } catch (err) {
      console.warn(`[openclaw-bridge]   ✗ ${model.id}: ${err.message}`);
      agents.push({ id: agentId, name: agentId, description: '（自动发现失败）', capabilities: [], tags: [], autoDiscovered: true });
    }
  }

  return {
    host: 'auto-discovered',
    discoveredAt: new Date().toISOString(),
    agents,
  };
}
