"""Build and validate browser slices, then replace each file atomically, metadata last."""

from collections import Counter, defaultdict
from datetime import datetime, timezone, date
from itertools import combinations
import json
import os
import fcntl

from build_corago import DB, ROOT, duckdb
from fetch_rism import METER, duration
import verovio
import xml.etree.ElementTree as ET


def rows(c, sql):
    cur = c.execute(sql)
    names = [col[0] for col in cur.description]
    return [dict(zip(names, row)) for row in cur.fetchall()]


def sample(items, limit):
    if len(items) <= limit:
        return items
    return [items[i * (len(items) - 1) // (limit - 1)] for i in range(limit)]


def place(e):
    return {
        k: e[k] for k in ("year", "theater_id", "theater_name", "city", "lat", "lon")
    }


def diffusion(c, works, events, by_work, people):
    # Only use a setting when its earliest dated performance can be placed.
    usable = {w: ids for w, ids in by_work.items() if events[ids[0]]["lat"] is not None}
    selected = sorted(usable, key=lambda w: (-len(by_work[w]), w))[:32]
    texts = defaultdict(set)
    for (
        work,
        original,
    ) in c.sql("""select r.work_id,r.related_work_id from work_relations r
             join works w on r.work_id=w.work_id join works orig on orig.work_id=r.related_work_id
             where r.relation='1 tratto da' and w.author_id=orig.author_id and orig.author_id is not null""").fetchall():
        for setting in (work, original):
            if setting in usable and works[setting]["composer_id"] in people:
                texts[original].add(setting)
    librettos = []
    for original, settings in sorted(
        texts.items(),
        key=lambda pair: (-len({works[w]["composer_id"] for w in pair[1]}), pair[0]),
    )[:6]:
        ordered = sorted(
            settings,
            key=lambda w: (
                events[usable[w][0]]["year"],
                events[usable[w][0]]["date"],
                w,
            ),
        )
        first = events[usable[ordered[0]][0]]
        text = works[original]
        items = []
        for i, w in enumerate(ordered):
            e = events[usable[w][0]]
            items.append(
                dict(
                    **place(e),
                    work_id=w,
                    title=works[w]["title"],
                    composer=people[works[w]["composer_id"]],
                    is_first=i == 0,
                    origin_theater_id=first["theater_id"],
                    delta_years=e["year"] - first["year"],
                )
            )
        librettos.append(
            dict(
                libretto_id=original,
                title=text["title"],
                librettist=people[text["author_id"]],
                composer_count=len({r["composer"] for r in items}),
                first_year=first["year"],
                settings=items,
            )
        )
        selected.extend(ordered)
    counts = dict(
        c.sql(
            "select work_id,count(*) from performance_works group by work_id"
        ).fetchall()
    )
    output = []
    for i, w in enumerate(dict.fromkeys(selected)):
        first = events[usable[w][0]]
        items = []
        mapped = [events[e] for e in usable[w] if events[e]["lat"] is not None]
        for j, e in enumerate(sample(mapped, 65 if i < 32 else 12)):
            items.append(
                dict(
                    **place(e),
                    event_id=e["event_id"],
                    date=e["date"],
                    season=e["season"],
                    is_premiere=j == 0,
                    origin_theater_id=first["theater_id"],
                    delta_years=e["year"] - first["year"],
                )
            )
        work = works[w]
        output.append(
            dict(
                work_id=w,
                title=work["title"],
                composer=people.get(work["composer_id"], "Unknown"),
                genre=work["genre"],
                premiere_year=first["year"],
                premiere_theater_id=first["theater_id"],
                total_events=counts[w],
                events=items,
            )
        )
    return output, librettos


def heatmap(events, works):
    cities = {}
    decades = set()
    for e in events.values():
        if e["year"] is None or e["lat"] is None:
            continue
        city = e["city"]
        decade = e["year"] // 10 * 10
        decades.add(decade)
        entry = cities.setdefault(
            city, dict(city=city, lat=e["lat"], lon=e["lon"], total=0, by_decade={})
        )
        entry["total"] += 1
        bucket = entry["by_decade"].setdefault(
            str(decade), dict(count=0, genres=Counter())
        )
        bucket["count"] += 1
        bucket["genres"][works.get(e["work_id"], {}).get("genre", "Unspecified")] += 1
    return dict(
        decades=sorted(decades),
        cities=sorted(cities.values(), key=lambda x: (-x["total"], x["city"])),
    )


VOICE = dict(
    soprano="Soprano",
    mezzosoprano="Mezzo-Soprano",
    contralto="Contralto",
    tenore="Tenor",
    baritono="Baritone",
    basso="Bass",
    castrato="Castrato",
)


def network(c, events, works, people, by_work):
    cast = rows(
        c,
        """select c.* from cast_links c join people p using(person_id)
                 where p.name not like '[%' order by event_id,person_id,character_name,voice_type""",
    )
    by_person = defaultdict(dict)
    voices = defaultdict(Counter)
    for r in cast:
        s, e = r["person_id"], r["event_id"]
        by_person[s].setdefault(e, (r["character_name"], r["work_id"]))
        if r["voice_type"] in VOICE:
            voices[s][VOICE[r["voice_type"]]] += 1
    singers = sorted(by_person, key=lambda s: (-len(by_person[s]), s))[:36]
    for s in by_person:
        if s not in singers and any(
            x in people[s]
            for x in (
                "Carestini, Giovanni",
                "Broschi, Carlo",
                "Pasta, Giuditta",
                "Malibran, Maria",
            )
        ):
            singers.append(s)
    nodes = []

    def add_node(s, role, gigs):
        stops = []
        for eid, (character, work_id) in gigs.items():
            e = events[eid]
            if e["lat"] is None or e["year"] is None:
                continue
            w = works.get(work_id or e["work_id"], {})
            stops.append(
                dict(
                    **place(e),
                    work_title=w.get("title", e["title"]),
                    composer=people.get(w.get("composer_id"), "Unknown"),
                    character_name=character,
                )
            )
        stops.sort(key=lambda r: (r["year"], r["theater_id"], r["work_title"]))
        if stops:
            nodes.append(
                dict(
                    id=s,
                    name=people[s],
                    role=role,
                    voice_type=voices[s].most_common(1)[0][0]
                    if role == "singer" and voices[s]
                    else None,
                    era=f"{stops[0]['year']}-{stops[-1]['year']}",
                    event_count=len(gigs),
                    cities=sorted({r["city"] for r in stops}),
                    itinerary=sample(stops, 55),
                )
            )

    bills = defaultdict(list)
    for s in singers:
        add_node(s, "singer", by_person[s])
        for e in by_person[s]:
            bills[e].append(s)
    collaborations = defaultdict(dict)
    for eid, cast_ids in bills.items():
        for pair in combinations(sorted(cast_ids), 2):
            collaborations[(*pair, "co_star")][eid] = events[eid]["title"].replace(
                "*", ""
            )
    premiered = defaultdict(set)
    for w in works.values():
        comp, eid = w["composer_id"], w["premiere_event_id"]
        if comp in people and eid in bills:
            for singer in bills[eid]:
                if singer != comp and by_person[singer][eid][1] == w["work_id"]:
                    premiered[comp].add((singer, eid, w["title"]))
    for comp in sorted(premiered, key=lambda s: (-len(premiered[s]), s))[:14]:
        if comp in singers:
            continue
        gigs = {
            eid: (None, w["work_id"])
            for w in works.values()
            if w["composer_id"] == comp
            for eid in by_work.get(w["work_id"], [])
        }
        add_node(comp, "composer", gigs)
        for singer, eid, title in premiered[comp]:
            collaborations[singer, comp, "tailored_role"][eid] = title
    ids = {n["id"] for n in nodes}
    edges = [
        dict(
            source=s,
            target=t,
            type=kind,
            weight=len(shared),
            shared_works=sorted(set(shared.values())),
        )
        for (s, t, kind), shared in sorted(collaborations.items())
        if s in ids and t in ids
    ]
    return dict(nodes=nodes, edges=edges)


def slices(c):
    people = dict(c.sql("select person_id,name from people").fetchall())
    works = {w["work_id"]: w for w in rows(c, "from works")}
    events = {
        e["event_id"]: e
        for e in rows(
            c,
            """select p.*,t.name theater_name,t.lat,t.lon
                 from performances p left join theaters t using(theater_id) order by p.year,p.date,p.event_id""",
        )
    }
    by_work = defaultdict(list)
    for (
        w,
        e,
    ) in c.sql("""select performance_works.work_id,event_id from performance_works join performances using(event_id)
                         where year is not null order by year,date,event_id""").fetchall():
        by_work[w].append(e)
    theaters = rows(
        c,
        """select t.* exclude(coordinate_source),count(*) event_count from theaters t
                  join performances using(theater_id) where t.lat is not null group by all order by event_count desc,t.theater_id""",
    )
    work_slice, text_slice = diffusion(c, works, events, by_work, people)
    arias = rows(c, "from arias order by city,decade,opera_title,title,rism_id")
    counts = {
        t: c.execute(f"select count(*) from {t}").fetchone()[0]
        for t in (
            "works",
            "librettos",
            "performances",
            "people",
            "theaters",
            "cast_links",
            "arias",
        )
    }
    years = [e["year"] for e in events.values() if e["year"] is not None]
    meta = dict(
        generated_at=datetime.now(timezone.utc)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z"),
        corago_version="2026-08-31",
        is_seed=False,
        counts=counts,
        year_min=min(years),
        year_max=max(years),
        genres=sorted({w["genre"] for w in works.values()}),
        cities=sorted({t["city"] for t in theaters}),
    )
    return dict(
        theaters=theaters,
        diffusion_works=work_slice,
        diffusion_librettos=text_slice,
        regional_heatmap=heatmap(events, works),
        singer_network=network(c, events, works, people, by_work),
        aria_incipits=arias,
        meta=meta,
    )


def require(test, message):
    if not test:
        raise ValueError(f"Export validation failed: {message}")


def shape(obj, spec):
    tokens = dict(s=str, i=int, n=(int, float), b=bool, a=list, o=dict)
    fields = dict(item.split("=") for item in spec.split())
    require(set(obj) == set(fields), f"fields {set(obj) ^ set(fields)}")
    for k, t in fields.items():
        val = obj[k]
        if t.endswith("?") and val is None:
            continue
        token = t.rstrip("?")
        require(
            isinstance(val, tokens[token]) and (type(val) is not bool or token == "b"),
            f"{k} type",
        )


def index(items, key):
    result = {x[key]: x for x in items}
    require(len(items) == len(result) and bool(result), f"nonempty unique {key}")
    return result


def validate(data):
    names = {
        "meta",
        "theaters",
        "diffusion_works",
        "diffusion_librettos",
        "regional_heatmap",
        "singer_network",
        "aria_incipits",
    }
    require(data.keys() == names, "seven slices")
    meta = data["meta"]
    shape(
        meta,
        "generated_at=s corago_version=s is_seed=b counts=o year_min=i year_max=i genres=a cities=a",
    )
    require(
        datetime.fromisoformat(meta["generated_at"]).utcoffset().total_seconds() == 0
        and meta["is_seed"] is False
        and meta["year_min"] <= meta["year_max"],
        "metadata",
    )
    for key in ("genres", "cities"):
        require(
            meta[key] == sorted(set(meta[key]))
            and all(isinstance(s, str) for s in meta[key]),
            key,
        )
    shape(
        meta["counts"],
        "works=i librettos=i performances=i people=i theaters=i cast_links=i arias=i",
    )
    require(min(meta["counts"].values()) >= 0, "dataset totals")
    theaters = index(data["theaters"], "theater_id")
    works = index(data["diffusion_works"], "work_id")
    index(data["diffusion_librettos"], "libretto_id")

    def coordinates(x):
        require(-90 <= x["lat"] <= 90 and -180 <= x["lon"] <= 180, "WGS84")

    def venue(x):
        t = theaters[x["theater_id"]]
        require(
            (x["city"], x["lat"], x["lon"], x["theater_name"])
            == (t["city"], t["lat"], t["lon"], t["name"]),
            "venue FK",
        )

    counts = []
    for t in theaters.values():
        shape(
            t,
            "theater_id=s name=s city=s country=s lat=n lon=n opened_year=i? event_count=i",
        )
        coordinates(t)
        counts.append(t["event_count"])
    require(
        counts == sorted(counts, reverse=True) and min(counts) >= 0, "theater counts"
    )
    stop = "year=i theater_id=s theater_name=s city=s lat=n lon=n"
    for w in works.values():
        shape(
            w,
            "work_id=s title=s composer=s genre=s premiere_year=i premiere_theater_id=s total_events=i events=a",
        )
        ev = w["events"]
        require(
            0 < len(ev) <= w["total_events"]
            and ev[0]["theater_id"] == w["premiere_theater_id"]
            and ev[0]["year"] == w["premiere_year"],
            "work origin/size",
        )
        require(
            ev == sorted(ev, key=lambda e: (e["year"], e["date"])), "event chronology"
        )
        index(ev, "event_id")
        for i, e in enumerate(ev):
            shape(
                e,
                stop
                + " event_id=s date=s season=s? is_premiere=b origin_theater_id=s delta_years=i",
            )
            venue(e)
            day = e["date"]
            require(
                (day == str(e["year"]) or date.fromisoformat(day).year == e["year"])
                and e["origin_theater_id"] == w["premiere_theater_id"]
                and e["is_premiere"] == (i == 0)
                and e["delta_years"] == e["year"] - w["premiere_year"],
                "work dates",
            )
    for libretto in data["diffusion_librettos"]:
        shape(
            libretto,
            "libretto_id=s title=s librettist=s composer_count=i first_year=i settings=a",
        )
        items = libretto["settings"]
        require(
            items
            and libretto["first_year"] == items[0]["year"]
            and items == sorted(items, key=lambda r: r["year"])
            and len({r["composer"] for r in items}) == libretto["composer_count"],
            "settings",
        )
        for i, r in enumerate(items):
            shape(
                r,
                stop
                + " work_id=s title=s composer=s is_first=b origin_theater_id=s delta_years=i",
            )
            venue(r)
            require(
                r["work_id"] in works
                and r["is_first"] == (i == 0)
                and r["origin_theater_id"] == items[0]["theater_id"]
                and r["delta_years"] == r["year"] - libretto["first_year"],
                "setting origin/FK",
            )
    heat = data["regional_heatmap"]
    shape(heat, "decades=a cities=a")
    dec = heat["decades"]
    require(
        dec == sorted(set(dec)) and all(type(d) is int and d % 10 == 0 for d in dec),
        "decades",
    )
    for city in index(heat["cities"], "city").values():
        shape(city, "city=s lat=n lon=n total=i by_decade=o")
        coordinates(city)
        require(
            city["total"] == sum(b["count"] for b in city["by_decade"].values()),
            "city total",
        )
        for d, b in city["by_decade"].items():
            shape(b, "count=i genres=o")
            require(
                d in set(map(str, dec))
                and all(type(n) is int and n >= 0 for n in b["genres"].values())
                and b["count"] == sum(b["genres"].values()),
                "genre totals",
            )
    net = data["singer_network"]
    shape(net, "nodes=a edges=a")
    nodes = index(net["nodes"], "id")
    for n in nodes.values():
        shape(
            n,
            "id=s name=s role=s voice_type=s? era=s event_count=i cities=a itinerary=a",
        )
        require(
            n["role"] in ("singer", "composer")
            and n["voice_type"] in [None, *VOICE.values()]
            and (n["role"] != "composer" or n["voice_type"] is None),
            "roles",
        )
        stops = n["itinerary"]
        require(
            stops == sorted(stops, key=lambda e: e["year"])
            and len(stops) <= n["event_count"],
            "itinerary",
        )
        for e in stops:
            shape(e, stop + " work_title=s composer=s character_name=s?")
            venue(e)
    for e in net["edges"]:
        shape(e, "source=s target=s type=s weight=i shared_works=a")
        pair = sorted([nodes[e["source"]]["role"], nodes[e["target"]]["role"]])
        require(
            e["weight"] > 0
            and e["source"] != e["target"]
            and (e["type"], pair)
            in [
                ("co_star", ["singer", "singer"]),
                ("tailored_role", ["composer", "singer"]),
            ],
            "network edge",
        )
    arias = index(data["aria_incipits"], "rism_id")
    require(
        150 <= len(arias) <= 250 and len(arias) == meta["counts"]["arias"], "aria count"
    )
    required_cities = {"Venezia", "Napoli", "Milano", "Roma", "Firenze", "Bologna"}
    require(
        required_cities <= {a["city"] for a in arias.values()}, "RISM city coverage"
    )
    vrv = verovio.toolkit()
    for a in arias.values():
        shape(
            a,
            "rism_id=s title=s composer=s opera_title=s character=s? voice_type=s city=s decade=i year=i? scoring=s? clef=s keysig=s timesig=s pae=s source_url=s",
        )
        require(
            a["decade"] % 10 == 0
            and a["source_url"] == "https://rism.online/sources/" + a["rism_id"],
            "aria metadata",
        )
        doc = "\n".join(
            "@" + k + ":" + a[f]
            for k, f in [
                ("clef", "clef"),
                ("keysig", "keysig"),
                ("timesig", "timesig"),
                ("data", "pae"),
            ]
        )
        require(
            not vrv.validatePAE(doc)
            and vrv.loadData(doc)
            and "<svg" in vrv.renderToSVG(1)
            and len(vrv.renderToMIDI()) > 30,
            "Verovio SVG/MIDI",
        )
        measures = ET.fromstring(vrv.getMEI()).findall(".//{*}measure")
        require(
            measures and all(duration(m) == METER[a["timesig"]] for m in measures),
            "measure duration",
        )


def export(db=DB, install_db=False):
    dest = ROOT / "public/data"
    with duckdb.connect(str(db), read_only=True) as c:
        data = slices(c)
    # Stage and re-read exact serialized bytes outside public/. Only publish after
    # every cross-file and engraving check has passed.
    payloads = {
        k: (
            json.dumps(v, allow_nan=False, ensure_ascii=False, separators=(",", ":"))
            + "\n"
        ).encode()
        for k, v in data.items()
    }
    validate({k: json.loads(v) for k, v in payloads.items()})
    directory = os.open(dest, os.O_RDONLY)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX)
        for k, raw in payloads.items():
            tmp = dest / (k + ".json.tmp")
            with tmp.open("wb") as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
        if install_db:
            os.replace(db, DB)
        for k in payloads:  # meta last
            os.replace(dest / (k + ".json.tmp"), dest / (k + ".json"))
        os.fsync(directory)
    finally:
        os.close(directory)
    print("DuckDB:", data["meta"]["counts"])
    for k, raw in payloads.items():
        print(f"{k}.json: {len(raw):,} bytes")


if __name__ == "__main__":
    export()
