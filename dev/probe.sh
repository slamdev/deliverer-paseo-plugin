# Throwaway: the restart cases of the research, against this worktree's own throwaway Paseo.
cd "$(dirname "$0")/.."
P="node dev/paseo.ts"
D=.paseo-dev/default/paseo
LOG=$D/plugin-data/deliverer/probe.jsonl
start() { # <title> <prompt> [label…]
  t=$1; p=$2; shift 2
  $P cli run --provider fake --workspace "$W" --title "$t" --label probe=true "$@" --no-wait -q "$p"
}
snapshot() { $P cli run --provider fake --workspace "$W" --title driver --label probe=true -q "probe_act {\"do\":\"snapshot\",\"why\":\"$1\"}" >/dev/null; }
mark() { $P cli run --provider fake --workspace "$W" --title driver --label probe=true -q 'probe_act {"do":"mark"}' >/dev/null; }
crash() { # only ever the worker that this throwaway's own home names
  kill -9 "$($P cli daemon status --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).workerPid')"
}
resume() { # true|false
  node -e 'const f=process.argv[1],fs=require("fs"),c=JSON.parse(fs.readFileSync(f));c.agents.resumeOnStartup=process.argv[2]==="true";fs.writeFileSync(f,JSON.stringify(c,null,2))' $D/config.json "$1"
  $P cli reload -q
}
up() { $P up --with fake >/dev/null; W=$($P cli workspace create --isolation local --path . --title "Made-up work" --json | node -pe 'const w=JSON.parse(require("fs").readFileSync(0));w.id??w.workspaceId??w.workspace?.id'); }
healthy() { until $P cli ls -q >/dev/null 2>&1; do sleep 0.3; done; }
