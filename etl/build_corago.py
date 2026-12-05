"""Stream the Corago dump, retaining only edges needed by the explorer."""

import csv
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import duckdb
from pyoxigraph import RdfFormat, parse

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data/opera.duckdb"
BASE = "http://corago.unibo.it/resource/"
GROUPS = set(
    "BRANI BRA_AUT SPETTACOLI SPET_BRA SPET_BRA_CAN SPET_RES1 STAGIONI RESPONS PERSONAG DOCUMENTI SWT_DOC_RESP DOC_STRUTTURA SWT_DOC_STRUT_RESP LEGAMI TADE".split()
)
PROPS = set(
    """label type CDP1_work_genre_in_source CP9_first_performed_in R9_is_realised_in
CP2_carried_out_role CP3_carried_out_actor CP8_performed_character P2_has_type
CPBC2_performed CPBC3_took_place_at CPBC47_performance_season CPBC18_document_work
CPBC22_place_of_publication CP5_refers_with CP6_refers_to CPAN1_priority CDP4_is_primary CPBC25_document_fragment CP7_performed_part""".split()
)


def stage(path):
    archive = ROOT / "data/raw/corago.zip"
    count = 0
    with (
        ZipFile(archive) as z,
        z.open("corago_full.nt") as stream,
        path.open("w", newline="") as out,
    ):
        writer = csv.writer(out)
        for q in parse(stream, format=RdfFormat.N_TRIPLES, lenient=True):
            count += 1
            s = q.subject.value.removeprefix(BASE)
            if s.partition("/")[0] not in GROUPS:
                continue
            p = q.predicate.value.rsplit("/", 1)[-1].rsplit("#", 1)[-1]
            if p in PROPS:
                writer.writerow((s, p, q.object.value.removeprefix(BASE)))
    print(f"Streamed {count:,} triples", flush=True)


def build(db=DB):
    with TemporaryDirectory() as tmp, duckdb.connect(str(db)) as con:
        path = Path(tmp) / "edges.csv"
        stage(path)
        con.execute("begin")
        con.execute(
            """create temp table rdf as select distinct * from read_csv(?,
          header=false, auto_detect=false, columns={'s':'VARCHAR','p':'VARCHAR','o':'VARCHAR'},
          delim=',', quote='"', escape='"', nullstr='__NULL__')""",
            [str(path)],
        )
        con.execute(SQL)
        con.execute("commit")


SQL = """
create temp macro edge(prop) as table select s,o from rdf where p=prop;
create temp macro labels(prefix) as table
  select s,min(trim(o)) as name from edge('label')
  where starts_with(s,prefix) and not contains(substr(s,length(prefix)+1),'/')
    and length(s)>length(prefix) group by s;
create temp table authors as
  select replace(e.s,'/CON&','/') as work_id, a.o person_id, lower(l.name) as role, case when primary_role.o='true' then 0 else 1 end priority
  from edge('CP2_carried_out_role') e join edge('CP3_carried_out_actor') a on a.s=e.o
  join labels('BRA_AUT/') l on l.s=e.o left join edge('CDP4_is_primary') primary_role on primary_role.s=e.o;
create or replace table works as
  select l.s work_id, replace(l.name,'*','') title,
    try_cast(regexp_extract(d.name,'[12][0-9]{3}') as integer) first_performance_year,
    coalesce(g.genre,'Unspecified') genre, a.composer_id, a.author_id, prem.o premiere_event_id
  from labels('BRANI/') l
  left join labels('BRANI/ANNO_1ESEC/') d on d.s=replace(l.s,'BRANI/','BRANI/ANNO_1ESEC/')
  left join (select s,min(trim(o)) genre from edge('CDP1_work_genre_in_source') group by s) g on g.s=l.s
  left join (select work_id,first(person_id order by priority,person_id) filter(where role='compositore') composer_id,
    first(person_id order by priority,person_id) filter(where role='librettista') author_id from authors group by work_id) a on a.work_id=l.s
  left join (select s,min(o) o from edge('CP9_first_performed_in') group by s) prem on prem.s=l.s
  where not contains(l.s,'&');
create temp table plans as
  select e.s event_id,w.s work_id, coalesce(try_cast(split_part(priority.o,'/',-1) as int),999) ord
  from edge('CPBC2_performed') e join edge('R9_is_realised_in') w on w.o=e.o
  join works on works.work_id=w.s left join edge('CPAN1_priority') priority on priority.s=e.o;
create or replace table performance_works as select distinct event_id,work_id from plans;
create or replace table performances as
  with venue as (select e.s,min(l.name) as name from edge('CPBC3_took_place_at') e
    join labels('SPETTACOLI/EDIFICIO/') l on l.s=e.o group by e.s),
  season as (select e.s,min(l.name) as name from edge('CPBC47_performance_season') e
    join labels('STAGIONI/') l on l.s=e.o group by e.s),
  events as (select l.s event_id,l.name title,city.name city,v.name venue,d.name raw_date,
    try_cast(regexp_extract(d.name,'[12][0-9]{3}') as int) as year,season.name season
    from labels('SPETTACOLI/') l
    left join labels('SPETTACOLI/LUOGO/') city on city.s=replace(l.s,'/','/LUOGO/')
    left join labels('SPETTACOLI/DATA/') d on d.s=replace(l.s,'/','/DATA/')
    left join venue v on v.s=l.s left join season on season.s=l.s)
  select events.*,p.work_id,w.composer_id,
    case when city is not null then 'T-'||md5(to_json([city,venue])) end theater_id,
    coalesce(strftime(try_strptime(raw_date,'%Y/%m/%d'),'%Y-%m-%d'),cast(year as varchar)) as date
    from events left join (select * from plans qualify row_number() over
    (partition by event_id order by ord,work_id)=1) p using(event_id) left join works w using(work_id);
create or replace table theaters as select distinct theater_id,coalesce(venue,city) as name,city,
  null::varchar country,null::double lat,null::double lon,null::integer opened_year,
  null::varchar coordinate_source from performances where theater_id is not null;
create or replace table cast_links as select distinct e.s event_id,a.o person_id,
  pw.work_id,coalesce(ch.name,n.name) character_name,
  case when lower(v.name) in ('soprano','contralto','tenore','basso','baritono','castrato','mezzosoprano')
  then lower(v.name) end voice_type from edge('CP2_carried_out_role') e
  join edge('CP3_carried_out_actor') a on a.s=e.o
  left join edge('CP7_performed_part') part on part.s=e.o
  left join (select e.o plan_id,min(w.work_id) work_id from edge('R9_is_realised_in') e join works w on w.work_id=e.s group by e.o) pw on pw.plan_id=part.o
  left join edge('CP8_performed_character') h on h.s=e.o left join labels('PERSONAG/') ch on ch.s=h.o
  left join labels('SPET_BRA_CAN/PER_NOME/') n on n.s=replace(e.o,'/','/PER_NOME/')
  left join labels('SPET_BRA_CAN/') v on v.s=e.o
  where starts_with(e.o,'SPET_BRA_CAN/') and starts_with(e.s,'SPETTACOLI/');
create or replace table people as with roles as (
  select person_id,case role when 'compositore' then 'composer' when 'librettista' then 'librettist'
  when 'scenografo' then 'scenographer' else role end role from authors
  union select person_id,'singer' from cast_links
  union select a.o,'scenographer' from edge('CP3_carried_out_actor') a join labels('SPET_RES1/') l
  on a.s=l.s where lower(l.name) like '%scenograf%')
  select l.s person_id,l.name,coalesce(list(distinct role order by role) filter(where role is not null),[]) roles
  from labels('RESPONS/') l left join roles on person_id=l.s where not contains(l.s,'&') group by l.s,l.name;
create or replace table libretto_works as select distinct e.s libretto_id,e.o work_id
  from edge('CPBC18_document_work') e join works on work_id=e.o;
create or replace table librettos as select l.s libretto_id,l.name title,w.work_id,w.author_id,
  try_cast(regexp_extract(d.name,'[12][0-9]{3}') as integer) publication_year,city.name city,
  ded.name dedicatee from labels('DOCUMENTI/') l
  left join (select libretto_id,min(work_id) work_id from libretto_works group by libretto_id) x on x.libretto_id=l.s
  left join works w on w.work_id=x.work_id
  left join labels('DOCUMENTI/DATA/') d on d.s=replace(l.s,'/','/DATA/')
  left join labels('DOCUMENTI/LUOGO/') city on city.s=replace(l.s,'/','/LUOGO/')
  left join (select f.s,min(person.name) as name from edge('CPBC25_document_fragment') f
    join edge('CP2_carried_out_role') e on e.s=f.o
    join labels('SWT_DOC_STRUT_RESP/') r on r.s=e.o join edge('CP3_carried_out_actor') a on a.s=r.s
    join labels('RESPONS/') person on person.s=a.o where lower(r.name) like '%dedicatario%' group by f.s) ded on ded.s=l.s;
create or replace table work_relations as select distinct e.s work_id,l.o related_work_id,t.name relation
  from edge('CP5_refers_with') e join edge('CP6_refers_to') l on l.s=e.o
  join labels('LEGAMI/LLO/') t on t.s=e.o where starts_with(e.s,'BRANI/');
"""

if __name__ == "__main__":
    build()
