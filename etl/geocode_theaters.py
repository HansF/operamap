"""WGS84 city centroids from GeoNames, with venue-specific overrides."""

import json
import re
import time
from urllib.request import Request, urlopen
from urllib.parse import urlencode
from build_corago import DB, duckdb

# City, modern country (ISO 3166-1), latitude, longitude.
CITIES = {
    "Napoli": ("IT", 40.85216, 14.26811),
    "Venezia": ("IT", 45.43713, 12.33265),
    "Milano": ("IT", 45.46427, 9.18951),
    "Roma": ("IT", 41.89193, 12.51133),
    "Firenze": ("IT", 43.77925, 11.24626),
    "Parigi": ("FR", 48.85341, 2.34880),
    "Bologna": ("IT", 44.49381, 11.33875),
    "Genova": ("IT", 44.40478, 8.94439),
    "Torino": ("IT", 45.07049, 7.68682),
    "Vienna": ("AT", 48.20849, 16.37208),
    "Londra": ("GB", 51.50853, -0.12574),
    "Palermo": ("IT", 38.11660, 13.36360),
    "Lisbona": ("PT", 38.72509, -9.14980),
    "Barcellona": ("ES", 41.38879, 2.15899),
    "Parma": ("IT", 44.79935, 10.32618),
    "Trieste": ("IT", 45.64953, 13.77678),
    "Modena": ("IT", 44.64783, 10.92539),
    "Livorno": ("IT", 43.54427, 10.32615),
    "Dresda": ("DE", 51.05089, 13.73832),
    "Verona": ("IT", 45.43854, 10.99380),
    "Padova": ("IT", 45.40797, 11.88586),
    "Madrid": ("ES", 40.41650, -3.70256),
    "Ferrara": ("IT", 44.83804, 11.62057),
    "Brescia": ("IT", 45.53558, 10.21472),
    "Vicenza": ("IT", 45.54672, 11.54750),
    "Lucca": ("IT", 43.84369, 10.50447),
    "Mantova": ("IT", 45.16031, 10.79784),
    "Reggio Emilia": ("IT", 44.69825, 10.63125),
    "Praga": ("CZ", 50.08804, 14.42076),
    "Siena": ("IT", 43.31822, 11.33064),
    "Bergamo": ("IT", 45.69601, 9.66721),
    "Pavia": ("IT", 45.19205, 9.15917),
    "Cremona": ("IT", 45.13325, 10.02129),
    "Monaco di Baviera": ("DE", 48.13743, 11.57549),
    "Piacenza": ("IT", 45.05242, 9.69342),
    "Braunschweig": ("DE", 52.26594, 10.52673),
    "Pisa": ("IT", 43.70853, 10.40360),
    "Amburgo": ("DE", 53.55073, 9.99302),
    "San Pietroburgo": ("RU", 59.93863, 30.31413),
    "Ancona": ("IT", 43.60717, 13.51030),
    "Udine": ("IT", 46.06930, 13.23715),
    "Perugia": ("IT", 43.11220, 12.38878),
    "Berlino": ("DE", 52.52437, 13.41053),
    "Messina": ("IT", 38.19394, 15.55256),
    "Corfù": ("GR", 39.62441, 19.92016),
    "Treviso": ("IT", 45.66673, 12.24160),
    "Cagliari": ("IT", 39.23054, 9.11917),
    "Pesaro": ("IT", 43.90921, 12.91640),
    "Ravenna": ("IT", 44.41344, 12.20121),
    "Lodi": ("IT", 45.30989, 9.50085),
    "Porto": ("PT", 41.14850, -8.61097),
    "Novara": ("IT", 45.44694, 8.62118),
    "Macerata": ("IT", 43.29789, 13.45293),
    "Alessandria": ("IT", 44.90924, 8.61007),
    "Senigallia": ("IT", 43.71626, 13.20882),
    "Como": ("IT", 45.80819, 9.08320),
    "Varese": ("IT", 45.82058, 8.82511),
    "Rovigo": ("IT", 45.06982, 11.79022),
    "Faenza": ("IT", 44.29007, 11.87948),
    "Copenaghen": ("DK", 55.67594, 12.56553),
    "Eszterháza": ("HU", 47.62173, 16.87088),
    "Crema": ("IT", 45.36264, 9.68176),
    "Varsavia": ("PL", 52.22977, 21.01178),
    "Graz": ("AT", 47.06733, 15.44197),
    "Gorizia": ("IT", 45.94088, 13.62167),
    "Fermo": ("IT", 43.16296, 13.72274),
    "Vercelli": ("IT", 45.32163, 8.41989),
    "Rimini": ("IT", 44.05755, 12.56528),
    "Arezzo": ("IT", 43.46276, 11.88068),
    "Casale Monferrato": ("IT", 45.13338, 8.45250),
    "Forlì": ("IT", 44.22177, 12.04144),
    "Trento": ("IT", 46.06787, 11.12108),
    "Monza": ("IT", 45.58005, 9.27246),
    "Mannheim": ("DE", 49.48910, 8.46694),
    "Cuneo": ("IT", 44.39071, 7.54828),
    "Amsterdam": ("NL", 52.37403, 4.88969),
    "Cadice": ("ES", 36.52672, -6.28910),
    "New York": ("US", 40.71427, -74.00597),
    "Chieti": ("IT", 42.34827, 14.16494),
    "Catania": ("IT", 37.49223, 15.07041),
    "Pistoia": ("IT", 43.93064, 10.92365),
    "Jesi": ("IT", 43.52142, 13.24368),
    "Spoleto": ("IT", 42.74071, 12.73899),
    "Valencia": ("ES", 39.47391, -0.37966),
    "Lipsia": ("DE", 51.33962, 12.37129),
    "Palma di Maiorca": ("ES", 39.56939, 2.65024),
    "Fiume": ("HR", 45.32673, 14.44241),
    "Lugo": ("IT", 44.42137, 11.91094),
    "Zara": ("HR", 44.11578, 15.22514),
    "Cesena": ("IT", 44.13910, 12.24315),
    "Viterbo": ("IT", 42.41937, 12.10560),
    "Fano": ("IT", 43.84052, 13.01665),
    "Nizza": ("FR", 43.70313, 7.26608),
    "Foligno": ("IT", 42.95488, 12.70268),
    "Stoccarda": ("DE", 48.78232, 9.17702),
    "Prato": ("IT", 43.88050, 11.09699),
    "Camerino": ("IT", 43.13866, 13.06785),
    "Bonn": ("DE", 50.73438, 7.09549),
    "Breslavia": ("PL", 51.10286, 17.03006),
    "Cento": ("IT", 44.73099, 11.28716),
    "Urbino": ("IT", 43.72621, 12.63633),
    "Salisburgo": ("AT", 47.79941, 13.04399),
    "Bassano": ("IT", 45.76656, 11.72739),
    "Bruxelles": ("BE", 50.85045, 4.34878),
    "Ratisbona": ("DE", 49.01513, 12.10161),
    "Castel San Pietro": ("IT", 44.39854, 11.58546),
    "Dublino": ("IE", 53.33306, -6.24889),
    "Lubiana": ("SI", 46.05108, 14.50513),
    "Brno": ("CZ", 49.19522, 16.60796),
    "Ascoli Piceno": ("IT", 42.85351, 13.57395),
    "Imola": ("IT", 44.35916, 11.71320),
    "Mestre": ("IT", 45.49167, 12.24538),
    "Potsdam": ("DE", 52.39886, 13.06566),
    "Belluno": ("IT", 46.14262, 12.21560),
    "Kassel": ("DE", 51.31667, 9.50000),
    "Recanati": ("IT", 43.40381, 13.55379),
    "Saluzzo": ("IT", 44.64671, 7.49309),
    "Terni": ("IT", 42.56335, 12.64329),
    "Innsbruck": ("AT", 47.26266, 11.39454),
    "Mosca": ("RU", 55.75204, 37.61781),
    "Rio de Janeiro": ("BR", -22.90642, -43.18223),
    "Este": ("IT", 45.22338, 11.66379),
    "Asti": ("IT", 44.90162, 8.20751),
    "Bastia": ("FR", 42.70219, 9.45123),
    "Civitavecchia": ("IT", 42.09325, 11.79674),
    "Wolfenbüttel": ("DE", 52.16442, 10.54095),
    "Düsseldorf": ("DE", 51.22319, 6.77927),
    "L'Aquila": ("IT", 42.35055, 13.39954),
    "Versailles": ("FR", 48.80359, 2.13424),
    "Bayreuth": ("DE", 49.94782, 11.57893),
    "Bratislava": ("SK", 48.14816, 17.10674),
    "Cingoli": ("IT", 43.37573, 13.20787),
    "Codogno": ("IT", 45.16187, 9.70216),
    "Sassuolo": ("IT", 44.54320, 10.78480),
    "Città del Messico": ("MX", 19.42847, -99.12766),
    "Hannover": ("DE", 52.37052, 9.73322),
    "Teramo": ("IT", 42.66123, 13.69901),
    "Calcutta": ("IN", 22.56263, 88.36304),
    "Ludwigsburg": ("DE", 48.89731, 9.19161),
    "Sassari": ("IT", 40.72586, 8.55552),
    "Bolzano": ("IT", 46.49067, 11.33982),
    "Carpi": ("IT", 44.78237, 10.87770),
    "Città di Castello": ("IT", 43.46556, 12.23750),
    "Reggio Calabria": ("IT", 38.11047, 15.66129),
    "Volterra": ("IT", 43.40251, 10.86152),
    "Buenos Aires": ("AR", -34.61315, -58.37723),
    "Correggio": ("IT", 44.76737, 10.78345),
    "Orvieto": ("IT", 42.71924, 12.11249),
    "Savona": ("IT", 44.30905, 8.47715),
    "Costantinopoli": ("TR", 41.01384, 28.94966),
    "Gubbio": ("IT", 43.34996, 12.57309),
    "Odessa": ("UA", 46.48572, 30.74383),
    "San Giovanni in Persiceto": ("IT", 44.63838, 11.18419),
    "[Roma]": ("IT", 41.89193, 12.51133),
    "Klagenfurt": ("AT", 46.62472, 14.30528),
    "Lecco": ("IT", 45.85589, 9.39704),
    "Pillnitz (Dresda)": ("DE", 51.00730, 13.87565),
    "Rovereto": ("IT", 45.89040, 11.04053),
    "Trapani": ("IT", 38.01760, 12.53617),
    "Cortona": ("IT", 43.27467, 11.98533),
    "Foggia": ("IT", 41.45845, 15.55188),
    "Jaromerice": ("CZ", 49.09408, 15.89331),
    "Voghera": ("IT", 44.99151, 9.01175),
    "Colorno": ("IT", 44.92572, 10.37361),
    "Vigevano": ("IT", 45.31407, 8.85437),
    "Legnago": ("IT", 45.19365, 11.30227),
    "Piazzola sul Brenta": ("IT", 45.53845, 11.78437),
    "Tortona": ("IT", 44.89784, 8.86374),
    "Ascoli": ("IT", 42.85351, 13.57395),
    "Casalmaggiore": ("IT", 44.98981, 10.42055),
    "Fabriano": ("IT", 43.33941, 12.90327),
    "Montecarlo": ("MC", 43.7392, 7.4272),
    "Poggio a Caiano": ("IT", 43.81378, 11.05186),
    "Bari": ("IT", 41.12066, 16.86982),
    "Pescia": ("IT", 43.88710, 10.68849),
    "San Severino Marche": ("IT", 43.23028, 13.17990),
    "Todi": ("IT", 42.77881, 12.41202),
    "Guastalla": ("IT", 44.91172, 10.66186),
}

# Positions of historical sites, including theaters rebuilt on the same site.
VENUES = {
    ("Milano", "Teatro alla Scala"): (45.4675, 9.1895, 1778),
    ("Napoli", "Teatro San Carlo"): (40.8375, 14.2494, 1737),
    ("Venezia", "Teatro La Fenice"): (45.4337, 12.3336, 1792),
    ("Venezia", "Teatro San Cassiano"): (45.4381, 12.3313, 1637),
    ("Roma", "Teatro Argentina"): (41.8955, 12.4769, 1732),
    ("Roma", "Teatro Valle"): (41.8975, 12.4738, 1727),
    ("Roma", "Teatro Costanzi"): (41.9004, 12.4957, 1880),
    ("Bologna", "Teatro Comunale"): (44.4965, 11.3504, 1763),
    ("Firenze", "Teatro della Pergola"): (43.7732, 11.2613, 1657),
    ("Genova", "Teatro Carlo Felice"): (44.4082, 8.9343, 1828),
    ("Parma", "Teatro Regio"): (44.8031, 10.3262, 1829),
    ("Torino", "Teatro Regio"): (45.0706, 7.6883, 1740),
    ("Torino", "Teatro Carignano"): (45.0696, 7.6841, 1753),
    ("Milano", "Teatro Carcano"): (45.4570, 9.1951, 1803),
}


def wikidata(pairs):
    """Match Italian labels or aliases within the documented city. Reject ambiguities."""
    from collections import defaultdict
    from math import cos, radians

    result = {}
    for start in range(0, len(pairs), 20):
        batch = pairs[start : start + 20]
        values = " ".join(
            json.dumps(name, ensure_ascii=False) + "@it" for _, name in batch
        )
        query = (
            """SELECT DISTINCT ?name ?point WHERE { VALUES ?name { %s }
          { ?place rdfs:label ?name } UNION { ?place skos:altLabel ?name }
          ?place wdt:P625 ?point ; wdt:P31/wdt:P279* wd:Q24354 . }"""
            % values
        )
        url = "https://query.wikidata.org/sparql?" + urlencode(
            {"query": query, "format": "json"}
        )
        try:
            with urlopen(
                Request(
                    url,
                    headers={
                        "User-Agent": "ItalianOperaExplorer/1.0 (historical theater research)",
                        "Accept": "application/sparql-results+json",
                    },
                ),
                timeout=10,
            ) as f:
                rows = json.load(f)["results"]["bindings"]
        except (OSError, ValueError, KeyError) as e:
            print(f"Wikidata unavailable ({e}); using known sites and city centroids.")
            break
        matches = defaultdict(set)
        for row in rows:
            point = re.fullmatch(r"Point\(([-.\d]+) ([-.\d]+)\)", row["point"]["value"])
            if not point:
                continue
            lon, lat = map(float, point.groups())
            for city, name in batch:
                _, clat, clon = CITIES[city]
                if (
                    row["name"]["value"] == name
                    and ((lat - clat) ** 2 + ((lon - clon) * cos(radians(lat))) ** 2)
                    ** 0.5
                    < 0.10
                ):
                    matches[city, name].add((lat, lon))
        for pair, points in matches.items():
            if len(points) == 1:
                result[pair] = points.pop()
        time.sleep(1)
    return result


def geocode(db=DB):
    with duckdb.connect(str(db)) as c:
        venues = c.sql("""select t.city,t.name,count(*) n from theaters t join performances p using(theater_id)
                          group by 1,2 order by n desc,1,2""").fetchall()
        candidates = [
            (city, name)
            for city, name, n in venues
            if city in CITIES
            and name != city
            and (city, name) not in VENUES
            and n >= 20
        ]
        remote = wikidata(candidates)
        updates = []
        for city, name, _ in venues:
            if city not in CITIES:
                continue
            country, lat, lon = CITIES[city]
            source, opened = "GeoNames city centroid", None
            if (city, name) in VENUES:
                lat, lon, opened = VENUES[city, name]
                source = "historical theater"
            elif (city, name) in remote:
                lat, lon = remote[city, name]
                source = "Wikidata theater"
            updates.append((country, lat, lon, opened, source, city, name))
        c.execute("begin")
        c.executemany(
            """update theaters set country=?,lat=?,lon=?,opened_year=?,coordinate_source=?
                         where city=? and name=?""",
            updates,
        )
        located, total = c.execute("""select count(t.lat),count(*) from performances p
                               left join theaters t using(theater_id)""").fetchone()
        print(
            f"Geocoded {located:,}/{total:,} performances ({located / total:.2%}); {len(remote)} Wikidata sites"
        )
        if located / total < 0.9:
            raise ValueError("Performance coordinate coverage below 90%")
        c.execute("commit")


if __name__ == "__main__":
    geocode()
