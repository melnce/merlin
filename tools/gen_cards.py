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
walk(json.load(open(f"{root}/src/data/effects.json")))
phrases = sorted(p for p in phrases if p != "(text)")
norm = lambda s: " ".join(s.replace("\u00a0", " ").split()).lower()
TEXT = ("effectText", "inheritedEffectText", "securityEffectText", "linkEffect", "linkRequirement", "optionEffect")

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
    txt = [p for p in phrases if norm(p) in full]
    if txt: row["txt"] = txt
    cards.append(row)
    text[c["number"]] = {k2: c[k] for k, k2 in (("effectText", "text"), ("inheritedEffectText", "inherited"), ("securityEffectText", "security"), ("linkEffect", "link"), ("linkRequirement", "linkRequirement"), ("optionEffect", "option")) if c.get(k)}
os.makedirs(f"{root}/src/data", exist_ok=True); os.makedirs(f"{root}/local", exist_ok=True)
with open(f"{root}/src/data/cards.json", "w") as o: o.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in cards) + "\n]\n")
json.dump(text, open(f"{root}/local/card-text.json", "w"), ensure_ascii=False, separators=(",", ":"))
print(len(cards), "cards;", sum("overflow" in c or "dual" in c or "linkDp" in c for c in cards), "ACE, DUAL or link cards;", len(phrases), "phrases")
