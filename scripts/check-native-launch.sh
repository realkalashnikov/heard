#!/usr/bin/env bash
# Run on a Linux desktop (Xvfb is fine) or an Apple Silicon Mac with Xcode.
set -euo pipefail
temp=${RUNNER_TEMP:-${TMPDIR:-/tmp}}
root=${DISCORD_SOCIAL_SDK_ROOT:-}
has_sdk=false
if [[ -n "$root" ]]; then has_sdk=true; fi
apple_check=${HEARD_CHECK_APPLE_PLAYBACK:-false}
apple_build() {
  # Give this test its own app data; never restore a listener's account or queue.
  if [[ "$apple_check" == true ]]; then
    TAURI_HEARD_APPLE_PLAYBACK_CHECK=1 bun run native "$@" --config '{"identifier":"io.github.realkalashnikov.heard.playbackcheck"}'
  else
    bun run native "$@"
  fi
}

case ${1:?Expected linux, macos or ios} in
  linux)
    bun run native build --debug --bundles deb
    unpack=$(mktemp -d "$temp/heard-deb.XXXXXX")
    dpkg-deb -x src-tauri/target/debug/bundle/deb/*.deb "$unpack"
    app="$unpack/usr/bin/heard"
    deps=$(ldd "$app")
    if grep -Fq 'not found' <<< "$deps"; then echo "$deps"; exit 1; fi
    if $has_sdk; then grep -F 'libdiscord_partner_sdk.so =>' <<< "$deps"; else ! grep -F 'discord_partner_sdk' <<< "$deps" || exit 1; fi
    if [[ ${HEARD_CHECK_LINUX_PLAYBACK:-false} == true ]]; then
      pulseaudio --check || pulseaudio --start --exit-idle-time=-1
      # WebKitGTK mounts the local socket named by PULSE_SERVER in its sandbox.
      # In a headless session the daemon may use a socket outside XDG_RUNTIME_DIR.
      server=$(LC_ALL=C pactl info | sed -n 's/^Server String: //p')
      socket=${server#unix:}
      [[ "$socket" = /* && -S "$socket" ]] || { echo 'O teste requer um socket PulseAudio local.'; exit 1; }
      export PULSE_SERVER="unix:$socket"
      export HEARD_TEST_SINK="heard_test_$$" PULSE_SINK="heard_test_$$"
      module=$(pactl load-module module-null-sink sink_name="$HEARD_TEST_SINK")
      trap 'pactl unload-module "$module"' EXIT
    fi
    xvfb-run -a -s '-screen 0 1280x900x24' env TAURI_WEBVIEW_AUTOMATION=true /usr/bin/python3 scripts/check-linux-webview.py "$app" "$has_sdk" "$temp/heard-screen.png"
    ;;
  macos)
    apple_build build --debug --bundles app
    app=src-tauri/target/debug/bundle/macos/Heard.app
    bin="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
    deps=$(otool -L "$bin")
    if $has_sdk; then
      grep 'libdiscord_partner_sdk.dylib' <<< "$deps"
      test -f "$app/Contents/Frameworks/libdiscord_partner_sdk.dylib"
    else
      ! grep 'discord_partner_sdk' <<< "$deps" || exit 1
    fi
    if [[ "$apple_check" == true ]]; then
      [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist") == 'io.github.realkalashnikov.heard.playbackcheck' ]]
      exec python3 scripts/check-apple-package.py --executable "$bin" --captures "$temp"
    fi
    "$bin" &
    pid=$!
    trap 'kill "$pid" 2>/dev/null || true' EXIT
    sleep 8
    kill -0 "$pid"
    screencapture -x "$temp/heard-screen.png"
    ;;
  ios)
    apple_build ios init --ci
    apple_build ios build --ci --debug --target aarch64-sim --no-sign
    app=$(find src-tauri/gen/apple -name 'Heard.app' -path '*/build/*' -print -quit)
    test -d "$app"
    bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
    bin="$app/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Info.plist")"
    deps=$(otool -L "$bin")
    if $has_sdk; then
      grep 'discord_partner_sdk.framework' <<< "$deps"
      test -f "$app/Frameworks/discord_partner_sdk.framework/discord_partner_sdk"
      /usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes' "$app/Info.plist" | grep -F "discord-${VITE_DISCORD_APPLICATION_ID:-1576246594586804347}"
    else
      ! grep 'discord_partner_sdk' <<< "$deps" || exit 1
    fi
    device=$(xcrun simctl list devices available -j | python3 -c 'import json,sys; print(next(d["udid"] for os, devices in json.load(sys.stdin)["devices"].items() if ".iOS-" in os for d in devices if d["name"].startswith("iPhone")))')
    xcrun simctl bootstatus "$device" -b
    xcrun simctl install "$device" "$app"
    if [[ "$apple_check" == true ]]; then
      [[ "$bundle" == 'io.github.realkalashnikov.heard.playbackcheck' ]]
      exec python3 scripts/check-apple-package.py --simulator "$device" --captures "$temp"
    fi
    xcrun simctl launch "$device" "$bundle"
    sleep 8
    xcrun simctl spawn "$device" launchctl list | grep -E "^[0-9]+[[:space:]].*$bundle"
    xcrun simctl io "$device" screenshot "$temp/heard-screen.png"
    ;;
  *) echo 'Expected linux, macos or ios' >&2; exit 2 ;;
esac
