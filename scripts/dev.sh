#!/usr/bin/env bash
set -eu
scripts=$(cd "$(dirname "$0")" && pwd)
src="$scripts/../extension"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/data/gnome-shell/extensions" "$stage/config"
ln -s "$src" "$stage/data/gnome-shell/extensions/app-faders@plutowzz2539.github.io"
export XDG_DATA_DIRS="${XDG_DATA_HOME:-$HOME/.local/share}:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
export XDG_DATA_HOME="$stage/data" XDG_CONFIG_HOME="$stage/config" GSETTINGS_BACKEND=keyfile
gsettings set org.gnome.shell enabled-extensions "['app-faders@plutowzz2539.github.io']"
export GDK_BACKEND=wayland
runner=()
if [[ ! -x /usr/libexec/mutter-devkit ]]; then
    # Ubuntu splits the test-window helper into a separate binary package.
    # Expose that single packaged binary only to the nested session.
    mkdir -p "$stage/helpers" "$stage/original" "$stage/pkg"
    (cd "$stage/pkg" && apt-get download mutter-dev-bin && dpkg-deb -x ./*.deb unpack)
    for entry in /usr/libexec/*; do ln -s "$stage/original/${entry##*/}" "$stage/helpers/"; done
    ln -s "$stage/pkg/unpack/usr/libexec/mutter-devkit" "$stage/helpers/mutter-devkit"
    runner=(bwrap --dev-bind / / --ro-bind /usr/libexec "$stage/original" --ro-bind "$stage/helpers" /usr/libexec)
fi
if [[ ${1:-} != --silent ]]; then
    python3 "$scripts/demo.py" &
    demo_pid=$!
    trap 'kill "$demo_pid" 2>/dev/null || true; rm -rf "$stage"' EXIT
fi
"${runner[@]}" dbus-run-session -- gnome-shell --wayland --devkit --mode=user
