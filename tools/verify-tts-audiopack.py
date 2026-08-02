import re, ctypes, json, os, sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def line_id(s):
    s = re.sub(r"\s+", " ", str(s)).strip()
    v = 0
    for c in s:
        v = ctypes.c_int32(ctypes.c_int32(v << 5).value - v + ord(c)).value
    return str(abs(v))

def messages_from_list(cmds):
    out, i = [], 0
    while i < len(cmds):
        cmd = cmds[i]
        if cmd["code"] == 101:
            speaker = str(cmd["parameters"][4]) if len(cmd["parameters"]) >= 5 else ""
            parts, j = [], i + 1
            while j < len(cmds) and cmds[j]["code"] == 401:
                parts.append(str(cmds[j]["parameters"][0]))
                j += 1
            text = re.sub(r"\s+", " ", " ".join(parts)).strip()
            if speaker and text:
                out.append((speaker, text))
            i = j
            continue
        i += 1
    return out

missing, found = [], 0
data_dir = os.path.join(root, "data")
for name in sorted(os.listdir(data_dir)):
    if not re.match(r"^Map\d+\.json$", name):
        continue
    with open(os.path.join(data_dir, name), encoding="utf-8-sig") as f:
        m = json.load(f)
    for evt in m.get("events") or []:
        if not evt:
            continue
        for page in evt.get("pages", []):
            for speaker, text in messages_from_list(page.get("list", [])):
                folder = re.sub(r"[^A-Za-z0-9_-]", "_", speaker.strip())
                path = os.path.join(root, "audio", "tts", folder, line_id(text) + ".mp3")
                if os.path.exists(path):
                    found += 1
                else:
                    missing.append((speaker, text[:50], path))

print(f"Found clips: {found}")
print(f"Missing clips: {len(missing)}")
for s, t, p in missing:
    print(f"  MISSING [{s}] {t}... -> {p}")
sys.exit(1 if missing else 0)
