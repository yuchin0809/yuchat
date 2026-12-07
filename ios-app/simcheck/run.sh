#!/bin/bash
# シミュレーターで、アプリを起動して確かめる（simcheck.js が自動で操作する）。ストア用の画面も撮る。
# 使い方：run.sh <App.app のパス> <iphone|ipad> <出力フォルダ>
set -e
APP="$1"; KIND="$2"; OUT="$3"
mkdir -p "$OUT/raw"
# 6.9 インチの iPhone（Pro Max）／13 インチの iPad Pro を選ぶ（ストアの画面の大きさに合わせる）
DEV=$(xcrun simctl list devices available -j | KIND="$KIND" python3 -c '
import json, os, sys
d = json.load(sys.stdin)["devices"]
want = os.environ["KIND"]
c = [(rt, x["udid"], x["name"]) for rt, xs in d.items() if "iOS" in rt for x in xs]
if want == "iphone": c = [t for t in c if t[2].startswith("iPhone") and "Pro Max" in t[2]] or [t for t in c if t[2].startswith("iPhone")]
else: c = [t for t in c if t[2].startswith("iPad Pro") and "13" in t[2]] or [t for t in c if t[2].startswith("iPad")]
c.sort(key=lambda t: (t[0], t[2])); print(c[-1][1])')
echo "device($KIND): $(xcrun simctl list devices | grep "$DEV" | head -1)"
xcrun simctl boot "$DEV" || true
xcrun simctl bootstatus "$DEV" -b
xcrun simctl status_bar "$DEV" override --time "9:41" --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 || true
xcrun simctl install "$DEV" "$APP"
R="$OUT/report.log"; : > "$R"
# アプリからの結果の受け口（127.0.0.1:8899）
python3 -c '
import http.server, sys
out = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        open(out, "ab").write(self.rfile.read(n) + b"\n")
        self.send_response(204); self.send_header("Access-Control-Allow-Origin", "*"); self.end_headers()
    def do_GET(self):   # /ack/<名前>：その画面を撮り終わったか（撮り終わるまで、アプリは待つ）
        import os
        name = self.path.rsplit("/", 1)[-1]
        ok = os.path.exists(os.path.join(sys.argv[2], name + ".done"))
        self.send_response(200 if ok else 404); self.send_header("Access-Control-Allow-Origin", "*"); self.end_headers()
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 8899), H).serve_forever()
' "$R" "$OUT/raw" &
SRV=$!
xcrun simctl launch --console-pty --terminate-running-process "$DEV" jp.yuchat.app > "$OUT/app.log" 2>&1 &
done_shots=""
for i in $(seq 1 420); do
  sleep 1
  # 「SIMCHECK SHOT 名前」が来たら、その画面を撮る（アプリは撮るあいだ待っている）
  for s in $(grep -a -o "SIMCHECK SHOT [a-z0-9-]*" "$R" 2>/dev/null | awk '{print $3}'); do
    case " $done_shots " in *" $s "*) ;; *)
      for t in 1 2 3; do xcrun simctl io "$DEV" screenshot "$OUT/raw/$s.png" >/dev/null 2>&1 && [ -s "$OUT/raw/$s.png" ] && { echo "shot: $s"; break; }; echo "shot retry: $s"; sleep 1; done
      : > "$OUT/raw/$s.done"
      done_shots="$done_shots $s";; esac
  done
  [ $((i % 20)) -eq 0 ] && xcrun simctl io "$DEV" screenshot "$OUT/progress-$(printf %03d $i).png" >/dev/null 2>&1 || true
  grep -a -q "SIMCHECK DONE" "$R" 2>/dev/null && break
done
sleep 2; xcrun simctl io "$DEV" screenshot "$OUT/final.png" >/dev/null 2>&1 || true
kill $SRV 2>/dev/null || true
echo "---- アプリからの結果（$KIND）"; grep -v "SIMCHECK state" "$R" | tail -150
sips -Z 420 "$OUT/final.png" --out /tmp/small.png >/dev/null 2>&1 && sips -s format jpeg -s formatOptions 55 /tmp/small.png --out /tmp/small.jpg >/dev/null 2>&1 && { echo "SHOT-BEGIN $KIND"; base64 -i /tmp/small.jpg | tr -d '\n'; echo; echo "SHOT-END"; } || true
xcrun simctl shutdown "$DEV" || true
grep -a -q "SIMCHECK RESULT OK" "$R" || { echo "::error::シミュレーター（$KIND）での確認に失敗しました"; exit 1; }
