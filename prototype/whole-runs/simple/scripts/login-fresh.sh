#!/bin/sh
# Returns once the Claude login is good for more than 70 minutes. Claude Code renews it itself in the last 5 minutes, when it is used.
left() { node -e 'const l=JSON.parse(require("fs").readFileSync(process.env.HOME+"/.claude/.credentials.json")).claudeAiOauth;console.log(Math.floor((l.expiresAt-Date.now())/6e4))'; }
while [ "$(left)" -lt 70 ]; do
  if [ "$(left)" -lt 4 ]; then (cd /tmp && claude -p "Say ok" --model claude-haiku-5-5 >/dev/null 2>&1); fi
  sleep 10
done
echo "minutes left: $(left)"
