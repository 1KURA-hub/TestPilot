import json
import re
from collections import Counter

from bs4 import BeautifulSoup
from rapidfuzz import fuzz
from soupsieve import escape

HIDDEN = re.compile(r"(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?)\s*(?:!important)?\s*(?:;|$)", re.I)
TAGS = {"button", "a", "input", "select", "textarea"}


def unique_css(node, ids):
    parts = []
    while node.name != "[document]":
        if node.get("id") and ids[node["id"]] == 1:
            parts.append("#" + escape(node["id"]))
            break
        position = 1 + sum(1 for _ in node.find_previous_siblings(node.name))
        parts.append(f"{escape(node.name)}:nth-of-type({position})")
        node = node.parent
    return " > ".join(reversed(parts))


def prune(html):
    soup = BeautifulSoup(html, "html.parser")
    ids = Counter(n["id"] for n in soup.find_all(id=True))
    nodes = []
    # Keep hidden siblings in place while calculating nth-of-type.
    for n in soup.find_all(True):
        if (n.name in {"script", "style", "svg", "template", "noscript"} or n.has_attr("hidden")
                or n.get("aria-hidden", "").lower() == "true" or n.get("type", "").lower() == "hidden"
                or HIDDEN.search(n.get("style", ""))):
            n["_pruned"] = "1"
    for n in soup.find_all(True):
        if n.name not in TAGS and not any(k in {"role", "data-testid"} or k.startswith("aria-") for k in n.attrs):
            continue
        if n.has_attr("_pruned") or n.find_parent(attrs={"_pruned": True}):
            continue
        item = {k: n[k][:160] for k in ("id", "name", "type", "role", "aria-label", "placeholder", "data-testid") if n.get(k)}
        if n.get("class"):
            item["class"] = " ".join(n["class"])[:160]
        visible = (s.strip() for s in n.strings if not s.find_parent(attrs={"_pruned": True}))
        nodes.append(dict(item, tag=n.name, text=" ".join(visible)[:40], unique_css=unique_css(n, ids)))
        if len(nodes) == 80:
            break
    packed = json.dumps(nodes, ensure_ascii=False, separators=(",", ":"))
    return nodes, dict(tokens_before=(len(html.encode())+3)//4, tokens_after=(len(packed.encode())+3)//4)


def rank(nodes, locator, intent):
    def tokens(value):
        return " ".join(re.findall(r"[^\W_]+", value.casefold()))

    query = tokens(locator["value"] + " " + intent)
    def score(node):
        return fuzz.WRatio(query, tokens(" ".join(node.values())))
    return sorted(nodes, key=score, reverse=True)[:10]
