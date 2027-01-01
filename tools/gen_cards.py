"""Build src/data/cards.json (facts only) and local/card-text.json (printed text, kept out of git)
from the project's knowledge/cards/cards.json.
usage: python3 -I tools/gen_cards.py <cards.json> <engine folder>
Run tools/extract_ir.ts first: the phrases that effects look for "in its text" come from there."""
import json, re, sys, os
src, root = sys.argv[1:3]
cards, text = [], {}
KIND = {"Digimon": "digimon", "Tamer": "tamer", "Option": "option", "DigiEgg": "egg", "Digi-Egg": "egg"}

# Which phrases do effects look for in a card's text? Each card then lists the ones it contains, not the text itself.
phrases = set()
def walk(o):
    if isinstance(o, list):
        for x in o: walk(x)
    elif isinstance(o, dict):
        if o.get("match") in ("text", "any"): phrases.update(o["tokens"])
        for k in ("texts", "namesInText"): phrases.update(o.get(k) or [])
        for x in o.values(): walk(x)
EFFECTS = json.load(open(f"{root}/src/data/effects.json"))
walk(EFFECTS)
phrases = sorted(p for p in phrases if p != "(text)")
norm = lambda s: " ".join(s.replace("\u00a0", " ").split()).lower()
TEXT = ("effectText", "inheritedEffectText", "securityEffectText", "linkEffect", "linkRequirement", "optionEffect")

def rules(row, s):
    """"[Rule] ..." lines: names and traits a card has besides the printed ones."""
    NAME = r"\[((?:[^\[\]])*)\]"
    for m in re.finditer(r"[\[(]Rule[\])] ?([^\n]*)", s):
        line = m[1]
        t = re.match(r"(?:Name: |Also has Name: |Also treated as Name: )?(Not treated as including|Treated as including|Treated as having|Also treated as having|Also treated as)? ?((?:\[[^\]]*\]/?)+)", line)
        if t and "Name" in line[:25]:
            key = {"Not treated as including": "notName", "Also treated as": "aka", None: "aka"}.get(t[1], "nameHas")
            row[key] = re.findall(NAME, t[2])
        t = re.search(r"Trait: (?:Has )?(?:the )?(\[[^.\n]*)", line)
        if t: row["traits"] = row["traits"] + [x for x in re.findall(NAME, t[1]) if x not in row["traits"] + row["form"] + row["attribute"]]
KEYWORDS = "Blocker Piercing Jamming Reboot Retaliation Rush Raid Alliance Evade Barrier Fortitude Collision Vortex Scapegoat Execute Ascension Engage Partition Fragment Succession Progress Decode Blitz Overclock Iceclad".split()
def lacks(no, s):
    """What the printed text has and the effect data leaves out. The engine refuses such a card."""
    ir = EFFECTS.get(no)
    if ir is None: return []
    flat, out = json.dumps(ir).lower(), []
    for field, p in (("digivolutionRequirement", r"\[Digivolve\]"), ("assemblyRequirement", r"\[Assembly"), ("dnaDigivolveRequirement", r"\[DNA Digivolve\]"), ("digiXrosRequirement", r"\[DigiXros"), ("linkRequirement", r"\[Link\]"), ("token", r"\bTokens?\b(?=[^()]*without paying|[^()]*\()")):
        if re.search(p, s) and field.lower() not in flat: out.append(field)
    bare = re.sub(r"(When you use|with|has|have|gains?|lose) ＜[^＞]*＞", "", re.sub(r"\([^()]{25,}\)", "", s))
    for k in KEYWORDS:
        if re.search(r"[＜<]" + k + r"\b", bare) and f'"{k}"'.lower() not in flat and "playedby" + k.lower() not in flat: out.append(k)
    return out
def spec(x):
    m = re.fullmatch(r"\[([^\]]*)\]", x)
    if m: return dict(namesExact=[m[1]])
    m = re.fullmatch(r"([A-Za-z/]+) Lv\.(\d)", x)
    return dict(colors=[c.capitalize() for c in m[1].split("/")], level=int(m[2]))

for c in json.load(open(src)):
    if c.get("otherProduct"): continue
    kinds = [KIND[k] for k in c["kinds"]]
    f, a, t = c.get("forms") or [], c.get("attributes") or [], c.get("types") or []
    row = dict(no=c["number"], name=c["name"], kind=kinds[0], colors=c["colors"], level=c.get("level"), dp=c.get("dp"),
               cost=None if kinds[0] == "egg" else c.get("playCost"),
               evo=[dict(color=e["color"], level=e["level"], cost=e["memoryCost"]) for e in c.get("evoCosts") or []],
               traits=t, form=f, attribute=a, rarity=c.get("rarity"), max=c.get("maxCountInDeck", 4))
    if c.get("inheritedEffectText"): row["inh"] = 1
    if len(kinds) > 1: row.update(dual=kinds[1], optColors=c["optionColorRequirements"])
    if c.get("linkDp") is not None: row["linkDp"] = c["linkDp"]
    if c.get("overflowMemory"): row["overflow"] = c["overflowMemory"]
    full = norm(" ".join([c[k] for k in TEXT if c.get(k)] + ([c["dualEffect"]] if len(kinds) > 1 else [])))
    if re.search(r"\bby [^.]*?ing [^.]*\bmay\b", full): row["byMay"] = 1
    rules(row, " ".join(c[k] for k in TEXT if c.get(k)).replace("\u00a0", " "))
    gap = lacks(c["number"], " ".join(c[k] for k in TEXT if c.get(k)).replace("\u00a0", " "))
    if gap: row["lacks"] = gap
    for key, field in (("top", "effectText"), ("inh", "inheritedEffectText")):
        m = re.search(r"＜Partition \(([^＞]*)\)＞", (c.get(field) or "").replace("\u00a0", " "))
        if m: row.setdefault("partition", {})[key] = [spec(x) for x in re.split(r"\s*[&+]\s*", m[1])]
    m = re.search(r"＜Blast DNA Digivolve \(\[([^\]]*)\] \+ \[([^\]]*)\]\)＞", (c.get("effectText") or "").replace("\u00a0", " "))
    if m: row["blastDna"] = [m[1], m[2]]
    txt = [p for p in phrases if norm(p) in full]
    if txt: row["txt"] = txt
    cards.append(row)
    text[c["number"]] = {k2: c[k] for k, k2 in (("effectText", "text"), ("inheritedEffectText", "inherited"), ("securityEffectText", "security"), ("linkEffect", "link"), ("linkRequirement", "linkRequirement"), ("optionEffect", "option")) if c.get(k)}
os.makedirs(f"{root}/src/data", exist_ok=True); os.makedirs(f"{root}/local", exist_ok=True)
with open(f"{root}/src/data/cards.json", "w") as o: o.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in cards) + "\n]\n")
json.dump(text, open(f"{root}/local/card-text.json", "w"), ensure_ascii=False, separators=(",", ":"))
print(len(cards), "cards;", sum("overflow" in c or "dual" in c or "linkDp" in c for c in cards), "ACE, DUAL or link cards;", len(phrases), "phrases")
