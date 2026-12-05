# Italian Opera Universe Explorer — Project Specification

## 1. Project Vision
An interactive spatiotemporal, network, and musical-incipit explorer covering three centuries of Italian opera (roughly 1600–1900). Rather than a traditional text-based catalog search, the application lets users visually trace how operas, libretti, singers, and musical themes traveled across European theaters, mutated across composers, and sounded on stage.

---

## 2. Core Datasets & Technical Specifications

### A. Corago LOD (University of Bologna)
* **Description:** The definitive Linked Open Data knowledge graph for Italian opera repertoire, libretto editions, and historical performance events.
* **Access & Identifiers:**
  * Zenodo Archive (Version `20230407`): `https://zenodo.org/records/7821713` (`10.5281/zenodo.7821713`)
  * Newer Zenodo Record referenced on Corago portal: `https://doi.org/10.5281/zenodo.22676056`
  * Web Portal: `http://corago.unibo.it/lod`
* **Format & Scale:** Compressed N-Triples (`.nt` inside `.zip`, ~177 MB compressed / ~3.5 GB uncompressed).
  * **~22,493** operatic works
  * **~58,517** libretto editions
  * **~41,849** historical staged events/performances
* **Ontologies Used:**
  * CIDOC-CRM (Erlangen version)
  * FRBRoo (`efrbroo`) — distinguishes between abstract *Work*, *Expression* (musical setting/libretto text), and *Manifestation/Event* (specific theater staging)
  * Corago Semantic Model (`https://github.com/paolobonora/Corago-SM`)

### B. RISM Open Data (Répertoire International des Sources Musicales)
* **Description:** Global catalog of historical musical manuscripts and early prints, providing machine-readable **musical incipits** (opening melodies) for thousands of Baroque and Classical opera arias.
* **Access:** `https://opac.rism.info/` (Open Data / Linked Data dumps in MARCXML & RDF).
* **Key Data Fields:**
  * **Plaine & Easie (PAE) Code:** Compact ASCII notation encoding clef, key signature, time signature, pitch, and rhythm of an aria's opening bars.
  * **Dramatic Metadata:** Character/role name, voice type (*Soprano, Castrato, Contralto, Tenore, Basso*), act/scene placement, and scoring/instrumentation.

### C. Supplementary Score & Geospatial Sources
* **IMSLP / `ZheqiDAI/MusicScore` (Hugging Face):** Up to 200k classical score pages + JSON metadata for linking full vocal/orchestral scores where public-domain scans exist.
* **Wikidata / GeoNames:** For resolving historical theater names (e.g., *Teatro San Cassiano*, *Teatro di San Carlo*, *Teatro alla Scala*) to exact latitude/longitude coordinates and modern city names.

---

## 3. Data Engineering & Local ETL Architecture

Hosting a live public SPARQL triple store is heavy and unnecessary for an exploratory app. Instead, flatten the RDF graph into a fast local analytical store during a one-time build step:

1. **Stream-Parse N-Triples:** Use Python (`rdflib` or Rust-backed `pyoxigraph`) to ingest the `.nt` dump without loading all 3.5 GB into RAM at once.
2. **Materialize Core Relational Tables (DuckDB or SQLite):**
   * `works` (`work_id`, `title`, `first_performance_year`, `genre`)
   * `librettos` (`libretto_id`, `work_id`, `author_id`, `publication_year`, `city`, `dedicatee`)
   * `performances` (`event_id`, `work_id`, `composer_id`, `theater_id`, `city`, `date`, `season`)
   * `people` (`person_id`, `name`, `roles`: composer / librettist / singer / scenographer)
   * `cast_links` (`event_id`, `person_id`, `character_name`, `voice_type`)
   * `theaters` (`theater_id`, `name`, `city`, `country`, `lat`, `lon`, `opened_year`)
3. **Export Static Slices / Local API:** Query DuckDB to export pre-aggregated JSON indices (per-decade performance counts, theater coordinates, composer-librettist collaboration edges, diffusion arcs) or expose a lightweight local FastAPI / DuckDB-Wasm frontend.

---

## 4. Spatiotemporal Diffusion Module (Core Feature)

### A. Three Diffusion Modes
Because Corago LOD models opera using FRBRoo (*Work → Expression → Performance Event*), the explorer should support three distinct ways a musical piece spreads across Italy:

1. **Single-Work Diffusion (Premiere → Revivals):** Track one specific opera (e.g., Verdi's *La traviata*, Rossini's *Il barbiere di Siviglia*, Puccini's *La bohème*) radiating outward from its premiere theater to other Italian cities over the following months and years.
2. **Libretto Mutation (Text → Multiple Composers):** Track a single libretto (e.g., Pietro Metastasio’s *Artaserse* or *Adriano in Siria*) as 40–70 different composers set the exact same text to new music across Rome, Venice, Naples, Milan, and Turin over decades.
3. **Regional Wave / Genre Heatmap:** Aggregate all ~41,849 Corago performance events by decade to watch the center of gravity shift—from 17th-century Venice, to 18th-century Naples (*opera buffa* & *opera seria*), to 19th-century Milan (La Scala) and Rome.

### B. Diffusion Data Pipeline
To animate spread smoothly without client-side lag:
* **Normalize Events:** Group `performances` by `work_id` (or `libretto_id`), sort chronologically by `date`, and designate the earliest event as the **Origin Node** (`is_premiere: true`).
* **Compute Diffusion Edges:** Generate directed edges (`origin_city → target_city`, `delta_years`) linking the premiere (or nearest prior staging) to each subsequent staging.
* **Geocode Theaters:** Map Corago's theater URIs to a compact `theaters.json` lookup via Wikidata.

### C. Visual & Interactive Mechanics
* **Arc Flow Map:** Animated curved trajectories radiating from the premiere city to each receiving city as the timeline advances.
* **Pulse & Cumulative Decay:** Active premieres pulse brightly on their exact year; past stagings remain as persistent nodes sized by total performance count so cultural hubs become immediately visible.
* **Timeline Scrubber + Play/Pause:** Drag across years or hit Play to watch the peninsula light up chronologically, paired with a synchronized chronological event log.

---

## 5. Additional Exploration Paths

### Path B: The Golden-Age Singer & Diva Network
* **Concept:** Map the real-world touring circuits and rivalries of star singers (e.g., Farinelli, Giovanni Carestini, Giuditta Pasta, Maria Malibran).
* **UI Experience:** Force-directed graph + theater itinerary map. Clicking a singer highlights every theater they performed at, which composers tailored roles for their specific vocal range, and which co-stars shared billing with them.

### Path C: The Playable "Aria Incipit" Wall
* **Concept:** Turn RISM's Plaine & Easie strings into an interactive musical browsing experience.
* **UI Experience:** Filter arias by city, decade, and voice type (e.g., *Venice, 1740s, Castrato*). Render the opening bars on the fly in the browser using **Verovio (WebAssembly)** and synthesize playback via Web Audio / MIDI so users can *hear* melodic trends across cities and eras.

---

## 6. Recommended Tech Stack
* **ETL & Data Prep:** Python 3.12+, `pyoxigraph` (fast RDF parsing), `duckdb`, `geopy` / Wikidata SPARQL reconciliation.
* **Frontend Framework:** SvelteKit or React + Vite + TypeScript.
* **Visualization & Music Rendering:**
  * **Maps:** MapLibre GL JS or D3-Geo (with historical map tiles or clean dark basemap).
  * **Graphs:** D3-force or Sigma.js / Graphology (handles thousands of nodes smoothly).
  * **Music Notation & Audio:** `verovio` (WASM) + `tone` (Tone.js) for instant PAE-to-SVG rendering and MIDI playback.