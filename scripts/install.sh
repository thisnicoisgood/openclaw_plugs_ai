#!/bin/bash
# install.sh — 在服务器上运行，安装 openclaw-bridge 插件
set -e

EXTENSIONS_DIR="$HOME/.openclaw/extensions"
PLUGIN_DIR="$EXTENSIONS_DIR/openclaw-bridge"
REGISTRY_FILE="$HOME/.openclaw/agent-registry.json"

# 获取脚本所在目录（兼容直接执行和从 tar 中执行）
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=== openclaw-bridge 安装程序 ==="
echo ""

# ── 1. 创建 extensions 目录 ─────────────────────────────────────────────────
if [ ! -d "$EXTENSIONS_DIR" ]; then
  mkdir -p "$EXTENSIONS_DIR"
  echo "✓ 已创建目录: $EXTENSIONS_DIR"
else
  echo "✓ 目录已存在: $EXTENSIONS_DIR"
fi

# ── 2. 安装插件 ──────────────────────────────────────────────────────────────
if [ -d "$PLUGIN_DIR" ]; then
  echo "→ 已存在旧版本，正在覆盖..."
  rm -rf "$PLUGIN_DIR"
fi

cp -r "$SCRIPT_DIR/openclaw-bridge" "$PLUGIN_DIR"
echo "✓ 插件已安装到: $PLUGIN_DIR"

# ── 3. 复制 registry 模板（不覆盖已有文件）────────────────────────────────
if [ ! -f "$REGISTRY_FILE" ]; then
  cp "$SCRIPT_DIR/agent-registry.example.json" "$REGISTRY_FILE"
  echo "✓ 已创建 registry 模板: $REGISTRY_FILE"
  echo "  ！请编辑此文件，填入本机实际的 agent 信息"
else
  echo "✓ Registry 文件已存在（未覆盖）: $REGISTRY_FILE"
fi

# ── 4. 完成提示 ──────────────────────────────────────────────────────────────
echo ""
echo "=== 安装完成 ==="
echo ""
echo "下一步："
echo ""
echo "  [所有主机] 在 ~/.openclaw/openclaw.json 中添加插件配置"
echo "  [Host B]   编辑 $REGISTRY_FILE，填入本机 agent 的 id 和描述"
echo "  [Host A]   在插件 config 中填入远端主机的 baseUrl 和 token"
echo ""
echo "配置示例请参考项目中的 config-examples/ 目录"
echo ""
