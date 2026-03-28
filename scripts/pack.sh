#!/bin/bash
# pack.sh — 打包 openclaw-bridge，可选自动上传到服务器
#
# 用法：
#   ./scripts/pack.sh                        # 只打包
#   REMOTE=user@host ./scripts/pack.sh       # 打包 + 上传
#   REMOTE=user@host REMOTE_DIR=/tmp ./scripts/pack.sh  # 指定上传目录
set -e

# ── 配置 ─────────────────────────────────────────────────────────────────────
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION=$(node -p "require('./openclaw-bridge/package.json').version" 2>/dev/null || echo "1.0.0")
DIST_DIR="$PROJECT_DIR/dist"
ARCHIVE_NAME="openclaw-bridge-v${VERSION}.tar.gz"
ARCHIVE_PATH="$DIST_DIR/$ARCHIVE_NAME"
REMOTE_DIR="${REMOTE_DIR:-/tmp}"

cd "$PROJECT_DIR"

echo "=== openclaw-bridge 打包工具 v${VERSION} ==="
echo ""

# ── 1. 清理并创建 dist 目录 ──────────────────────────────────────────────────
mkdir -p "$DIST_DIR"
rm -f "$DIST_DIR/openclaw-bridge-"*.tar.gz

# ── 2. 打包 ──────────────────────────────────────────────────────────────────
echo "→ 正在打包..."

tar -czf "$ARCHIVE_PATH" \
  --exclude='**/.DS_Store' \
  --exclude='**/node_modules' \
  --exclude='**/.git' \
  -C "$PROJECT_DIR" \
  openclaw-bridge \
  agent-registry.example.json \
  config-examples \
  scripts/install.sh

echo "✓ 已生成: $ARCHIVE_PATH"
echo "  大小: $(du -sh "$ARCHIVE_PATH" | cut -f1)"
echo ""

# ── 3. 上传（可选）──────────────────────────────────────────────────────────
if [ -z "$REMOTE" ]; then
  echo "提示：设置 REMOTE=user@host 可自动上传，例如："
  echo "  REMOTE=root@192.168.1.100 ./scripts/pack.sh"
  echo ""
  echo "手动上传命令："
  echo "  scp $ARCHIVE_PATH user@host:$REMOTE_DIR/"
  echo "  ssh user@host 'cd $REMOTE_DIR && tar -xzf $ARCHIVE_NAME && bash scripts/install.sh'"
else
  echo "→ 正在上传到 $REMOTE:$REMOTE_DIR/ ..."
  scp "$ARCHIVE_PATH" "$REMOTE:$REMOTE_DIR/"
  echo "✓ 上传完成"
  echo ""
  echo "→ 正在远端解压并安装..."
  ssh "$REMOTE" "cd $REMOTE_DIR && tar -xzf $ARCHIVE_NAME && bash scripts/install.sh"
  echo ""
  echo "✓ 安装完成"
fi
