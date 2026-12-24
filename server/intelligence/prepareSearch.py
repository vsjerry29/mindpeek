"""Prepare engine search inputs from public Wikimedia data. Offline only.
Run in the folder containing the Parquet, sitelink and hourly view files.
No access to the application, games, target lists or customer SQLite files.
"""
import duckdb
from pathlib import Path

db = duckdb.connect()
db.execute("set threads=3;set memory_limit='1400MB'")
db.execute("""CREATE TABLE pop AS SELECT regexp_extract(item,'(Q[0-9]+)',1) qid,
    cast(n as integer) links FROM read_csv('pop.tsv', delim='\t',header=true,
    columns={'item':'varchar','n':'varchar'})""")
db.execute("""CREATE TABLE translations AS SELECT qid,
    string_agg(DISTINCT title,'|' ORDER BY title) titles, bool_or(lang<>'ja') regional
    FROM read_parquet(['ta.parquet','hi.parquet','bn.parquet','te.parquet','ml.parquet','ja.parquet'])
    WHERE length(title)<65 and not contains(title,'|') GROUP BY qid""")
db.execute("""CREATE TABLE audience(title varchar, num integer)""")
for hour in ['20260314-130000','20260319-200000','20260327-030000']:
    assert Path(hour+'.gz').is_file()
    db.execute("""INSERT INTO audience SELECT replace(article,'_',' '),sum(n)
        FROM read_csv('"""+hour+""".gz',compression='gzip',delim=' ',quote='',header=false,
           ignore_errors=true,columns={'site':'varchar','article':'varchar','n':'integer','b':'varchar'})
        WHERE site in ('en','en.m') AND n>=2 GROUP BY article""")
db.execute(r"""COPY (
SELECT substr(qid,2),coalesce(links,0),regexp_replace(e.title,' \([^()]+\)$',''),e.description,e.title,
    coalesce(hits,0),coalesce(titles,''),coalesce(regional,false)
FROM (SELECT DISTINCT qid,title,description FROM 'en.parquet' WHERE qid is not null
    AND description is not null AND length(description)<270) e LEFT JOIN pop using(qid)
    LEFT JOIN translations using(qid)
    LEFT JOIN (SELECT title, sum(num) hits FROM audience GROUP BY title) a using(title)
WHERE links>=12 OR regional OR hits>=24 OR
    regexp_matches(description,'Indian|Tamil|South Asian|Sri Lankan|Malayalam|Telugu|Bollywood|Bengali|Kannada|food|dish|cuisine|musical instrument')
ORDER BY qid
) TO 'english.tsv' (DELIMITER '\t',HEADER false,QUOTE '')""")
