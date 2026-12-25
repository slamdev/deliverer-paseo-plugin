# PROTOTYPE for issue 53. Condenses Claude's own transcript of a run: python3 -I transcript.py <instance home> <project part> [chars]
import json, sys, glob, os
home, part = sys.argv[1], sys.argv[2]
limit = int(sys.argv[3]) if len(sys.argv) > 3 else 700
for f in sorted(glob.glob(f"{home}/.claude/projects/*{part}*/**/*.jsonl", recursive=True), key=os.path.getmtime):
    side = "/subagents/" in f
    print("=====", "SUBAGENT" if side else "MAIN", os.path.basename(f))
    for line in open(f):
        d = json.loads(line)
        if d.get("type") not in ("user", "assistant"): continue
        c = d["message"]["content"]
        who = d["type"].upper()
        for b in ([{"type": "text", "text": c}] if isinstance(c, str) else c):
            if b["type"] == "text": print(f"[{who}] {b['text'][:limit]}")
            elif b["type"] == "tool_use": print(f"[TOOL] {b['name']} {json.dumps(b['input'], ensure_ascii=False)[:limit]}")
            elif b["type"] == "tool_result":
                t = b["content"] if isinstance(b["content"], str) else " ".join(x.get("text", "") for x in b["content"])
                print(f"[RESULT{' ERROR' if b.get('is_error') else ''}] {t[:160]!r}")
