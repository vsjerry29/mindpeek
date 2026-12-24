import { concept, design } from "./belief.js";
import { spelling } from "./catalog.js";
import { special } from "./ontology.js";
import { getQuestionDefinition, getAvailableQuestions } from "../engine/questionGraph.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import { resolveCanonicalQuestion } from "../engine/questionRegistry.js";
import { collectCatalogQuestions } from "../engine/adaptiveInquiry.js";

function eligible(key,history,category) {
  if(history.asked.has(key))return false;
  if(category==="objects"&&key==="physical_object"||category==="animals"&&key==="animal")return false;
  if(key.startsWith("origin_")&&[...history.asked].filter(k=>k.startsWith("origin_")).length>=2)return false;
  if(["argentine","portuguese","multi_origin"].includes(key))return false;
  if(history.known.musical_instrument==="YES"&&/tool|furniture|kitchen_item|sharp_blade|optical_lens|wearable|writing_reading|time_measurement|footwear/.test(key))return false;
  if(history.known.mammal==="YES"&&["lays_eggs","can_fly"].includes(key))return false;
  if(category==="characters"&&history.asked.has("fictional")&&history.known.fictional==="NO"&&key==="human")return false;
  if(key==="spiral_horns"&&history.known.has_horns_antlers!=="YES")return false;
  if(key==="chemical_element"&&!["anything","objects"].includes(category))return false;
  if(["table_game","historic_event"].includes(key)&&category!=="anything")return false;
  if(history.known.chemical_element==="YES"&&!["metallic","chemical_element"].includes(key))return false;
  if(history.known.table_game==="YES"||history.known.historic_event==="YES")return false;
  if(category==="anything"){
    const branch=history.known;
    const established=k=>["YES","PROBABLY_YES"].includes(branch[k]);
    const gate=new Set(["human","animal","movie","fictional","physical_object","tv_series",
      "abstract_concept","scientific_phenomenon","psychological_effect","table_game","historic_event"]);
    if(!gate.has(key)&&!["human","animal","fictional","physical_object","movie","tv_series","abstract_concept"].some(established))
      return false;
    if(established("scientific_phenomenon")||established("psychological_effect")){
      if(/^(origin_|credit_|chemical_element|physical_object|human|fictional|animal|animated|electronic|metallic|wearable|handheld)/.test(key))return false;
    }
  }
  if(category==="anything"&&history.known.abstract_concept==="YES"&&
    !["abstract_concept","scientific_phenomenon","psychological_effect","table_game","historic_event","ancient_pre1900"].includes(key)&&
    !history.known.scientific_phenomenon)return false;
  if(category==="anything"&&/^(food|actor|musician|sport|musical|wearable|electronic|genre|athlete|birth|debut|released|alive|male|mammal|bird|reptile|sovereign|has_|tech_brand)/.test(key)&&
    !["human","animal","fictional","movie","tv_series","physical_object"].some(k=>history.known[k]==="YES"))return false;
  if(category==="characters"&&/^birth_|^historical$/.test(key)&&history.known.human!=="YES")return false;
  if(history.groups.has(concept(key))&&["format","identity","animation","date","age"].includes(concept(key)))return false;
  return true;
}
function nameCost(answers,key){
  const names=answers.filter(a=>spelling.has(a.attribute));
  const unknown=names.filter(a=>/know/i.test(a.answer)).length;
  if(unknown>=2)return 0;
  if(key.includes("length_")&&names.some(a=>a.attribute.includes("length_")))return 0;
  const recent=answers.slice(-2).every(a=>spelling.has(a.attribute));
  const letter=key.startsWith("spelling_has");
  // Explicit cost for asking about a spelling that the player may not use.
  return (unknown?.16:1)*(recent?.35:1)*(letter?.48:1)*(answers.length<4?.012:.29);
}
export async function plan(pool,belief,h,session,buffered,lookup,stats={}){
  const {category,answers}=session;
  const remaining=session.maxQuestions-answers.length;
  if(remaining<=0)return null;
  const options=[];
  const available=getAvailableQuestions([...pool.fields.keys()].filter(k=>!spelling.has(k)),h.known,category);
  const add=(key,cost,source,question)=>{
    if(!cost||!key||h.asked.has(key))return;
    const info=design(pool.column(key),belief,1/(1+.75*(h.groups.get(concept(key))||0)));
    if(info.gain<.0001)return;
    const payoff=Math.max(0,info.nextWin-(belief.leaders[0]?.probability||0));
    // Information is in bits. Utility separately prices answerability and the
    // value of a correct guess next turn as the question budget runs down.
    const stat=stats[key];
    const learned=stat?.timesAsked>=8?1-Math.min(.55,stat.unknownRate):1;
    const utility=learned*cost*(info.gain+payoff*(remaining<=3?1:.15));
    options.push({attribute:key,source,question,utility,...info});
  };
  for(const key of available){
    if(!eligible(key,h,category))continue;
    const def=getQuestionDefinition(key,category);
    const related=h.groups.get(concept(key))||0;
    const skipped=Object.keys(h.known).filter(k=>h.known[k]==="UNKNOWN"&&!spelling.has(k)).length;
    const expectedAnswer=(answers.length+2-skipped)/(answers.length+2);
    if(key.startsWith("origin_")&&related>=3)continue;
    add(key,expectedAnswer*(def.answerability??.85)*(def.difficulty==="hard"?.65:1)/(1+related),
      "ontology",special[key]||def.question);
  }
  for(const [key,question] of spelling)add(key,nameCost(answers,key),"name",question);
  const catalog=await collectCatalogQuestions({
    category,expandedKnown:h.expanded,answers:answers.map(a=>({...a,attribute:a.attribute||""})),
    candidates:{getRanked:n=>belief.leaders.slice(0,n)}
  },lookup);
  for(const q of [...catalog,...buffered]){
    const key=q.attributeHint;
    if(key&&!spelling.has(key)&&eligible(key,h,category))add(key,.8,q._catalogSource||"context",q.question);
  }
  const priorIntents=new Set(answers.map(a=>resolveCanonicalQuestion(a.question,a.attribute,category).canonicalId));
  for(const opt of options.sort((a,b)=>b.utility-a.utility)){
    if(opt.source==="name")return opt;
    const gate=evaluateQuestionQualityGate({category,answers,question:opt.question,attribute:opt.attribute,
      questionHistory:session.questionHistory,knownAttributes:h.known,autoSimplify:false});
    if(!gate.valid||priorIntents.has(gate.canonicalId))continue;
    return {...opt,question:gate.question,canonicalIntent:gate.canonicalId};
  }
  return null;
}

export function decide(belief,proposal,session,confidence,clues){
  const remaining=session.maxQuestions-session.answers.length;
  const [top,second]=belief.leaders;
  if(!top||session.wrongGuesses>=3)return "uncertain";
  if(top.entity.metadata?.trustLevel==='provisional')return remaining>0&&proposal?'question':'uncertain';
  const p=top.probability,runner=second?.probability||0;
  if(remaining<=0||!proposal){
    return clues>=2&&p>.005&&belief.other<.97?"guess":"uncertain";
  }
  if(clues<3||session.turnsSinceLastGuess===0)return "question";
  const next=Math.max(0,proposal.nextWin-p);
  const regret=(runner+belief.other)*(1+(session.wrongGuesses||0));
  const price=.018+.12/remaining;
  const stalled=session.answers.slice(-4).filter(a=>/know/i.test(a.answer)).length>=3;
  if(stalled&&clues>=5&&p>regret&&p>runner*8&&p>.22&&next<price)return "guess";
  // With spare guesses, asking until the last turn wastes the opportunity
  // to use a rejection. Only spend that option on a supported contender.
  const spare=2-(session.wrongGuesses||0);
  if(spare>0&&remaining<=spare+1&&confidence>price&&p>belief.other&&p>.08&&
      (next<price||p>runner*1.5))return "guess";
  if(confidence>.50 && confidence>regret && next<price && p>runner*2 &&
      (p>.78||proposal.gain<.095||remaining<=2))return "guess";
  return "question";
}
