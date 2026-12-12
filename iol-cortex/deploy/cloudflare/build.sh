#!/bin/sh
# Arma public/cortex con la UI final y reescribe URLs a /cortex/... (sin 127.0.0.1 ni puertos).
set -e
cd "$(dirname "$0")"; R=../..
rm -rf public; mkdir -p public/cortex/data data
(cd $R && bun src/cloud/export.ts deploy/cloudflare/data/replay.json && bun src/cloud/export-lab.ts deploy/cloudflare/data/lab.json)
cp -R $R/data/market public/cortex/data/
cp $R/out/matrix.json $R/out/desk.json public/cortex/ 2>/dev/null || true
cp $R/node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js public/cortex/charts.js
cp $R/src/desk/desk.css public/cortex/
rw() { sed -e 's#http://127.0.0.1:3422/api/#/cortex/api/#g' -e 's#http://127.0.0.1:3422/#/cortex/asistente#g' \
  -e 's#http://127.0.0.1:3420/#/cortex/oficina#g' -e 's#"/api/#"/cortex/api/#g' -e "s#'/api/#'/cortex/api/#g" \
  -e 's#"/matrix.json"#"/cortex/matrix.json"#g' -e 's#"/live.html"#"/cortex/live"#g' -e 's#"/charts.js"#"/cortex/charts.js"#g' \
  -e 's#"/matrix.js"#"/cortex/matrix.js"#g' -e 's#"/desk.css"#"/cortex/desk.css"#g' "$1" > "$2"; }
rw $R/src/desk/matrix.html public/cortex/index.html
rw $R/src/desk/matrix.js public/cortex/matrix.js
rw $R/src/live/live.html public/cortex/live.html
rw $R/src/concierge/index.html public/cortex/asistente.html
# Fixture de conversaciones del asistente (lectura).
node -e '
const fs=require("fs");const p=process.argv[1];const out=[];
if(fs.existsSync(p))for(const l of fs.readFileSync(p,"utf8").split("\n"))try{if(l)out.push(JSON.parse(l))}catch{}
fs.writeFileSync("data/convlog.json",JSON.stringify(out.slice(-400)))' $R/out/concierge/log.jsonl
cp $R/config/assistant.yaml data/ 2>/dev/null || true
grep -l "127.0.0.1" public/cortex/*.html public/cortex/*.js || echo "sin 127.0.0.1"
python3 inject.py public/cortex/live.html
cp cloud.js public/cortex/cloud.js; cp data/lab.json public/cortex/lab.json
python3 - <<'PY'
p='public/cortex/index.html'; s=open(p).read()
s=s.replace('<script defer src="/cortex/matrix.js"></script>','<script defer src="/cortex/matrix.js"></script>\n    <script defer src="/cortex/cloud.js"></script>',1); open(p,'w').write(s)
p='public/cortex/matrix.js'; s=open(p).read()
s=s.replace('"agentes", "convs"]','"agentes", "convs", "historico"]',1)
s=s.replace('const url = "/cortex/oficina"','const url = "about:blank"',1); open(p,'w').write(s)
PY
