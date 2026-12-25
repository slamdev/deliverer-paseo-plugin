# bash dev/probe-restart.sh <graceful|crash> <resume true|false>
. "$(dirname "$0")/probe.sh"
up
resume "$2"
start done 'tools' >/dev/null
start mid-turn 'sleep 600000' --label probe/second="${3:-none}" >/dev/null
start asking 'ask' --label probe/block="${BLOCK:-false}" >/dev/null
start mid-tool 'probe_wait {"ms":600000}' >/dev/null
start parent 'create_agent {"provider":"fake/default","title":"child","labels":{"probe":"true"},"initialPrompt":"sleep 600000"}' >/dev/null
sleep 3
mark
[ "$4" = cli ] && echo "$PWD/node_modules/@getpaseo/cli/bin/paseo" > "$(dirname "$LOG")/cli"
snapshot before
echo '{"event":"=== RESTART"}' >> $LOG
if [ "$1" = crash ]; then crash; else $P cli restart -q >/dev/null; fi
healthy
sleep 9
echo '{"event":"=== TRIGGER: a new agent"}' >> $LOG
snapshot after
cp $LOG "$OUT/$1-resume-$2-${3:-none}${4:+-$4}.jsonl"
$P down
