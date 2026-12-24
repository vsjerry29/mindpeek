import test from "node:test";
import assert from "node:assert/strict";
import { evidence, channel, design, infer } from "../intelligence/belief.js";
import { createMindPeekApp } from "../index.js";
import { assertion } from "../intelligence/ontology.js";
import { proposals } from "../intelligence/discovery.js";
import { view, spelling } from "../intelligence/catalog.js";
import { installIntelligenceViews, rollbackIntelligenceViews } from "../intelligence/migration.js";
import { MindPeekIntelligence } from "../intelligence/index.js";
import { resolveCanonicalQuestion } from "../engine/questionRegistry.js";

test("five-way Bayesian design agrees with direct mutual information, including missing target",()=>{
  const col=Int8Array.of(4,-4,0);
  const belief={p:[.48,.29,.13],other:.10};
  const joint=[...belief.p,belief.other];
  const conditional=[...col,0].map(code=>channel(code,7.30/15));
  let mi=0;
  for(const row of conditional)assert.ok(Math.abs(row.reduce((a,b)=>a+b)-1)<1e-12);
  for(let j=0;j<5;j++){
    const marginal=joint.reduce((sum,p,i)=>sum+p*conditional[i][j],0);
    for(let i=0;i<4;i++){
      const c=conditional[i][j];
      mi+=joint[i]*c*Math.log2(c/marginal);
    }
  }
  assert.ok(Math.abs(design(col,belief).gain-mi)<1e-10);
  assert.equal(design(Int8Array.of(0,0,0),belief).gain,0);
  assert.equal(channel(4)[4],channel(-4)[4]);
  assert.ok(channel(4)[0]/channel(-4)[0]>channel(4)[2]/channel(-4)[2]);
});

test("full history scores late arrivals, handles contradictions and retains positive support after errors",()=>{
  const x=(attribute,answer)=>({attribute,answer,question:"Example?"});
  const h=evidence({answers:[x("bird","Yes"),x("bird","No"),x("male","Don't Know")]});
  assert.deepEqual(h.conflicts,["bird"]);assert.equal(h.observations.length,0);
  const pool={rows:[{id:"early"},{id:"late"}],priors:[1],excluded:new Set(),column:()=>[-4,4]};
  const obs=evidence({answers:[x("fast_runner_swimmer","Yes"),x("athlete","Probably")]});
  const result=infer(pool,obs);
  assert.equal(result.leaders[0].entity.id,"late");
  assert.ok(result.p[0]>0&&result.other>0);
  assert.ok(Math.abs(result.p[0]+result.p[1]+result.other-1)<1e-12);
  pool.excluded.add(1);assert.equal(infer(pool,obs).p[1],0);
});

test("typed facts keep ambiguity, negative knowledge and non-applicability distinct",()=>{
  const e={id:"x",attributes:{bird:false},metadata:{conflicts:["wild"],notApplicable:["director"],retrievedAt:"2024-01-01"}};
  assert.equal(assertion(e,"bird").value,false);
  assert.equal(assertion(e,"director").status,"not_applicable");
  assert.equal(assertion(e,"wild").status,"ambiguous");
  assert.equal(assertion(e,"carnivore").status,"unknown");
  assert.equal(assertion(e,"bird").observedAt,"2024-01-01");
});

test("model differences attach to an existing identity, never mutating shared verified facts",()=>{
  const original={id:"wd_Q42",label:"Douglas Adams",category:"characters",attributes:{writer:true},metadata:{trustLevel:"verified_external"}};
  const {entities}=proposals({candidateQuestions:[{attributeHint:"radio_drama",question:"Did they write radio plays?",entityAnswers:{douglasadams:true}}],
    candidates:[{label:"Douglas Adams",attributes:{writer:false}}]},"characters",[],[],[{entity:original}]);
  assert.equal(entities.length,1);
  assert.equal(entities[0].attributes.writer,true);
  assert.equal(entities[0].attributes.radio_drama,true);
  assert.equal(entities[0].id,original.id);
  assert.equal(original.attributes.radio_drama,undefined);
  assert.equal(assertion(entities[0],"radio_drama").source,"proposal");
  assert.equal(assertion(entities[0],"writer").status,"confirmed");
});

test("production path uses V4, falls back on provider failure and rolls back derived views without data loss",async t=>{
  const calls=[];
  const {hybridEngine:engine,knowledgeBase:kb,store}=createMindPeekApp({
    databasePath:":memory:",disableRemoteSync:true,enableWikimediaDiscovery:false,
    callGeminiFn:async()=>{calls.push("first");throw Error("429");},
    callGroqFn:async({userPrompt})=>{
      calls.push("second");assert.equal(JSON.parse(userPrompt).clues.length,3);
      return {provider:"groq:test",parsed:{searchQueries:["mechanical device"],candidateQuestions:[]}};
    }
  });
  t.after(()=>{store.close();kb.close();});
  assert.ok(engine instanceof MindPeekIntelligence);
  const session={category:"objects",answers:[],questionHistory:[],wrongGuesses:0,turnsSinceLastGuess:0,
    engineState:{},rejectedGuesses:[],maxQuestions:25,aiCallsUsed:0};
  for(const answer of ["Yes","No","Yes"]){
    const turn=await engine.nextTurn(session);
    assert.equal(turn.diagnostics.engine,"mindpeek-intelligence-v4");
    assert.equal(turn.type,"question");
    session.engineState=turn.engineState;
    session.answers.push({attribute:turn.attribute,question:turn.question,answer});
    session.turnsSinceLastGuess++;
  }
  const turn=await engine.nextTurn(session);
  assert.deepEqual(calls,["first","second"]);
  assert.equal(turn.fallbackUsed,true);
  assert.equal(turn.provider,"groq:test");
  const base=engine.catalog.get("objects");
  const one=view(base,[],[base.rows[0].label]),two=view(base,[],[]);
  assert.ok(one.excluded.has(0)&&!two.excluded.has(0));
  const before=kb.getEntityCount();
  rollbackIntelligenceViews(kb.storage.database);
  installIntelligenceViews(kb.storage.database);
  assert.equal(kb.getEntityCount(),before);
});

test("surface questions retain different canonical IDs across persistence",()=>{
  const ids=new Set([...spelling].map(([key,text])=>resolveCanonicalQuestion(text,key,"objects").canonicalId));
  assert.equal(ids.size,spelling.size);
});


test("a new source identity joins midgame and survives only after validation and reveal",async t=>{
  const incoming={id:"wiki_aneroid_recorder",label:"Aneroid pressure recorder",types:["object"],category:"objects",
    attributes:{measuring_tool:true,physical_object:true,portable:true,electronic:false},
    metadata:{summary:"An instrument used for measuring atmospheric pressure.",trustLevel:"verified_external",
      sources:[{name:"wikipedia",id:"Aneroid pressure recorder"}]}};
  const externalRetriever={searchByRelations:async()=>({entities:[]}),
    searchAndRetrieve:async()=>[incoming],resolveCanonicalEntity:async()=>incoming};
  const {hybridEngine:engine,knowledgeBase:kb,store}=createMindPeekApp({
    databasePath:":memory:",disableRemoteSync:true,externalRetriever,enableWikimediaDiscovery:true,
    proposeFn:async()=>({provider:"fixture",lookupTitles:[incoming.label],candidates:[],
      candidateQuestions:[{attributeHint:"weather_use",question:"Is it used to predict the weather?",
        entityAnswers:[{label:incoming.label,value:true}]}]})
  });
  t.after(()=>{kb.close();store.close();});
  const session={category:"objects",sessionId:crypto.randomUUID(),answers:[
    {attribute:"portable",answer:"Yes",question:"Can you carry it?"},
    {attribute:"measuring_tool",answer:"Yes",question:"Does it measure something?"},
    {attribute:"electronic",answer:"No",question:"Is it electronic?"}],
    engineState:{},rejectedGuesses:[],maxQuestions:25,wrongGuesses:0,turnsSinceLastGuess:3};
  const turn=await engine.nextTurn(session);
  const selected=turn.engineState.discoveredEntities.find(x=>x.id===incoming.id);
  assert.ok(selected?.attributes.weather_use);
  assert.equal(kb.get(incoming.id),null);
  session.engineState=turn.engineState;
  const result=await engine.recordRevealedOutcome({session,revealedAnswer:incoming.label});
  assert.equal(result.targetEntityId,incoming.id);
  assert.equal(kb.get(incoming.id).attributes.weather_use,undefined);
  assert.equal((await engine.recordRevealedOutcome({session,revealedAnswer:incoming.label})).duplicate,true);
});
