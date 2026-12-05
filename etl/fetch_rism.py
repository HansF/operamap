"""Harvest Italian opera incipits. City and decade refer to the opera premiere."""

import gzip
import hashlib
import os
from tempfile import NamedTemporaryFile
import json
from pathlib import Path
from tempfile import gettempdir
from concurrent.futures import ThreadPoolExecutor
import re
import time
import threading
import xml.etree.ElementTree as ET
import verovio
import unicodedata
from fractions import Fraction
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from build_corago import DB, duckdb

# Search known Italian-language settings by title; verify the attributed composer
# in the result itself. These are premiere places/dates, not manuscript shelfmarks.
REPERTOIRE = """
Rossini|Tancredi
Rossini|Otello
Mozart|Mitridate
Rossini|Il barbiere di Siviglia
Verdi|Macbeth
Gluck|Il trionfo di Clelia
Vivaldi|Giustino
Pergolesi|L'Olimpiade
Mozart|Lucio Silla
Rossini|La Cenerentola
Donizetti|Parisina
Piccinni|La buona figliuola maritata
Cimarosa|Il matrimonio segreto
Pergolesi|La serva padrona
Bellini|Norma
Verdi|Il trovatore
Verdi|Oberto
Mysliveček|La Nitteti
Verdi|La traviata
Rossini|La donna del lago
Donizetti|L'elisir d'amore
Mozart|La clemenza di Tito
Rossini|L'italiana in Algeri
Donizetti|Lucia di Lammermoor
Verdi|Nabucco
Verdi|Rigoletto
Mozart|Così fan tutte
Piccinni|La buona figliuola
Vivaldi|Griselda
Rossini|Ricciardo e Zoraide
Bellini|La sonnambula
Rossini|Torvaldo e Dorliska
Mozart|Don Giovanni
Mozart|Le nozze di Figaro
Mozart|Idomeneo
Hasse|Siroe
Jommelli|Ezio
Rossini|L'equivoco stravagante
Handel|Rodrigo
Handel|Agrippina
Handel|Giulio Cesare
Handel|Alcina
Handel|Ariodante
Handel|Rodelinda
Handel|Tamerlano
Handel|Rinaldo
Hasse|Artaserse
Hasse|La spartana generosa
Pergolesi|Adriano in Siria
Pergolesi|Il Flaminio
Pergolesi|Lo frate nnamorato
Galuppi|Il filosofo di campagna
Paisiello|L'idolo cinese
Paisiello|Il barbiere di Siviglia
Paisiello|Nina
Traetta|Ifigenia in Tauride
Cherubini|Ifigenia in Aulide
Monteverdi|L'incoronazione di Poppea
Jommelli|Fetonte
Hasse|Romolo ed Ersilia
Jommelli|Artaserse
Vivaldi|Orlando furioso
Leo|L'Olimpiade
Vivaldi|Motezuma
""".strip()
VOICES = {
    "S": "Soprano",
    "A": "Contralto",
    "T": "Tenor",
    "B": "Bass",
    "Bar": "Baritone",
    "Mez": "Mezzo-Soprano",
    "Mezzo-S": "Mezzo-Soprano",
}
METER = {
    "c": Fraction(1),
    "c/": Fraction(1),
    **{x: Fraction(x) for x in ("2/4", "3/4", "3/8", "6/8", "12/8", "4/4", "2/2")},
}
_notation_lock = threading.Lock()
_local = threading.local()


def norm(s):
    return " ".join(
        re.findall(
            r"[a-z0-9]+",
            unicodedata.normalize("NFKD", s.casefold())
            .encode("ascii", "ignore")
            .decode(),
        )
    )


def label(obj):
    return next(iter(obj.get("none") or obj.get("en") or [""]), "")


def request(url):
    cache = Path(gettempdir()) / "opera-rism-jsonld-v1"
    cache.mkdir(exist_ok=True)
    path = cache / hashlib.sha256(url.encode()).hexdigest()
    if path.exists():
        try:
            return json.loads(gzip.decompress(path.read_bytes()))
        except (ValueError, EOFError, OSError):
            pass
    for attempt in range(3):
        try:
            time.sleep(0.15)
            with urlopen(
                Request(
                    url,
                    headers={
                        "Accept": "application/ld+json",
                        "User-Agent": "ItalianOperaExplorer/1.0 (local musicology ETL)",
                    },
                ),
                timeout=30,
            ) as f:
                raw = f.read()
                result = json.loads(raw)
                with NamedTemporaryFile(dir=cache, delete=False) as tmp:
                    tmp.write(gzip.compress(raw, compresslevel=1))
                os.replace(tmp.name, path)
                return result
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2**attempt)


def duration(element):
    tag = element.tag.rsplit("}", 1)[-1]
    if tag in ("note", "rest", "chord", "space"):
        if element.get("grace"):
            return Fraction()
        length = element.get("dur", "")
        if not length.isdigit():
            return Fraction(-100)
        dots = int(element.get("dots", 0))
        return Fraction(2 - Fraction(1, 2**dots), int(length))
    length = sum(map(duration, element), Fraction())
    if tag == "tuplet":
        length *= Fraction(
            int(element.get("numbase", "2")), int(element.get("num", "3"))
        )
    return length


def complete_bars(data, meter, clef, key):
    """Use Verovio's parsed durations. Re-encode consecutive complete vocal bars,
    preserving octave, accidentals and rhythms after an anacrusis or initial tacet.
    """
    if not data or not re.search("[A-G]", data):
        return ""
    with _notation_lock:
        if not hasattr(_local, "toolkit"):
            verovio.setDefaultResourcePath(str(Path(verovio.__file__).parent / "data"))
            _local.toolkit = verovio.toolkit()
        toolkit = _local.toolkit
        prefix = f"@clef:{clef}\n@keysig:{key}\n@timesig:{meter}\n@data:"
        if toolkit.validatePAE(prefix + data) or not toolkit.loadData(prefix + data):
            return ""
        root = ET.fromstring(toolkit.getMEI())
        section = root.find(".//{*}section")
        if section is None:
            return ""
        measures = list(section.findall("{*}measure"))
        keep = []
        for m in measures:
            if duration(m) == METER[meter] and m.find(".//{*}note") is not None:
                keep.append(m)
            elif keep:
                break
        if not keep:
            return ""
        # Avoid orphaned control events when trimming.
        for m in measures:
            if m not in keep:
                section.remove(m)
        ET.register_namespace("", "http://www.music-encoding.org/ns/mei")
        if not toolkit.loadData(ET.tostring(root, encoding="unicode")):
            return ""
        rendered = toolkit.renderToPAE()
        if "@data:" not in rendered:
            return ""
        pae = rendered.split("@data:", 1)[1].strip()
        if (
            not pae
            or toolkit.validatePAE(prefix + pae)
            or not toolkit.loadData(prefix + pae)
        ):
            return ""
        check = ET.fromstring(toolkit.getMEI()).findall(".//{*}measure")
        return pae if check and all(duration(m) == METER[meter] for m in check) else ""


def extract(source, opera, composer, city, year):
    content = {
        label(x["label"]): x["value"].get("none", x["value"].get("en", []))
        for x in source.get("contents", {}).get("summary", [])
    }
    if "Language of text" in content and "Italian" not in content["Language of text"]:
        return
    description = " ".join(
        content.get("Description summary", []) + content.get("Title on source", [])
    )
    movements = {}
    for item in source.get("incipits", {}).get("items", []):
        fields = {label(x["label"]): label(x["value"]) for x in item.get("summary", [])}
        ident = item["id"].rsplit("/", 1)[-1]
        group = ident.rsplit(".", 1)[0]
        if fields.get("Title of movement, tempo"):
            movements[group] = fields["Title of movement, tempo"]
        movement = movements.get(group, "")
        if re.search(r"recit|duett|terzett|quartett|coro|finale", movement, re.I):
            continue
        title = fields.get("Text incipit")
        voice = fields.get("Voice/instrument", "").split()
        if not title or not voice or voice[0] not in VOICES or "coro" in voice:
            continue
        if not re.search(
            r"aria|cavatina|rond[oò]|romanza|cabaletta|arietta", movement, re.I
        ) and not (
            len(source.get("incipits", {}).get("items", [])) <= 4
            and re.search(r"\barias?\b", description, re.I)
        ):
            continue
        p = item.get("properties", {})
        meter, clef = p.get("timesig"), p.get("clef")
        key = p.get("keysig", "").replace("n", "")
        if meter not in METER or clef not in ("G-2", "C-1", "C-2", "C-3", "C-4", "F-4"):
            continue
        if key and key not in ["b" + "BEADGCF"[:i] for i in range(1, 8)] + [
            "x" + "FCGDAEB"[:i] for i in range(1, 8)
        ]:
            continue
        pae = complete_bars(p.get("notation", ""), meter, clef, key)
        if pae:
            yield dict(
                rism_id=item["id"].split("/sources/")[1],
                title=title,
                composer=composer,
                opera_title=opera,
                character=fields.get("Role"),
                voice_type=VOICES[voice[0]],
                city=city,
                year=year,
                decade=year // 10 * 10,
                scoring=fields.get("Scoring in movement")
                or next(iter(content.get("Scoring summary", [])), None),
                clef=clef,
                keysig=key,
                timesig=meter,
                pae=pae,
                source_url=item["id"],
            )


def opera_records(line):
    city, year, surname, opera = line.split("|")
    query = urlencode({"q": opera, "rows": 100, "mode": "sources"})
    items = request("https://rism.online/search?" + query)["items"]
    candidates = []
    for hit in items:
        composer = label(
            hit.get("summary", {}).get("sourceComposer", {}).get("value", {})
        )
        title = label(hit["label"]).split(";")[0]
        base_title = norm(re.split(r"[;(,–]", title)[0])
        if norm(surname) not in norm(composer).split() or not (
            base_title == norm(opera)
            or (
                opera in ("Mitridate", "Giulio Cesare", "Idomeneo", "Oberto", "Siroe")
                and base_title.startswith(norm(opera) + " ")
            )
        ):
            continue
        candidates.append((len(title), hit["id"], composer))
    found = {}
    for _, url, composer in sorted(candidates)[:18]:
        source = request(url)
        for record in extract(source, opera, composer, city, int(year)):
            found.setdefault((norm(record["title"]), record["pae"]), record)
        if len(found) >= 14:
            break
    print(f"RISM {opera}: {len(found)}", flush=True)
    return list(found.values())


def repertoire(db=DB):
    with duckdb.connect(str(db), read_only=True) as c:
        rows = c.sql("""select w.title, pe.name,p.city,p.year from works w
          join people pe on w.composer_id=pe.person_id join performances p on w.premiere_event_id=p.event_id
          where p.year is not null and p.city is not null order by w.work_id""").fetchall()

    def short(title):
        return re.sub(r"^(?:l |la |il |le |lo |i )", "", norm(title))

    seen = set()
    for line in REPERTOIRE.splitlines():
        surname, opera = line.split("|")
        matches = [
            (len(t), city, year)
            for t, person, city, year in rows
            if (
                norm(surname) in norm(person).split()
                or (surname == "Handel" and "handel" in norm(person))
            )
            and (short(t) == short(opera) or short(t).startswith(short(opera) + " "))
        ]
        if not matches or (surname, opera) in seen:
            continue
        _, city, year = min(matches)
        seen.add((surname, opera))
        yield f"{city}|{year}|{surname}|{opera}"


def harvest(db=DB):
    found = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        groups = list(pool.map(opera_records, repertoire(db)))
    # Round-robin across settings so prolific composers cannot crowd out small cities.
    for i in range(max(map(len, groups), default=0)):
        for group in groups:
            if i < len(group) and len(found) < 220:
                r = group[i]
                found[r["rism_id"]] = r
    if not 150 <= len(found) <= 250:
        raise ValueError(f"Only {len(found)} distinct aria incipits qualified")
    return list(found.values())


def save(records, db=DB):
    with duckdb.connect(str(db)) as c:
        c.execute(
            "create or replace table arias as select unnest(j,recursive:=true) from (select from_json(?,?) j)",
            [
                json.dumps(records),
                json.dumps(
                    [
                        {
                            k: "INTEGER" if k in ("year", "decade") else "VARCHAR"
                            for k in records[0]
                        }
                    ]
                ),
            ],
        )


if __name__ == "__main__":
    save(harvest())
