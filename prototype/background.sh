# PROTOTYPE for issue 53. Shows what Paseo says of an agent whose turn ended while its background subagent works.
#   bash prototype/background.sh <project folder>
c() { node dev/paseo.ts --instance text cli "$@"; }
ws=$(c workspace create --isolation local --path "$1" --title background --json | node -pe 'const w=JSON.parse(require("fs").readFileSync(0));w.workspaceId??w.id')
id=$(c run --no-wait --provider claude/claude-opus-5-6 --mode auto --workspace "$ws" --title background --label deliverer/delivery=tool --json \
  'Start one subagent in the background that runs `sleep 20` and then reports the number of tests in this repo. End your turn while it works. When it is back, call the tool `deliverer_report` once with that number as the artifact.' \
  | node -pe 'const a=JSON.parse(require("fs").readFileSync(0));a.agentId??a.id')
for _ in $(seq 14); do
  sleep 3
  c ls --json | ID=$id node -pe 'const a=JSON.parse(require("fs").readFileSync(0)).find(a=>a.id===process.env.ID);JSON.stringify({at:new Date().toISOString().slice(11,19),status:a.status,backgroundWork:a.backgroundWork,waitingOn:a.waitingOn})'
done
grep "$id" .paseo-dev/text/paseo/proto-events.jsonl
