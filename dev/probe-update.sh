# bash dev/probe-update.sh: an installed plugin is updated while an agent works, then removed.
. "$(dirname "$0")/probe.sh"
up
R=$OUT/plugin-repo; rm -rf "$R"; mkdir -p "$R"
cp -r paseo-plugin.json index.server.ts server shared "$R"; rm -f "$R"/*/tsconfig.json
G="git -C $R -c user.name=probe -c user.email=probe@example.invalid"
$G init -q -b main; $G add -A; $G commit -qm one
$P cli plugin remove deliverer -q
$P cli plugin install "file://$R"
where() { ls -d $D/plugins/deliverer/*; ls $D/plugin-settings/deliverer $D/plugin-data/deliverer; }
mkdir -p $D/plugin-settings/deliverer; echo '{"version":1,"values":{"note":"kept"}}' > $D/plugin-settings/deliverer/probe.json
touch $(ls -d $D/plugins/deliverer/*/)/written-by-plugin
where
start works 'probe_wait {"ms":60000}' >/dev/null
sleep 1
echo '// two' >> "$R/index.server.ts"; $G commit -qam two
echo '{"event":"=== UPDATE"}' >> $LOG
$P cli plugin update deliverer --yes
where; ls $D/plugins/deliverer/*/ | grep written || echo "file in the plugin's own folder: gone"
snapshot updated
cp $LOG "$OUT/update.jsonl"
echo "-- remove"; $P cli plugin remove deliverer -q; ls $D/plugins $D/plugin-settings $D/plugin-data/deliverer
$P down
