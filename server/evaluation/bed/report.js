import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolveCanonicalQuestion } from "../../engine/questionRegistry.js";
import { profiles } from "./oracle.js";
const [prefix,split="confirmation",shards="4",out=prefix]=process.argv.slice(2);
const rows=Array.from({length:Number(shards)},(_,i)=>readFileSync("node_modules/.cache/"+prefix+i+".jsonl","utf8")
  .trim().split("\n").map(JSON.parse)).flat().sort((a,b)=>a.i-b.i);
const expected=profiles(split);
if(rows.length!==expected.length||rows.some((r,i)=>r.i!==i||r.target!==expected[i].labels[0]))throw Error("Incomplete evaluation");
const quantile=(values,q=.5)=>{
  const sorted=values.toSorted((a,b)=>a-b);
  const j=(sorted.length-1)*q;
  return sorted.length?(sorted[Math.floor(j)]+sorted[Math.ceil(j)])/2:null;
};
const count=(r,fn)=>r.filter(fn).length;
const groups={overall:rows,known:rows.filter(r=>r.known),outside:rows.filter(r=>!r.known),
  incorrect:rows.filter(r=>r.noisy),tentative:rows.filter(r=>r.uncertain),...Object.groupBy(rows,r=>r.category)};
const summary={};
for(const [name,group] of Object.entries(groups)){
  const wins=group.filter(r=>r.win);
  const answers=group.flatMap(r=>r.trace),ms=group.flatMap(r=>r.ms);
  const guesses=group.flatMap(r=>r.guesses.map((g,i)=>({...g,correct:Number(r.win&&i===r.guesses.length-1)})));
  const brier=k=>guesses.length?guesses.reduce((sum,g)=>sum+(g[k]-g.correct)**2,0)/guesses.length:null;
  const repeats=g=>{
    const intents=g.trace.map(([q,,k])=>resolveCanonicalQuestion(q,k,g.category).canonicalId);
    return intents.length-new Set(intents).size;
  };
  summary[name]={
    games:group.length,wins:wins.length,firstGuessWins:count(wins,r=>r.guesses.length===1),
    correctFromSearch:count(wins,r=>r.guesses.at(-1).source==="search"),known:count(group,r=>r.known),
    knownWins:count(wins,r=>r.known),guesses:guesses.length,errors:count(group,r=>r.error),
    median:quantile(wins.map(r=>r.trace.length)),medianMs:quantile(ms),p95Ms:quantile(ms,.95),
    maxMs:Math.max(...ms),spelling:count(answers,a=>a[2]?.startsWith("spelling_")),
    questions:answers.length,abstentions:count(answers,a=>a[1]==="Don't Know"),
    exactRepeats:count(group,r=>r.trace.length!==new Set(r.trace.map(a=>a[0])).size),
    canonicalRepeats:count(group,r=>repeats(r)>0),brier:brier("p"),calibratedBrier:brier("cal")
  };
}
console.log(summary.overall);
const write=(name,content)=>writeFileSync(new URL("./"+out+"."+name,import.meta.url),content);
write("json",JSON.stringify(summary,null,2)+"\n");
write("jsonl.gz",gzipSync(rows.map(r=>JSON.stringify(r)+"\n").join(""),{level:9}));
