# bash dev/probe-reload.sh: the plugin reloads and is switched off and on, and the daemon keeps running.
. "$(dirname "$0")/probe.sh"
up
start tool-ignores-abort 'probe_wait {"ms":8000}' >/dev/null
start tool-ignores-abort-1s 'probe_wait {"ms":3000}' >/dev/null
start tool-obeys-abort 'probe_wait {"ms":8000,"obey":true}' >/dev/null
start calls-later 'sleep 6000
probe_wait {"ms":10}' >/dev/null
start calls-throughout "$(for i in $(seq 1 60); do echo 'probe_wait {"ms":100}'; done)" >/dev/null
start asking 'ask' >/dev/null
sleep 1
echo '{"event":"=== RELOAD"}' >> $LOG
time $P reload
echo '{"event":"=== RELOADED"}' >> $LOG
sleep 7
echo '{"event":"=== NO TRIGGER YET"}' >> $LOG
snapshot reloaded
start unheard 'sleep 2000' >/dev/null
$P cli plugin disable deliverer -q
sleep 3
$P cli plugin enable deliverer -q
echo '{"event":"=== SWITCHED OFF AND ON"}' >> $LOG
snapshot "off and on"
cp $LOG "$OUT/reload.jsonl"
$P down
