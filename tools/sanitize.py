"""Makes an exported n8n workflow safe to publish.

Usage: python tools/sanitize.py <exported workflow.json> workflow/gmout-b1.json

- removes credential references (n8n asks you to pick your own on import)
- removes pinned test data and the n8n instance id
- gives the form new webhook ids
- replaces Google Sheet / Doc ids with placeholders
- points Google Sheets nodes at tabs by name ("Companies", "Leads") instead of
  by the internal tab id of one particular spreadsheet
- fails if anything that looks like a key, token or Google file id is left
"""
import json
import re
import sys
import uuid

src, dst = sys.argv[1], sys.argv[2]
wf = json.load(open(src, encoding="utf-8"))

GOOGLE_FILE = re.compile(r"(docs\.google\.com/(?:document|spreadsheets)/d/)([A-Za-z0-9_-]{25,})")

wf["name"] = "GMOUT B1: from company list to outreach drafts"
wf["pinData"] = {}
wf["meta"] = {}
wf.pop("id", None)
wf.pop("versionId", None)
wf["active"] = False

wired = set()
for source, kinds in wf["connections"].items():
    for outs in kinds.values():
        for branch in outs:
            for c in branch or []:
                wired.update((source, c["node"]))
dropped = [n["name"] for n in wf["nodes"] if n["name"] not in wired and not n["type"].endswith("stickyNote")]
wf["nodes"] = [n for n in wf["nodes"] if n["name"] not in dropped]
for name in dropped:
    wf["connections"].pop(name, None)
if dropped:
    print("dropped unconnected nodes:", ", ".join(dropped))

for n in wf["nodes"]:
    n.pop("credentials", None)
    if "webhookId" in n:
        n["webhookId"] = str(uuid.uuid4())
        opts = n.get("parameters", {}).get("options", {})
        if "path" in opts:
            opts["path"] = n["webhookId"]
    p = n.get("parameters", {})
    if n["type"].endswith("googleSheets"):
        sheet = p.get("sheetName", {})
        tab = sheet.get("cachedResultName")
        if tab:
            p["sheetName"] = {"__rl": True, "mode": "name", "value": tab}
        doc = p.get("documentId", {})
        doc.pop("cachedResultUrl", None)
        doc.pop("cachedResultName", None)


def scrub(obj):
    if isinstance(obj, dict):
        return {k: scrub(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [scrub(v) for v in obj]
    if isinstance(obj, str):
        return GOOGLE_FILE.sub(
            lambda m: m.group(1) + ("YOUR_ICP_DOC_ID" if "document" in m.group(1) else "YOUR_SHEET_ID"), obj
        )
    return obj


wf = scrub(wf)
text = json.dumps(wf, ensure_ascii=False, indent=2)

LEAKS = {
    "Google file id": GOOGLE_FILE,
    "Apify token": re.compile(r"apify_api_[A-Za-z0-9]+"),
    "OpenAI/OpenRouter style key": re.compile(r"\bsk-[A-Za-z0-9_-]{16,}"),
    "Google API key": re.compile(r"AIza[0-9A-Za-z_-]{30,}"),
    "Bearer token": re.compile(r"Bearer (?!<)[A-Za-z0-9._-]{16,}"),
    "email address": re.compile(r"[\w.+-]+@[\w-]+\.[a-z]{2,}", re.I),
    "credential reference": re.compile(r'"credentials"\s*:'),
    "instance id": re.compile(r'"instanceId"'),
}
problems = [f"{name}: {m.group(0)[:60]}" for name, rx in LEAKS.items() for m in rx.finditer(text)
            if not m.group(0).startswith(("docs.google.com/document/d/YOUR", "docs.google.com/spreadsheets/d/YOUR"))]
if problems:
    sys.exit("Not written, still sensitive:\n  " + "\n  ".join(problems))

open(dst, "w", encoding="utf-8", newline="\n").write(text + "\n")
print("wrote", dst, "nodes:", len(wf["nodes"]))
