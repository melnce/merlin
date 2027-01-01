"""Build src/data/cards.json (facts only) and local/card-text.json (printed text, kept out of git)
from the project's knowledge/cards/cards.json.
usage: python3 -I tools/gen_cards.py <cards.json> <engine folder>"""
import json, sys, os
src, root = sys.argv[1:3]
cards, text = [], {}
KIND = {"Digimon": "digimon", "Tamer": "tamer", "Option": "option", "DigiEgg": "egg", "Digi-Egg": "egg"}
for c in json.load(open(src)):
    if c.get("otherProduct"): continue
    kinds = [KIND[k] for k in c["kinds"]]
    f, a, t = c.get("forms") or [], c.get("attributes") or [], c.get("types") or []
    row = dict(no=c["number"], name=c["name"], kind=kinds[0], colors=c["colors"], level=c.get("level"), dp=c.get("dp"),
               cost=None if kinds[0] == "egg" else c.get("playCost"),
               evo=[dict(color=e["color"], level=e["level"], cost=e["memoryCost"]) for e in c.get("evoCosts") or []],
               traits=t, form=f, attribute=a, rarity=c.get("rarity"), max=c.get("maxCountInDeck", 4))
    if c.get("inheritedEffectText"): row["inh"] = 1
    extra = [k for k in c if k.lower().startswith(("dual", "ace", "overflow", "link")) and c[k]]
    if len(kinds) > 1: row["dual"] = kinds[1]
    if extra: row["special"] = extra
    cards.append(row)
    text[c["number"]] = {k2: c[k] for k, k2 in (("effectText", "text"), ("inheritedEffectText", "inherited"), ("securityEffectText", "security"), ("linkEffectText", "link")) if c.get(k)}
os.makedirs(f"{root}/src/data", exist_ok=True); os.makedirs(f"{root}/local", exist_ok=True)
with open(f"{root}/src/data/cards.json", "w") as o: o.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in cards) + "\n]\n")
json.dump(text, open(f"{root}/local/card-text.json", "w"), ensure_ascii=False, separators=(",", ":"))
print(len(cards), "cards;", sum("special" in c for c in cards), "with ACE, DUAL or link data")
