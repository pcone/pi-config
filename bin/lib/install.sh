# Sourced by bin/setup. Sets no shell options and defines only the helpers below.

# ── Stop the run with one message on stderr ─────────────────────────────────
fail() {
  echo "ERROR: $*" >&2
  exit 1
}

# ── Link one path, repairing a dangling link and never clobbering a real file ─
# link_at <link-path> <target> <label> [<link-text>]
# <link-text> is what the symlink stores (a relative path, say); it defaults to <target>.
link_at() {
  local link="$1" target="$2" label="$3" text="${4:-$2}"
  # Target first: a failed run must not have already removed the link it was
  # going to replace, or the machine is left half-installed.
  [ -e "$target" ] || fail "$label: $target does not exist"
  if [ -L "$link" ]; then
    rm -f "$link"
  elif [ -e "$link" ]; then
    fail "$link exists and is not a symlink; move it aside and re-run (this script will not replace a real file or directory)"
  fi
  mkdir -p "$(dirname "$link")"
  ln -s "$text" "$link"
  [ -e "$link" ] || fail "$label: $link does not resolve to $target"
}
