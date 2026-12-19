"""Compare flattened OpenAPI fields without pairing across operations or parents."""

from collections import defaultdict

from app.schemas.platform import ContractChange, ContractDiff
from rapidfuzz import fuzz, process


def normalize(name):
    return name.replace("_", "").casefold()


def diff(base, head):
    def fields(spec):
        return {(f["endpoint"], f["loc"], f["path"]): f for f in spec.fields_flat}

    old, new = fields(base), fields(head)
    changes = []

    def change(key, kind, **extra):
        changes.append(ContractChange(endpoint=key[0], loc=key[1], path=key[2], kind=kind, **extra))

    for key in sorted(old.keys() & new.keys()):
        if old[key]["type"] != new[key]["type"]:
            change(key, "type_changed", required=new[key]["required"])
        elif old[key]["required"] != new[key]["required"]:
            # The frozen wire format represents a newly imposed/relaxed constraint as added.
            change(key, "added", required=new[key]["required"])

    removed = old.keys() - new.keys()
    added = new.keys() - old.keys()
    groups = defaultdict(dict)
    for key in sorted(removed):
        parent, _, name = key[2].rpartition(".")
        groups[key[:2], parent, str(old[key]["type"])][key] = normalize(name)

    # Resolve strongest matches first so a fuzzy neighbour cannot steal an exact case conversion.
    candidates = []
    for key in sorted(added):
        parent, _, name = key[2].rpartition(".")
        choices = groups.get((key[:2], parent, str(new[key]["type"])))
        if choices:
            for _, score, source in process.extract(
                normalize(name), choices, scorer=fuzz.ratio, score_cutoff=85, limit=3
            ):
                candidates.append((-score, key, source))
    for negative, key, source in sorted(candidates):
        if key in added and source in removed:
            removed.remove(source)
            added.remove(key)
            change(
                key,
                "rename",
                required=new[key]["required"],
                rename_of=source[2],
                rename_confidence=round(-negative / 100, 4),
            )
    for key in sorted(removed):
        change(key, "removed")
    for key in sorted(added):
        change(key, "added", required=new[key]["required"])
    changes.sort(key=lambda c: (c.endpoint, c.loc, c.path))
    return ContractDiff(
        base=base.version,
        head=head.version,
        changes=changes,
        breaking=any(c.kind != "added" or c.required for c in changes),
    )
