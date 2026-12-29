#!/bin/sh
# Two browsers (two Chrome for Testing runs stand in for Edge and Brave, as
# scripts/prove/browser-identity.sh does) walked through list_profiles,
# select_profile, navigate, a big read, a refused .env upload and the settings
# page's default-profile list. Prints one line per check and BROWSERS WALK PASS/FAIL.
#   CFT_CHROME=<chrome binary> sh .claude/skills/test-extension-linux/scripts/walk-browsers.sh
set -eu
SP=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$SP/../../../.." && pwd)
bin=$root/host/target/release/browser-hand
[ -x "$bin" ] && [ -x "${CFT_CHROME:-}" ] && [ -f "$root/extension/dist/manifest.json" ] || { echo "build first and set CFT_CHROME" >&2; exit 2; }
work=$(mktemp -d /tmp/bhw/br.XXXXXX); socks=$(mktemp -d /tmp/bhs-XXXXXX)
home="$work/home"; edge="$home/.config/microsoft-edge"; brave="$home/.config/BraveSoftware/Brave-Browser"
mkdir -p "$edge" "$brave" "$work/xdg"
pe=$((21000 + $$ % 9000)); pb=$((pe + 1))
cleanup() { sh "$root/scripts/prove/cft.sh" stop "$edge" >/dev/null 2>&1 || true; sh "$root/scripts/prove/cft.sh" stop "$brave" >/dev/null 2>&1 || true; rm -rf "$work" "$socks"; }
trap cleanup EXIT
printf '%s' '{"profile":{"last_used":"Default","info_cache":{"Default":{"name":"Edge me"}}}}' >"$edge/Local State"
printf '%s' '{"profile":{"last_used":"Default","info_cache":{"Default":{"name":"Brave me"}}}}' >"$brave/Local State"
unset BROWSER_HAND_CHROME_DIR
export HOME="$home" XDG_CONFIG_HOME="$work/xdg" BROWSER_HAND_SOCKET_DIR="$socks"
for d in "$edge" "$brave"; do BROWSER_HAND_CHROME_DIR="$d" "$bin" install --no-store >/dev/null; done
sh "$root/scripts/prove/cft.sh" start "$edge" "$pe" "$root/extension/dist" Default >/dev/null
sh "$root/scripts/prove/cft.sh" start "$brave" "$pb" "$root/extension/dist" Default >/dev/null
ext=$(grep -o 'EXTENSION_ID: &str = "[a-p]*"' "$root/host/src/mcp.rs" | grep -o '"[a-p]*"' | tr -d '"')
export BIN="$bin" PE="$pe" PB="$pb" EXT="$ext" WORK="$work"
node "$SP/walk-browsers.mjs"
