import { installIntelligenceViews } from "./migration.js";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { normalizeKey, lookupKey } from "../knowledge/normalizer.js";
import { getCategoryAttributes } from "../engine/questionGraph.js";
import { derive, assertion, special } from "./ontology.js";
import { mergeEntityRecords } from "../knowledge/externalRetriever.js";

let search;
function* secondary(category){
  search??=JSON.parse(gunzipSync(readFileSync(new URL("../knowledge/search.json.gz",import.meta.url))));
  for(const [c,id,label,summary,links,title,hits,translations,ancestors,alternate] of search){
    if(category!=="anything"&&c!==category&&!alternate?.includes(category))continue;
    yield {category:category==="anything"?c:category,id:"wd_Q"+id,label,aliases:[title,...(translations||'').split('|')].filter(Boolean),
      metadata:{summary,wikipediaTitle:title||label,links,hits,ancestors,source:"wikidata-search",
        trustLevel:"verified_external",sourceConfidence:.87},attributes:{}};
  }
}

const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const spelling=new Map([
  ["words","have more than one word"],
  ["start","start with a vowel"],["end","end with a vowel"],
  ["half","start with a letter from A to M"],["repeat","contain a repeated letter"],
  ["number","contain a number"],
  ...[4,6,8,10,12,16].map(n=>["length_"+n,"have more than "+n+" letters"]),
  ...[...alphabet].map(letter=>["has_"+letter.toLowerCase(),"contain the letter "+letter])
].map(([key,q])=>["spelling_"+key,"Does the English name or title "+q+"?"]));

function nameSignals(name) {
  const letters=name.normalize("NFD").toUpperCase().replace(/[^A-Z]/g,"");
  if(!letters||/[^\p{Script=Latin}\p{N}\p{M}\s\p{P}\p{S}]/u.test(name))return [];
  const chars=new Set(letters);
  return [/\s/.test(name.trim()),/[AEIOU]/.test(letters[0]),/[AEIOU]/.test(letters.at(-1)),
    letters[0]<="M",chars.size<letters.length,/\d/.test(name),
    ...[4,6,8,10,12,16].map(n=>letters.length>n),...[...alphabet].map(l=>chars.has(l))];
}

export function prior(row) {
  const m=row.metadata||{};
  if(m.source==="wikidata-search")return .5+Math.pow(Math.min(240,m.links)/40,1.65)+Math.log1p(m.hits||0)**2/3;
  if(m.trustLevel==="provisional")return 1;
  return 1+Math.exp((Math.min(100,Number(m.popularity)||0)-45)/15);
}

function encode(row,fields) {
  const facts=derive(row), codes=new Int8Array(fields.size);
  for(const key of new Set([...Object.keys(facts),...Object.keys(row.attributes||{})])){
    const j=fields.get(key);
    if(j==null)continue;
    const a=assertion(row,key,facts);
    if(a.value===null)continue;
    codes[j]=(a.value?1:-1)*(a.confidence>=.94?4:a.confidence>=.83?3:a.confidence>=.70?2:1);
  }
  // A legal suffix is rarely part of a spoken brand name.
  const display=row.category==="brands"?row.label.replace(/,?\s+(?:Inc\.?|LLC|Ltd\.?|AG|plc|Corporation|Company|Group|Limited|Holdings|Co\.?)$/i,""):row.label;
  const name=nameSignals(display);
  let i=0;
  for(const key of spelling.keys()){
    if(name.length)codes[fields.get(key)]=name[i++]?5:-5;
  }
  return codes;
}

function register(names,key,i){
  if(!key)return;
  if(!names.has(key))names.set(key,i);
  else if(names.get(key)!==i)names.set(key,-1);
}
function makePool(storage,category){
  const rows=[],ids=new Map(),names=new Map(),localLabels=new Map();
  const add=row=>{
    const i=rows.length;
    rows.push(row);ids.set(row.id,i);
    for(const n of [row.label,...(row.aliases||[])])register(names,lookupKey(n),i);
  };
  const query=category==="anything"?"SELECT * FROM entities":"SELECT * FROM entities WHERE category=?";
  for(const raw of storage.database.prepare(query).iterate(...(category==="anything"?[]:[category]))){
    const entity=storage.deserializeEntity(raw,{category});
    if(!entity)continue;
    const key=entity.category+"::"+normalizeKey(entity.label);
    const prev=localLabels.get(key);
    if(prev!=null && (entity.id.startsWith("seed_")||rows[prev].id.startsWith("seed_"))){
      const old=rows[prev];
      rows[prev]=entity.id.startsWith("seed_")?mergeEntityRecords(entity,old):mergeEntityRecords(old,entity);
      ids.set(entity.id,prev);continue;
    }
    localLabels.set(key,rows.length);add(entity);
  }
  const count=rows.length;
  for(const row of secondary(category)){
    if(ids.has(row.id)){
      const local=rows[ids.get(row.id)];
      if(row.metadata.ancestors&&local.category===row.category)local.metadata={...local.metadata,ancestors:row.metadata.ancestors};
      for(const label of row.aliases)register(names,lookupKey(label),ids.get(row.id));
      continue;
    }
    if(localLabels.has(row.category+"::"+normalizeKey(row.label)))continue;
    add(row);
  }
  const fields=new Map([...new Set([...getCategoryAttributes(category),...Object.keys(special),...spelling.keys()])].map((key,j)=>[key,j]));
  const columns=Array.from(fields,()=>new Int8Array(rows.length));
  const priors=Float64Array.from(rows,prior);
  for(const {entity,rounds} of storage.database.prepare(
    "SELECT entity,rounds FROM v4_repeat_targets WHERE category=?").all(category)){
    const i=ids.get(entity);
    if(i!=null)priors[i]*=1+Math.min(.3,Math.log1p(rounds)*.07);
  }
  const totals=new Map();
  let first=0,second=0;
  rows.forEach((row,i)=>{
    const group=(i<count?"local:":"search:")+row.category;
    totals.set(group,(totals.get(group)||0)+priors[i]);
    const codes=encode(row,fields);
    for(let j=0;j<codes.length;j++)columns[j][i]=codes[j];
  });
  // With no category supplied, give broad domains equal prior mass so
  // importing more names in one domain cannot drown out entire branches.
  for(let i=0;i<rows.length;i++){
    if(category==="anything")priors[i]/=totals.get((i<count?"local:":"search:")+rows[i].category);
    if(i<count)first+=priors[i];else second+=priors[i];
  }
  // A mixture of local and external recall protects both the long tail and the
  // player's likely head choices. Indexed status is never inferred from a game.
  for(let i=0;i<rows.length;i++)priors[i]*=i<count?.62/first:.38/second;
  return {rows,ids,names,count,priors,fields,columns};
}

export class Catalog {
  constructor(storage){installIntelligenceViews(storage.database);this.storage=storage;this.pools=new Map();}
  get(category){
    const version=this.storage.database.prepare("PRAGMA data_version").get().data_version;
    const rev=version+":"+(this.storage.entityRevision||0);
    if(rev!==this.rev){this.pools.clear();this.rev=rev;}
    if(!this.pools.has(category))this.pools.set(category,makePool(this.storage,category));
    return this.pools.get(category);
  }
}

// A game may add rows and amend uncertain cells. All affected columns are
// private to that turn. A second player never inherits an unverified prediction.
export function view(pool,discoveries=[],rejections=[]){
  const {fields,columns,names,ids}=pool;
  const changes=new Map(),extra=new Map();
  const rows=discoveries.length?pool.rows.slice():pool.rows;
  for(const entity of discoveries){
    let i=ids.get(entity.id)??extra.get(entity.id);
    if(i==null&&!entity.id.startsWith("wd_"))i=names.get(lookupKey(entity.label));
    if(i==null||i<0){
      i=rows.length;rows.push(entity);extra.set(entity.id,i);
    }else rows[i]=mergeEntityRecords(rows[i],entity);
    changes.set(i,encode(rows[i],fields));
  }
  const excluded=new Set();
  for(const label of rejections){
    const i=names.get(lookupKey(label));
    if(i>=0)excluded.add(i);
    for(let j=0;j<rows.length;j++)if(normalizeKey(rows[j].label)===normalizeKey(label))excluded.add(j);
  }
  const cache=new Map();
  const column=key=>{
    if(cache.has(key))return cache.get(key);
    const j=fields.get(key);
    if(j!=null&&!changes.size)return columns[j];
    const values=new Int8Array(rows.length);
    if(j==null){
      rows.forEach((r,i)=>{
        if(typeof r.attributes?.[key]!=="boolean")return;
        const a=assertion(r,key,{});
        if(a.value!==null)values[i]=(a.value?1:-1)*(a.confidence>.8?3:1);
      });
    }else{
      values.set(columns[j]);
      for(const [i,codes] of changes)values[i]=codes[j];
    }
    cache.set(key,values);return values;
  };
  return {rows,column,excluded,fields,priors:pool.priors,local:pool.count};
}
