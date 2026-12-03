#!/usr/bin/env bash
# The header regression check on a device, a required check before every release:
#   tools/header-check.sh ios       a booted iOS simulator (UDID=<id> picks one; default: the booted one)
#   tools/header-check.sh android   an Android emulator or device (ANDROID_SERIAL picks one; default: the first)
# Runs nsh-app/src/header.test.tsx with the platform's own taps (`nsh test --target`): the chats page while the phone
# connects, cannot reach its computer and is connected, and a chat's page while connected, in light and dark, pressing
# new chat and ⋯. Each step leaves a marker in nsh-app/build/header-probe; a probe measures the screen there (iOS:
# ios/DSHUITests/HeaderProbe.swift, from the accessibility frames; Android: uiautomator's bounds), and
# tools/header-check.py judges the header: the icons on the title's line within 1 pt, inside the bar and clear of the
# banner, and the menu and sheet open.
#   NSH            the nsh CLI at the pinned revision (default: nsh on PATH)
#   DSH_DERIVED    Xcode's build folder for the iOS probe (default nsh-app/ios/build/derived)
# Exits non-zero when the test or any measurement fails.
set -euo pipefail
platform="${1:?usage: tools/header-check.sh ios|android}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/nsh-app"
OUT="$APP/build/header-probe"
NSH="${NSH:-nsh}"
rm -rf "$OUT"; mkdir -p "$OUT"
probe=""
relay=""
share=""
dialogs=""  # Android: hide_error_dialogs as it was before the check, put back at the end
restored=0  # 1 once putting hide_error_dialogs back failed
stop() {
  touch "$OUT/stop"; [ -z "$share" ] || touch "$share/stop"
  [ -z "$relay" ] || wait "$relay" 2>/dev/null || true
  [ -z "$probe" ] || wait "$probe" 2>/dev/null || true
  [ -z "$share" ] || { cp "$share"/*.json "$OUT"/ 2>/dev/null || true; rm -rf "$share"; }
  # null: the setting was unset before the check, so it is deleted again.
  case "$dialogs" in
    "") ;;
    null) "$adb" -s "$serial" shell settings delete global hide_error_dialogs </dev/null >/dev/null || restored=1 ;;
    *) "$adb" -s "$serial" shell settings put global hide_error_dialogs "$dialogs" </dev/null >/dev/null || restored=1 ;;
  esac
  [ -z "$dialogs" ] || [ "$restored" = 0 ] || echo "FAIL could not put hide_error_dialogs back to \"$dialogs\" on $serial: set it by hand" >&2
  probe="" relay="" share="" dialogs=""  # once: the EXIT trap runs it again
}
trap 'stop; [ "$restored" = 0 ] || exit 1' EXIT

case "$platform" in
  ios)
    udid="${UDID:-$(xcrun simctl list devices booted | sed -nE 's/.*\(([0-9A-F-]{36})\) \(Booted\).*/\1/p' | head -1)}"
    [ -n "$udid" ] || { echo "no booted iOS simulator" >&2; exit 2; }
    derived="${DSH_DERIVED:-$APP/ios/build/derived}"
    [ -d "$APP/ios/DSH.xcodeproj" ] || { echo "no ios/DSH.xcodeproj: run nsh-app/ios/build.sh first" >&2; exit 2; }
    # The probe runs in the simulator, which may not write to the checkout (macOS keeps it off removable volumes):
    # it works in the simulator's own data folder, which the relay below keeps in step with $OUT.
    share="$HOME/Library/Developer/CoreSimulator/Devices/$udid/data/tmp/dsh-header-probe"
    rm -rf "$share"; mkdir -p "$share"
    TEST_RUNNER_DSH_PROBE_DIR="$share" xcodebuild test -quiet -project "$APP/ios/DSH.xcodeproj" -scheme DSH \
      -destination "platform=iOS Simulator,id=$udid" -derivedDataPath "$derived" \
      -only-testing:DSHUITests/HeaderProbe/testProbe > "$OUT/probe.log" 2>&1 &
    probe=$!
    for _ in $(seq 1 600); do [ -f "$share/ready.json" ] && break; kill -0 "$probe" 2>/dev/null || break; sleep 1; done
    [ -f "$share/ready.json" ] || { cat "$OUT/probe.log" >&2; echo "the iOS probe did not start" >&2; exit 1; }
    # Each screenshot the test takes becomes a marker for the probe; each measurement comes back beside it.
    (
      while [ ! -f "$OUT/stop" ]; do
        for png in "$OUT"/*.png; do
          [ -f "$png" ] || continue
          name="$(basename "$png")"
          [ -f "$share/$name" ] || : > "$share/$name"
          json="${name%.png}.json"
          [ ! -f "$share/$json" ] || [ -f "$OUT/$json" ] || cp "$share/$json" "$OUT/$json"
        done
        sleep 0.3
      done
    ) &
    relay=$!
    export NSH_TEST_DEVICE="$udid"
    ;;
  android)
    adb="${ADB:-adb}"
    serial="${ANDROID_SERIAL:-$("$adb" devices | awk 'NR>1 && $2=="device" {print $1; exit}')}"
    [ -n "$serial" ] || { echo "no Android device" >&2; exit 2; }
    # nsh test runs the app on the first device adb lists, whatever ANDROID_SERIAL says: the probe must watch that one.
    first="$("$adb" devices | awk 'NR>1 && $2=="device" {print $1; exit}')"
    [ "$first" = "$serial" ] || { echo "nsh test would run on $first, not $serial: leave only $serial connected" >&2; exit 2; }
    export ANDROID_SERIAL="$serial"
    dpi=$("$adb" -s "$serial" shell wm density | tr -d '\r' | awk -F': ' '/Override/ {o=$2} /Physical/ {p=$2} END {print o ? o : p}')
    python3 -c "print(${dpi} / 160)" > "$OUT/density.txt"
    dump() { "$adb" -s "$serial" exec-out uiautomator dump /dev/tty </dev/null 2>/dev/null | sed -n 's/.*\(<?xml.*<\/hierarchy>\).*/\1/p'; }
    ack() { "$adb" -s "$serial" shell input keyevent KEYCODE_F12 </dev/null; }
    wait_menu() {
      local deadline=$((SECONDS + 8)) frame shown
      while [ "$SECONDS" -lt "$deadline" ]; do
        frame=$(dump) && [ -n "$frame" ] || continue
        case "$frame" in *'resource-id="header-menu"'*) shown=true ;; *) shown=false ;; esac
        [ "$shown" != "$1" ] || return 0
      done
      return 1
    }
    # A slow emulator's launcher or System UI can put "<name> isn't responding" over the screen, also while the test
    # builds the runtime (16 minutes on a runner) and with the app open. So the check turns Android's error dialogs off
    # for its run (hide_error_dialogs, put back at the end): Android then shows no dialog, and may kill the app that
    # is not responding instead of waiting. Our app's own ANRs still fail the check, from the am_anr events below. A dialog already open stays: before the test only,
    # while no app of ours runs, tap Wait on it (header-check.py anr confirms it is the system's, for the launcher or
    # System UI). During the test the probe never taps for it: the dump keeps it, a screenshot shows the screen, and
    # header-check.py fails that marker with what the dump shows.
    clear_system_anr() {
      local d btn
      for _ in 1 2 3; do
        d="$(mktemp)"; dump > "$d"
        btn=""; [ ! -s "$d" ] || btn="$(python3 "$ROOT/tools/header-check.py" anr "$d")"
        rm -f "$d"
        [ -n "$btn" ] || return 0
        echo "header-check: tapping Wait on a launcher or System UI \"isn't responding\" dialog before the test" >&2
        "$adb" -s "$serial" shell input tap $btn </dev/null
        sleep 2
      done
    }
    # Start only once Android has booted, and with no ANR dialog left from booting.
    for _ in $(seq 1 150); do
      [ "$("$adb" -s "$serial" shell getprop sys.boot_completed </dev/null | tr -d '\r')" = 1 ] && break
      sleep 2
    done
    [ "$("$adb" -s "$serial" shell getprop sys.boot_completed </dev/null | tr -d '\r')" = 1 ] || { echo "Android did not finish booting" >&2; exit 2; }
    sleep 5
    before="$("$adb" -s "$serial" shell settings get global hide_error_dialogs </dev/null | tr -d '\r')" \
      && [ -n "$before" ] || { echo "could not read hide_error_dialogs on $serial" >&2; exit 2; }
    dialogs="$before"
    "$adb" -s "$serial" shell settings put global hide_error_dialogs 1 </dev/null
    # The ANR events read at the end must be this run's: no check without a cleared log.
    "$adb" -s "$serial" logcat -b events -c </dev/null || { echo "could not clear the events log on $serial" >&2; exit 2; }
    clear_system_anr
    (
      while [ ! -f "$OUT/stop" ]; do
        for png in "$OUT"/*.png; do
          [ -f "$png" ] || continue
          case "$png" in *.screen.png) continue ;; esac  # the probe's own screenshot of a covered screen, not a marker
          xml="${png%.png}.xml"
          [ -f "$xml" ] && continue
          sleep 1  # the screenshot is taken; let the frame after it settle
          # What has focus, kept beside the dump for the reader; the probe takes no input of its own for it.
          "$adb" -s "$serial" shell dumpsys window </dev/null | tr -d '\r' | grep -E 'mCurrentFocus|mFocusedApp' > "${png%.png}.focus.txt" || true
          dump > "$xml.part" || true
          if [ -s "$xml.part" ]; then mv "$xml.part" "$xml"; else rm -f "$xml.part"; continue; fi
          # A dump without the app, or with a system dialog over it: keep the dump and focus, send no taps onto it
          # (header-check.py fails the marker with what the dump shows).
          covered="$(python3 "$ROOT/tools/header-check.py" covered "$xml")"
          if [ -n "$covered" ]; then
            "$adb" -s "$serial" exec-out screencap -p > "${png%.png}.screen.png" </dev/null 2>/dev/null || rm -f "${png%.png}.screen.png"
            echo "header-check: $(basename "${png%.png}"): $covered; no taps sent" >&2
            ack; continue
          fi
          # The chats page itself (<page>-<connection>-<scheme>): tap ⋯ near its edges and inside its hit slop, and
          # look for the menu after each; Back closes it before the test goes on.
          name="$(basename "${png%.png}")"
          # The ⋯ menu open (menu-again-<scheme>): two taps on ⋯ well within 300 ms of each other, from two
          # `input` processes started 0.1 s apart, must close the menu and open it again (0.1.22 ignored the second).
          # Each `input` exit code is kept, and the dump after them has the app's trace of what ⋯ and its menu saw.
          case "$name" in menu-again-*)
            read -r x y < <(python3 "$ROOT/tools/header-check.py" center "$xml" "$(cat "$OUT/density.txt")")
            before=$(python3 "$ROOT/tools/header-check.py" presses "$xml")
            read -r first second < <("$adb" -s "$serial" shell "input tap $x $y & p=\$!; sleep 0.1; input tap $x $y; b=\$?; wait \$p; echo \$? \$b" </dev/null | tr -d '\r')
            double="${png%.png}.double.xml"
            deadline=$((SECONDS + 10))
            while [ "$SECONDS" -lt "$deadline" ]; do
              dump > "$double.part" && [ -s "$double.part" ] || continue
              mv "$double.part" "$double"
              [ "$(python3 "$ROOT/tools/header-check.py" presses "$double")" -lt "$((before + 2))" ] || break
            done
            rm -f "$double.part"
            printf '{"exits": [%s, %s]}\n' "${first:-null}" "${second:-null}" > "${png%.png}.double.json"
            ack; continue ;;
          esac
          case "$name" in chats-*-*) ;; *) ack; continue ;; esac
          [ "$(tr -cd - <<<"$name" | wc -c | tr -d ' ')" = 2 ] || { ack; continue; }
          taps="{"  # adb reads stdin: each call in this loop gets /dev/null so it leaves the tap list alone
          while IFS=$'\t' read -r label x y; do
            "$adb" -s "$serial" shell input tap "$x" "$y" </dev/null
            if wait_menu true; then
              opened=true
              "$adb" -s "$serial" shell input keyevent KEYCODE_BACK </dev/null
              wait_menu false || { echo "FAIL $name: menu did not close after Back at $label" >&2; exit 1; }
            else opened=false; fi
            taps="$taps\"$label\": $opened, "
          done < <(python3 "$ROOT/tools/header-check.py" taps "$xml" "$(cat "$OUT/density.txt")")
          printf '%s}\n' "${taps%, }" > "${png%.png}.taps.json"
          ack
        done
        sleep 0.3
      done
    ) &
    probe=$!
    ;;
  *) echo "usage: tools/header-check.sh ios|android" >&2; exit 2 ;;
esac

status=0
if [ "$platform" = ios ]; then
  # The iOS host follows the simulator's appearance, not the test's colorScheme: run each scheme's cases in it.
  before="$(xcrun simctl ui "$udid" appearance)"
  for scheme in light dark; do
    xcrun simctl ui "$udid" appearance "$scheme"
    (cd "$APP" && "$NSH" test --target ios --filter "$scheme," src/header.test.tsx) || status=1
  done
  xcrun simctl ui "$udid" appearance "$before"
else
  (cd "$APP" && "$NSH" test --target "$platform" src/header.test.tsx) || status=$?
fi
if [ "$platform" = android ]; then
  # Android handled every ANR itself during the run, with no dialog (hide_error_dialogs): say which, and fail on our
  # app's own. A log that cannot be read fails too: it is no evidence that no ANR happened.
  if events="$("$adb" -s "$serial" logcat -b events -d -s am_anr </dev/null)"; then
    anrs="$(grep am_anr <<<"$events" || true)"
    if [ -z "$anrs" ]; then echo "header-check: no ANR during the run (events log read)" >&2
    else printf 'header-check: ANRs during the run, handled by Android without a dialog:\n%s\n' "$anrs" >&2; fi
    # am_anr is [user,pid,process,flags,reason]: only the process counts; a launcher ANR's reason may name our app.
    if sed -n 's/.*am_anr *: \[[^,]*,[^,]*,\([^,]*\),.*/\1/p' <<<"$anrs" | grep -qE '^com\.longbridge\.nsh\.host(:.*)?$'; then
      echo "FAIL the app itself was not responding during the run" >&2; status=1
    fi
  else
    echo "FAIL could not read the events log on $serial, so ANRs during the run are unknown" >&2; status=1
  fi
fi
stop
[ "$restored" = 0 ] || status=1
python3 "$ROOT/tools/header-check.py" "$OUT" || status=1
exit "$status"
