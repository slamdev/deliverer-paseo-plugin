#!/usr/bin/env bash
# Runs `paseo plugin` install, update and rollback against throwaway Git and npm sources in an
# isolated daemon. Needs git, npm, curl, python3, and the Paseo and verdaccio CLIs:
#   PASEO_BIN=<path> VERDACCIO_BIN=<path> ./prove.sh
# PRIVATE_REPO=owner/repo adds a read-only check that the daemon can clone it with this user's gh login.
set -uo pipefail
PASEO_BIN=${PASEO_BIN:-$(command -v paseo)}
VERDACCIO_BIN=${VERDACCIO_BIN:-$(command -v verdaccio)}
REAL_HOME=$HOME
for name in $(compgen -e | grep '^PASEO_' | grep -v '^PASEO_BIN$'); do unset "$name"; done

T=$(mktemp -d); PIDS=()
finish() { for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null; done; wait 2>/dev/null; rm -rf "$T"; }
trap finish EXIT
port() { python3 -Ic 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }
await() { for _ in $(seq 150); do "$@" >/dev/null 2>&1 && return 0; sleep 0.2; done; echo "TIMEOUT: $*"; exit 1; }
say() { printf '\n## %s\n' "$*"; }

export HOME=$T/home; mkdir -p "$HOME"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test
PHOME=$T/paseo; mkdir -p "$PHOME"; DPORT=$(port); RPORT=$(port)
printf '{"version":1,"pluginsEnabled":true}\n' > "$PHOME/config.json"

write_plugin() { # dir id version
  mkdir -p "$1"
  printf '{"id":"%s","requirements":{"paseo":">=0.22.4"}}\n' "$2" > "$1/paseo-plugin.json"
  printf '{"name":"@acme/%s","version":"%s"}\n' "$2" "$3" > "$1/package.json"
  printf 'export default function contribute() { console.log("running %s"); return () => {}; }\n' "$3" > "$1/index.server.ts"
}

# --- Git source: v1.0.0, v1.1.0, then unreleased work on main; `release` follows the newest tag.
R=$T/repo; git init -q -b main "$R"; g() { git -C "$R" "$@"; }
g config uploadpack.allowFilter true
commit() { write_plugin "$R" "$1" "$2"; g add .; g commit -qm "$2"; }
commit gitdemo 1.0.0; g tag -a v1.0.0 -m v1.0.0; g branch release
commit gitdemo 1.1.0; g tag -a v1.1.0 -m v1.1.0; g branch -f release
commit gitdemo 1.2.0-unreleased

# --- npm sources: A needs a login (private registry), B is open (public registry).
verdaccio() { # name port access
  mkdir -p "$T/$1"
  printf 'storage: ./s\nauth: {htpasswd: {file: ./htpasswd}}\nuplinks: {}\npackages: {"**": {access: %s, publish: $authenticated}}\nlog: {type: stdout, level: error}\n' "$3" > "$T/$1/config.yaml"
  "$VERDACCIO_BIN" -c "$T/$1/config.yaml" -l "127.0.0.1:$2" > "$T/$1.log" 2>&1 & PIDS+=($!)
  await curl -sf "http://127.0.0.1:$2/-/ping"
  curl -s -XPUT -H 'content-type: application/json' -d '{"name":"u","password":"throwaway-pw"}' \
    "http://127.0.0.1:$2/-/user/org.couchdb.user:u" | python3 -Ic 'import json,sys; print(json.load(sys.stdin)["token"])' > "$T/$1.token"
}
A=$(port); B=$(port); verdaccio a "$A" '$authenticated'; verdaccio b "$B" '$all'
npmrc() { printf '@acme:registry=http://127.0.0.1:%s/\n//127.0.0.1:%s/:_authToken=%s\n' "$1" "$1" "$(cat "$T/$2.token")"; }
npmrc "$A" a > "$T/a.npmrc"; npmrc "$B" b > "$T/b.npmrc"
no_login() { grep -v _authToken "$T/$1.npmrc" > "$HOME/.npmrc"; }
publish() { # registry version [tag]
  rm -rf "$T/pkg"; write_plugin "$T/pkg" npmdemo "$2"
  (cd "$T/pkg" && npm publish --userconfig "$T/$1.npmrc" --tag "${3:-latest}" >"$T/publish.log" 2>&1) || cat "$T/publish.log"
}
publish a 1.0.0

# --- static plugin registry whose records pin a commit of the Git source.
mkdir -p "$T/reg/plugins/acme"
pin() { printf '{"id":"acme/gitdemo","artifact":{"kind":"git","remote":"file://%s","commit":"%s"}}' "$R" "$(g rev-parse "$1^{commit}")" > "$T/reg/plugins/acme/gitdemo.json"; }
pin v1.0.0
python3 -I -m http.server "$RPORT" --bind 127.0.0.1 --directory "$T/reg" >/dev/null 2>&1 & PIDS+=($!)

DAEMON_ENV=("PASEO_LISTEN=127.0.0.1:$DPORT" PASEO_RELAY_ENABLED=false "PASEO_PLUGIN_REGISTRY=http://127.0.0.1:$RPORT")
[ -n "${PRIVATE_REPO:-}" ] && DAEMON_ENV+=(GIT_CONFIG_GLOBAL="$REAL_HOME/.gitconfig" GH_CONFIG_DIR="$REAL_HOME/.config/gh")
env "${DAEMON_ENV[@]}" "$PASEO_BIN" daemon run --home "$PHOME" > "$T/daemon.log" 2>&1 & PIDS+=($!)
p() { "$PASEO_BIN" plugin "$@" --host "127.0.0.1:$DPORT" </dev/null 2>&1 | grep -v '^Trusting plugin code'; }
ready() { "$PASEO_BIN" plugin ls --json --host "127.0.0.1:$DPORT" </dev/null; }
await ready

field() { python3 -Ic 'import json,sys; d=[x for x in json.load(sys.stdin) if x["id"]==sys.argv[1]]; print((d[0].get("installation") or {}).get("currentRevision"), d[0]["status"], d[0]["path"]) if d else print("not installed - -")' "$1"; }
state() { # id: installed revision, status, version in package.json
  read -r revision status path < <(ready | field "$1")
  version=$(python3 -Ic 'import json,sys; print(json.load(open(sys.argv[1]+"/package.json"))["version"])' "$path" 2>/dev/null)
  echo "=> $1: version=${version:--} revision=${revision:0:12} status=$status"
}
run() { echo "\$ paseo plugin $*"; p "$@" --json > "$T/out"; python3 -I - "$T/out" <<'PY'
import json,sys
raw=open(sys.argv[1]).read()
try: d=json.loads(raw[min(i for i in (raw.find("["),raw.find("{")) if i>=0):])
except Exception: print("  "+raw.strip()[:500]); sys.exit()
for x in d if isinstance(d,list) else [d]:
    e=x.get("error"); e=e.get("message") if isinstance(e,dict) else e
    print("  "+" ".join(str(v) for v in (x.get("id"),x.get("outcome") or x.get("status"),(e or "")[:400]) if v))
PY
}

say "tags: v1.0.0=$(g rev-parse --short=12 'v1.0.0^{}') v1.1.0=$(g rev-parse --short=12 'v1.1.0^{}') main=$(g rev-parse --short=12 main)"
say "G1 Git, installed at --ref v1.0.0, plain update"
run install "git:file://$R" --ref v1.0.0; state gitdemo
run update gitdemo --yes; state gitdemo
say "G2 Git, explicit tag, forwards and backwards"
run update gitdemo --ref v1.0.0; state gitdemo
run update gitdemo --ref v1.1.0; state gitdemo
run update gitdemo --ref v1.0.0; state gitdemo
say "G3 Git, a release branch as the fixed ref"
run update gitdemo --ref release --check
run update gitdemo --ref release; state gitdemo
run update gitdemo --ref release
say "G4 Git, a release that does not start"
g switch -q release; printf 'export default function contribute() { throw new Error("broken release"); }\n' > "$R/index.server.ts"
g commit -qam broken; g tag v1.1.1; g switch -q main
run update gitdemo --ref v1.1.1; state gitdemo
say "G5 Git, history replaced before going public: old commits are gone from the remote"
g switch -q --orphan fresh; commit gitdemo 2.0.0; g tag v2.0.0; g branch -D -q main release; g branch -m main
g tag -d v1.0.0 v1.1.0 v1.1.1 >/dev/null; g reflog expire --expire=now --all; g gc -q --prune=now
state gitdemo
run update gitdemo --yes; state gitdemo
run update gitdemo --ref v1.1.0; state gitdemo

say "N1 npm private registry without credentials, then with"
no_login a; run install npm:@acme/npmdemo
cp "$T/a.npmrc" "$HOME/.npmrc"
run install npm:@acme/npmdemo@1.0.0; state npmdemo
say "N2 npm, next release, prerelease ignored, rollback, and the update after a rollback"
publish a 1.1.0; publish a 1.2.0-beta.0 next
run update npmdemo --yes; state npmdemo
run update npmdemo --version 1.0.0; state npmdemo
run update npmdemo --yes; state npmdemo
say "N3 npm, latest moved back to an older version"
npm dist-tag add @acme/npmdemo@1.0.0 latest --userconfig "$T/a.npmrc" >/dev/null 2>&1
run update npmdemo --yes; state npmdemo
say "N4 npm, same package name moved to an open registry, no login left on the host"
mkdir -p "$PHOME/plugin-settings/npmdemo" "$PHOME/plugin-data/npmdemo"
touch "$PHOME/plugin-settings/npmdemo/marker" "$PHOME/plugin-data/npmdemo/marker"
kept() { (cd "$PHOME" && ls -d plugin-settings/npmdemo/marker plugin-data/npmdemo/marker 2>/dev/null | tr '\n' ' '); }
publish b 1.2.0; no_login b
run update npmdemo --yes; state npmdemo
echo "kept by update: $(kept)"

say "S1 switching source kind, and what remove deletes"
run update npmdemo --ref main
run install npm:@acme/npmdemo
run remove npmdemo
echo "kept by remove: $(kept)"

say "R1 own registry pinning commits of the Git source"
run remove gitdemo
commit gitdemo 2.1.0; g tag v2.1.0; commit gitdemo 2.2.0-unreleased
pin v2.0.0; run install acme/gitdemo; state gitdemo
pin v2.1.0; run update gitdemo --yes; state gitdemo
pin v2.0.0; run update gitdemo --yes; state gitdemo
run update gitdemo --ref v2.0.0

if [ -n "${PRIVATE_REPO:-}" ]; then
  say "P1 private GitHub repo through this user's gh login (no manifest there yet, so it stops after the clone)"
  run install "git:$PRIVATE_REPO"
  echo "same clone without a login: $(cd "$T" && GIT_TERMINAL_PROMPT=0 git ls-remote "https://github.com/$PRIVATE_REPO.git" HEAD 2>&1 | head -1)"
fi
say "done in ${SECONDS}s, Paseo $("$PASEO_BIN" --version)"
