#!/usr/bin/env sh
set -eu

# Sorot one-command local installer (macOS / Linux)
# Requires Node.js >= 22.13 and pnpm.

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
BIN_DIR="${SOROT_BIN_DIR:-$HOME/.local/bin}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 22.13 is required. Install from https://nodejs.org/" >&2
  exit 1
fi

NODE_VER="$(node -p "process.versions.node")"
NODE_MAJ="$(printf '%s' "$NODE_VER" | cut -d. -f1)"
NODE_MIN="$(printf '%s' "$NODE_VER" | cut -d. -f2)"

if [ "$NODE_MAJ" -lt 22 ] || { [ "$NODE_MAJ" -eq 22 ] && [ "$NODE_MIN" -lt 13 ]; }; then
  echo "Error: Node.js v$NODE_VER found, but >= 22.13 is required." >&2
  exit 1
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "Enabling pnpm via corepack..."
  corepack enable pnpm
fi

echo "Installing Sorot dependencies and building web UI..."
cd "$SCRIPT_DIR"
pnpm install --frozen-lockfile
pnpm --filter @sorot/web build

mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/sorot" <<EOF
#!/usr/bin/env sh
exec node --experimental-strip-types "$SCRIPT_DIR/apps/server/bin/sorot.mjs" "\$@"
EOF
chmod +x "$BIN_DIR/sorot"

echo ""
echo "Sorot installed to $BIN_DIR/sorot"
echo "Run: sorot start"
echo "(Make sure $BIN_DIR is in your PATH.)"
