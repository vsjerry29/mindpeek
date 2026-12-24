import { normalizeAnswer } from "../engine/probability.js";
import { canonicalizeAttributeKey, resolveCanonicalQuestion } from "../engine/questionRegistry.js";
import { propagateImplications } from "../engine/questionGraph.js";

const outcomes=["YES","NO","PROBABLY_YES","PROBABLY_NO","UNKNOWN"];
const reliability=[0,.34,.56,.76,.91,.995];
function entropy(values){
  let h=0;
  for(const p of values)if(p>0)h-=p*Math.log2(p);
  return h;
}

// A latent Boolean trait emits five player responses. Nonzero slip rates keep
// every hypothesis recoverable. "Don't know" has identical likelihood for all.
export function channel(code,base=.5,discount=1) {
  const r=reliability[Math.abs(code)]*discount;
  const t=(1-r)*base+(code>0?r:0);
  return [.012+.722*t,.734-.722*t,.024+.102*t,.126-.102*t,.104];
}
function model(base,discount=1){
  return Array.from({length:11},(_,i)=>channel(i-5,base,discount));
}
function prevalence(col){
  let yes=0,no=0;
  for(let i=0;i<col.length;i++){
    if(col[i]>0)yes++;else if(col[i]<0)no++;
  }
  // One-sided reporting is common in graphs. A missing property is a mixture,
  // not the complement of an asserted one.
  const missing=col.length-yes-no;
  return Math.max(.09,Math.min(.91,(yes+.30*missing+6)/(col.length+12)));
}
export function concept(key){
  if(/^(birth_before_|historical$)/.test(key))return "age";
  if(/^(debut_before_|released_)/.test(key))return "date";
  if(/^origin_/.test(key))return "origin";
  if(/^spelling_length_/.test(key))return "length";
  if(/^(fictional|human)$/.test(key))return "identity";
  if(/^(animated|live_action)$/.test(key))return "animation";
  if(/^(tv_series|movie)$/.test(key))return "format";
  if(/^(mammal|bird|amphibian|reptile|fish|invertebrate)$/.test(key))return "class";
  return key;
}
export function evidence(session) {
  const known={},observations=[],asked=new Set(),conflicts=new Set(),groups=new Map();
  for(const a of session.answers||[]){
    const attr=canonicalizeAttributeKey(a.attribute)||resolveCanonicalQuestion(a.question,a.attribute,session.category).canonicalId;
    if(!attr)continue;
    const answer=normalizeAnswer(a.answer);
    asked.add(attr);
    if(answer==="UNKNOWN"){known[attr]??=answer;continue;}
    if(known[attr]&&known[attr]!=="UNKNOWN"&&known[attr].endsWith("YES")!==answer.endsWith("YES")){
      conflicts.add(attr);known[attr]="UNKNOWN";
    }
    if(conflicts.has(attr))continue;
    known[attr]=answer;
  }
  // Keep the contradiction visible but avoid learning either side as truth.
  const disjoint=[["mammal","bird","reptile","amphibian","fish","invertebrate"],
    ["human","fictional"],["city","sovereign_country"]];
  for(const family of disjoint){
    const yes=family.filter(k=>known[k]==="YES");
    if(yes.length>1)for(const k of yes){known[k]="UNKNOWN";conflicts.add(k);}
  }
  for(const [key,answer] of Object.entries(known)){
    if(answer==="UNKNOWN")continue;
    const family=concept(key);
    const n=groups.get(family)||0;
    groups.set(family,n+1);
    observations.push({key,index:outcomes.indexOf(answer),discount:1/(1+.75*n)});
  }
  return {known,expanded:propagateImplications(known),observations,asked,groups,conflicts:[...conflicts]};
}

export function infer(pool,history) {
  const {rows,column,priors,excluded}=pool;
  const logs=new Float64Array(rows.length);
  const newCount=rows.length-priors.length;
  const available=newCount?.84:.9;
  // Discovery reallocates a bounded share. A result without an independently
  // resolved identity may drive clarification but cannot be a final answer.
  for(let i=0;i<logs.length;i++){
    logs[i]=excluded.has(i)?-Infinity:Math.log(i<priors.length?priors[i]*available:.06/newCount);
  }
  // Work in log likelihood ratios vs the undiscovered hypothesis. Its
  // predictive distribution is the smoothed marginal for this question.
  for(const {key,index,discount} of history.observations){
    const col=column(key), responses=model(prevalence(col),discount);
    const ratios=responses.map(p=>Math.log(p[index]/responses[5][index]));
    for(let i=0;i<logs.length;i++)logs[i]+=ratios[5+col[i]];
  }
  const other=Math.log(.1);
  let max=other;
  for(const value of logs)if(value>max)max=value;
  let total=Math.exp(other-max);
  for(let i=0;i<logs.length;i++)total+=logs[i]=Math.exp(logs[i]-max);
  const leaders=[];
  for(let i=0;i<logs.length;i++){
    const p=logs[i]/=total;
    if(!p||(leaders.length>=20&&p<=leaders.at(-1).probability))continue;
    let j=leaders.length;
    while(j>0&&leaders[j-1].probability<p)j--;
    leaders.splice(j,0,{entity:rows[i],probability:p,i});
    if(leaders.length>20)leaders.pop();
  }
  return {p:logs,other:Math.exp(other-max)/total,leaders};
}

// Exact discrete BED on the entire pool. Sufficient statistics group entities
// with identical response likelihoods, not a top-k approximation. The second
// quantity is the probability of being right after one question and a MAP guess.
export function design(col,belief,discount=1){
  const mass=new Float64Array(11),best=new Float64Array(11);
  mass[5]=belief.other;
  for(let i=0;i<col.length;i++){
    const j=col[i]+5,p=belief.p[i];
    mass[j]+=p;
    if(p>best[j])best[j]=p;
  }
  if(mass[5]>.999999)return {gain:0,nextWin:belief.leaders?.[0]?.probability||0,coverage:0};
  const responses=model(prevalence(col),discount);
  const mean=new Float64Array(5),next=new Float64Array(5);
  let conditional=0;
  for(let j=0;j<mass.length;j++){
    if(!mass[j])continue;
    conditional+=mass[j]*entropy(responses[j]);
    for(let k=0;k<5;k++){
      mean[k]+=mass[j]*responses[j][k];
      next[k]=Math.max(next[k],best[j]*responses[j][k]);
    }
  }
  return {gain:Math.max(0,entropy(mean)-conditional),nextWin:next.reduce((a,b)=>a+b,0),coverage:1-mass[5]};
}
