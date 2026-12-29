"""summary.py <out folder> <item> [regular expression]: median [min..max] and runs of every number, per tree.

A `*` marks a difference larger than the spread of both trees: no run of one lies inside the other's range. It needs
three runs of each.
"""
import glob, json, os, re, statistics as st, sys

out, item = sys.argv[1:3]
only = sys.argv[3] if len(sys.argv) > 3 else ""
trees = ["before", "old", "after"]
rows = {}


def put(name, tree, value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        rows.setdefault(name, {}).setdefault(tree, []).append(value)


def walk(value, name, tree):
    if isinstance(value, dict):
        for key, inner in value.items():
            walk(inner, f"{name}.{key}" if name else key, tree)
    elif isinstance(value, list):
        if value and all(isinstance(entry, (int, float)) for entry in value):
            put(name, tree, st.median(value))
        else:
            for index, inner in enumerate(value[:8]):
                label = next((str(inner[key]) for key in ("name", "step", "scene", "label") if isinstance(inner, dict) and key in inner), index)
                walk(inner, f"{name}[{label}]", tree)
    else:
        put(name, tree, value)


def play(data, tree):
    """The Feature Test perf route, in the few numbers worth comparing."""
    for key, value in data["phases"].items():
        put(key, tree, value)
    for scene, entry in data["scenes"].items():
        put(f"{scene} scene ready ms", tree, entry["sceneReadyMs"])
        put(f"{scene} editor heap MB", tree, entry.get("editorLiveHeapMegabytes"))
        for window in entry["viewport"]:
            put(f"{scene} editor frame cpu ms", tree, window["viewportRenderCpu"]["medianMs"])
        first = entry["play"]
        put(f"{scene} play boot ms", tree, first["playBootMs"])
        put(f"{scene} play scripts acquired ms", tree, first["bootTimings"].get("sourcesAcquiredMs"))
        put(f"{scene} play heap MB", tree, first.get("liveHeapMegabytes"))
        put(f"{scene} play programs", tree, first["programs"]["linked"])
        windows = first["windows"]

        def mean(read):
            values = [value for value in map(read, windows) if value is not None]
            return st.mean(values) if values else None

        put(f"{scene} play frame cpu ms", tree, mean(lambda w: w["frameCpu"]["medianMs"]))
        put(f"{scene} play frame cpu p95 ms", tree, mean(lambda w: w["frameCpu"]["p95Ms"]))
        put(f"{scene} play draws", tree, mean(lambda w: w["frameDraws"]["median"]))
        put(f"{scene} play fps", tree, mean(lambda w: w["averageFps"]))
        put(f"{scene} play ticks per second", tree, mean(lambda w: w["tickHz"]))
        for name in windows[0]["cpuMsPerPass"] or {}:
            put(f"{scene} pass {name} ms", tree, mean(lambda w: w["cpuMsPerPass"].get(name)))


for tree in trees:
    for path in sorted(glob.glob(os.path.join(out, f"{item}[0-9]*.{tree}.json*"))):
        if not path.endswith((f".{tree}.json", f".{tree}.jsonl")):
            continue
        with open(path) as file:
            if path.endswith(".jsonl"):
                for line in file:
                    entry = json.loads(line)
                    put(entry["name"], tree, entry["value"])
                continue
            data = json.load(file)
        if item in ("frame", "frame-js"):
            play(data, tree)
        elif item == "room":
            movers = os.path.basename(path).split(".")[0].partition("-")[2]
            put(f"{movers} movers, frame cpu ms", tree, st.median(data["frameCpu"]) if data["frameCpu"] else None)
            put(f"{movers} movers, play boot ms", tree, data["playBootMs"])
            put(f"{movers} movers, fps", tree, data["samples"][0]["averageFps"])
        else:
            walk(data, "", tree)


def show(values):
    return f"{st.median(values):.5g} [{min(values):.5g}..{max(values):.5g}] n{len(values)}"


for name, by_tree in rows.items():
    if only and not re.search(only, name):
        continue
    base, cells = by_tree.get("before"), []
    for tree in trees:
        values = by_tree.get(tree)
        if not values:
            cells.append("-")
            continue
        cell = show(values)
        if tree != "before" and base and st.median(base):
            apart = min(len(values), len(base)) >= 3 and (min(values) > max(base) or max(values) < min(base))
            cell += f" {100 * (st.median(values) / st.median(base) - 1):+.0f}%{' *' if apart else ''}"
        cells.append(cell)
    print(name, "|", " | ".join(cells))
