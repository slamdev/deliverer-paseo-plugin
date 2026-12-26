# [AGENT=claude] bash dev/probe.sh <instance> <scenario>…   Runs the scenarios with the fake agent; the log goes to probe-out/.
cd "$(dirname "$0")/.."
I=$1; shift; P="node dev/paseo.ts --instance $I"; D=.paseo-dev/$I/paseo/plugin-data/deliverer
$P up --with ${AGENT:-fake} >/dev/null || { $P logs; exit 1; }
ws() { $P cli workspace create --isolation local --path . --title "$1" --json | node -pe 'const w=JSON.parse(require("fs").readFileSync(0));w.id??w.workspaceId??w.workspace?.id'; }
W=$(ws "Made-up work"); O=$(ws "Other workspace")
node -e 'const [,f,workspace,other,...scenarios]=process.argv;require("fs").writeFileSync(f,JSON.stringify({workspace,other,scenarios}))' $D/run.json "$W" "$O" "$@"
for _ in $(seq 550); do [ -e $D/done ] && break; [ -e $D/person ] && { A=$(cat $D/person); rm $D/person; $P cli send "$A" "Carry on, writes the person." --no-wait -q; }; sleep 1; done
mkdir -p probe-out; cp $D/probe.jsonl probe-out/$I.jsonl; $P down
