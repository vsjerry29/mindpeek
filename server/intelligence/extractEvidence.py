"""Offline public-source extractor. Requires the search export, Wikidata5M
transductive triple archive and corpus. No database, oracle or gameplay input."""
from pathlib import Path
import sys, gzip, tarfile, json
from collections import defaultdict, Counter

directory = Path(sys.argv[1])
knowledge = Path(__file__).resolve().parent.parent / "knowledge"

with gzip.open(knowledge/"search.json.gz") as f:
    targets = {("Q"+str(row[1])).encode() for row in json.load(f)}
with gzip.open(knowledge/"wikidata.json.gz") as f:
    targets.update(e["id"][3:].encode() for e in json.load(f) if e["id"].startswith("wd_Q"))

wanted = set(b"P17 P19 P21 P27 P31 P36 P37 P50 P54 P57 P61 P69 P86 P101 P106 P108 P112 P127 P131 P136 P138 P141 P144 P155 P156 P159 P161 P162 P166 P171 P176 P178 P179 P183 P186 P190 P195 P206 P264 P267 P276 P279 P361 P364 P400 P407 P413 P449 P452 P463 P495 P527 P641 P674 P706 P737 P740 P749 P800 P840 P921 P1018 P1038 P1080 P1181 P1303 P1344 P1365 P1412 P1441 P1535 P1552 P1800 P1889 P2061 P2283 P366 P462 P277 P105 P1001 P30 P398 P1860".split())
edges=defaultdict(lambda: defaultdict(list))
counts=Counter()
with tarfile.open(directory/"wikidata5m_transductive.tar.gz","r|gz") as archive:
    for member in archive:
        if not member.isfile() or not member.name.endswith(".txt"):
            continue
        for line in archive.extractfile(member):
            s,p,o=line.strip().split(b'\t')
            if s not in targets or p not in wanted:
                continue
            key=p.decode()
            values=edges[s.decode()][key]
            if len(values)<32:
                values.append(o.decode())
                counts[key]+=1
with open(directory/"edges.json","w") as out:
    json.dump(edges,out,separators=(',',':'))
print("Subjects",len(targets),"with graph",len(edges),counts.most_common(15))
n=0
with gzip.open(directory/"wikidata5m_text.txt.gz") as data, open(directory/"passages.tsv","wb") as out:
    for line in data:
        q,_,text=line.partition(b"\t")
        if q in targets:
            n+=1
            out.write(q+b"\t"+text[:6000].strip().replace(b"\t",b" ")+b"\n")
print("Passages",n)
