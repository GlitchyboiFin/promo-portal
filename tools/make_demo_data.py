"""Writes tools/demo_data.json: made-up people, events and numbers for the local preview
(tools/preview_server.py). Nothing in it is real. Run again for a fresh set (dates follow today).

    python tools/make_demo_data.py
"""
import datetime
import json
import random
import re
from pathlib import Path

random.seed(7)
HERE = Path(__file__).resolve().parent

FIRST = ["Aino", "Eetu", "Helmi", "Onni", "Lumi", "Veeti", "Ilona", "Aaro", "Siiri", "Niilo", "Pinja", "Joel", "Venla", "Leevi",
         "Emma", "Oskari", "Aada", "Elias", "Iida", "Luka", "Saana", "Topias", "Milja", "Ville", "Kerttu", "Rasmus", "Neea",
         "Daniel", "Alisa", "Kasper", "Vilja", "Sisu", "Enni", "Patrik", "Hilla", "Jesse", "Oona", "Miro", "Tinja", "Arttu"]
LAST = ["Kallioinen", "Peltomaa", "Rantasalo", "Hirvelä", "Mäkitalo", "Lehtovaara", "Saarnio", "Koivumäki", "Vuorela", "Harjula",
        "Niemistö", "Aaltola", "Kurkela", "Salmenkivi", "Vainikka", "Ojanperä", "Rinnekoski", "Tammela", "Heinola", "Jokiranta",
        "Lampela", "Haapakoski", "Sorvari", "Kivelä", "Uusitalo", "Pihlava", "Nurmela", "Kaskela", "Ylitalo", "Mattila",
        "Reunanen", "Huttula", "Leinonen", "Seppälä", "Kangasniemi", "Viljanen", "Aronen", "Lahtela", "Hakola", "Ruotsala"]
UPCOMING = [("Nebula", 9), ("Afterglow", 23), ("Kraken", 38), ("Solstice", 51), ("Mirage", 67)]  # name, days from today
PAST = ["Hexagon", "Driftwood", "Polaris", "Ember", "Riptide", "Lumen", "Voltage", "Cascade", "Halcyon", "Monsoon",
        "Orbit", "Tundra", "Paragon", "Zenith", "Vortex", "Echoes", "Sundial", "Fathom", "Quasar", "Bloom"]


def ddmm(d):
    return d.strftime("%d.%m.")


def main():
    random.shuffle(LAST)
    today = datetime.date.today()
    counter = iter(range(1, 10_000))
    key = lambda: "C%d" % next(counter)

    events = []
    for name, days in UPCOMING:
        d = today + datetime.timedelta(days=days)
        a = d - datetime.timedelta(days=random.randint(40, 90))
        events.append({"key": key(), "kind": "event", "name": name, "date": ddmm(d), "announced": ddmm(a),
                       "minimum": random.choice(["6", "6", "8", "5"]), "past": False, "date_iso": d.isoformat(),
                       "announced_iso": a.isoformat(), "facebook_url": "", "title": name + " Live"})
    d = today - datetime.timedelta(days=6)
    for name in PAST:
        a = d - datetime.timedelta(days=random.randint(30, 120))
        events.append({"key": key(), "kind": "event", "name": name, "date": ddmm(d), "announced": ddmm(a),
                       "minimum": "25" if name == "Zenith" else random.choice(["6", "8", "5"]), "past": True,
                       "date_iso": d.isoformat(), "announced_iso": a.isoformat(), "facebook_url": "", "title": name})
        d -= datetime.timedelta(days=random.randint(8, 24))

    # A year column before each year's events (newest first), like the real table.
    columns = []
    ordered = sorted(events, key=lambda e: e["date_iso"], reverse=True)
    for year in sorted({e["date_iso"][:4] for e in events}, reverse=True):
        columns.append({"key": key(), "kind": "year", "name": year, "past": year < str(today.year)})
        columns += [e for e in ordered if e["date_iso"].startswith(year)]

    people = []
    for i in range(len(FIRST)):
        name = f"{FIRST[i]} {LAST[i]}"
        handle = re.sub(r"[^a-z]", "", (FIRST[i] + LAST[i]).lower().replace("ä", "a").replace("ö", "o"))
        activity = random.random()
        cells = {}
        for e in events:
            high = int(activity * 12) + (2 if e["past"] else 0)
            value = max(0, int(random.triangular(0, high + 1, high * 0.5)))
            if e["minimum"] == "25":
                value = int(value * 2.5)
            need = int(e["minimum"])
            color = "green" if value >= need else ("red" if value < 2 else "none")
            if not e["past"] and random.random() < 0.08:
                color = "yellow"
            cells[e["key"]] = {"text": str(value), "color": color}
        if i > 34:  # newer people have nothing for the oldest events
            for e in events[-8:]:
                cells.pop(e["key"], None)
        coming = {e["key"]: True for e in events if random.random() < (0.15 + activity * 0.4)}
        people.append({"id": "p%d" % i, "number": str(i + 1), "name": name, "handles": f"{handle} / {handle}",
                       "fb": handle if random.random() < 0.8 else "", "ig": handle + random.choice(["", "_", ".fi"]),
                       "other": handle if random.random() < 0.3 else "", "cells": cells, "active": True,
                       "mark": "yellow" if i in (6, 21) else "",
                       "notes": "Posts only stories\nMissed the last event" if i == 6 else "", "coming": coming})

    data = {"version": 1, "published_at": datetime.datetime.now().astimezone().replace(microsecond=0).isoformat(),
            "columns": columns, "people": people}
    (HERE / "demo_data.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Wrote {HERE / 'demo_data.json'}: {len(people)} people, {len(events)} events.")


if __name__ == "__main__":
    main()
