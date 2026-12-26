# bash dev/probe.sh <instance> <live|graceful|crash> <resume true|false> [hidden]
cd "$(dirname "$0")/.."
I=$1; P="node dev/paseo.ts --instance $I"; D=.paseo-dev/$I/paseo; LOG=$D/plugin-data/deliverer/probe.jsonl
mark() { echo "{\"event\":\"=== $1\"}" >> $LOG; }
run() { t=$1; p=$2; shift 2; $P cli run --provider fake --workspace "$W" --title "$t" --no-wait -q "$@" "$p"; }
child() { echo "create_agent {\"provider\":\"fake/default\",\"title\":\"$1\",\"initialPrompt\":\"$2\"${3:+,$3}}"; }
$P up --with fake >/dev/null || exit 1
node -e 'const f=process.argv[1],fs=require("fs"),c=JSON.parse(fs.readFileSync(f));c.agents.resumeOnStartup=process.argv[2]==="true";fs.writeFileSync(f,JSON.stringify(c,null,2))' $D/config.json "$3"
$P cli reload -q
ws() { $P cli workspace create --isolation local --path . --title "$1" --json | node -pe 'const w=JSON.parse(require("fs").readFileSync(0));w.id??w.workspaceId??w.workspace?.id'; }
HIDDEN=$4
hidden() { node -e 'const a=process.argv,fs=require("fs"),out=[];for(let i=3;i<a.length;i+=2)out.push({title:a[i],prompt:a[i+1]});fs.writeFileSync(a[1],JSON.stringify({workspace:a[2],agents:out}))' $D/plugin-data/deliverer/spawn.json "$W" "$@"; }
W=$(ws "Made-up work"); touch $D/plugin-data/deliverer/continue
if [ "$HIDDEN" ] && [ "$2" = live ]; then
  hidden parent-ok "$(child child-ok 'sleep 4000')" parent-fail "$(child child-fail 'fail usage limit reached')" parent-ask "$(child child-ask ask)" fails 'fail You have hit your limit'
  sleep 14
elif [ "$2" = live ]; then
  run parent-ok "$(child child-ok 'sleep 4000')"; run parent-fail "$(child child-fail 'fail usage limit reached')"
  run parent-ask "$(child child-ask ask)"; run parent-unsub "$(child child-unsub 'sleep 4000' '"subscribe":false')"
  F=$(run fails 'fail You have hit your limit'); H=$(run stopped 'sleep 600000'); A=$(run archived 'sleep 600000')
  sleep 7
  mark "human stops 'stopped', writes to 'fails', archives 'archived'"
  $P cli stop "$H" -q; $P cli send "$F" 'sleep 1000' --no-wait -q; $P cli archive "$A" --force -q
  sleep 3
  W=$(ws "Archived work"); run in-archived-ws 'sleep 600000' >/dev/null; sleep 1
  mark "workspace archived"; $P cli workspace archive "$W" --force 2>&1 | head -3 || true
  sleep 3
else
  if [ "$HIDDEN" ]; then hidden done 'sleep 10' mid-turn 'sleep 600000' parent "$(child child 'sleep 600000')"; sleep 2
  else run done 'sleep 10' >/dev/null; run mid-turn 'sleep 600000' >/dev/null; run asking ask >/dev/null
  run parent "$(child child 'sleep 600000')" >/dev/null
  fi
  sleep 4; mark RESTART
  if [ "$2" = crash ]; then kill -9 "$($P cli daemon status --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).workerPid')"; else $P cli restart -q >/dev/null; fi
  sleep 14
fi
mkdir -p probe-out; cp $LOG probe-out/$I.jsonl; $P down
