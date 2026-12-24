// This module has no application imports. Omitted facts elicit "Don't Know".
import { readFileSync } from "node:fs";

const continents = {
  asia: "india japan china taiwan korea saudi_arabia lebanon philippines",
  europe: "uk germany france italy ireland spain sweden finland switzerland iceland slovenia",
  north_america: "us mexico cuba", south_america: "brazil argentina peru", oceania: "australia"
};
const tokens = s => s.split(" ");
export const identity = name => name.toLowerCase().normalize("NFD")
  .replace(/\p{M}/gu,"").replace(/^(the|an|a) /,"").replace(/[^\p{L}\p{N}]/gu,"");

export function profiles(split) {
  const rows = [];
  let category;
  for (const line of readFileSync(new URL(split+".txt",import.meta.url),"utf8").trim().split(/\r?\n/)) {
    if (line.startsWith("[")) { category = line.slice(1,-1); continue; }
    if (!line) continue;
    const [names, properties] = line.split(":");
    const facts = tokens(properties);
    const values = new Map();
    const mark = (keys,answer) => tokens(keys).forEach(k=>values.set(k,answer));
    const partition = (keys) => {
      if (tokens(keys).some(k=>facts.includes(k))) mark(keys,false);
    };
    const has = k => facts.includes(k);
    const year = Number(facts.find(k=>/^\d{4}$/.test(k)));
    if (category==="animals") {
      mark("animal",true);
      partition("mammal reptile fish bird amphibian invertebrate");
      if(has("bird")) mark("lays_eggs",true);
      if (!has("bird")) mark("bird_of_prey",false);
      if(has("mammal") && !has("can_fly")) mark("can_fly",false);
    }
    if (category==="characters") {
      mark("male",has("m")); mark("fictional",has("fiction")); mark("human",!has("fiction"));
      if(!has("fiction")) mark("human_species",true);
      if (year && year<1900) mark("alive",false);
      for(const date of [1950,1980,2000]) if(year) mark("birth_before_"+date,year<date);
    }
    if (category==="movies") {
      partition("tv_series movie");
      mark("live_action",!has("animated")); mark("animated",false);
      for(const date of [1980,1990,2005,2016])mark("debut_before_"+date,year<date);
      mark("released_after_2010",year>2010);mark("released_after_2020",year>2020);
      mark("released_before_1995",year<1995);
    }
    if (category==="objects") {
      mark("physical_object",true);mark("chemical_element",has("element"));
      partition("keyboard_instrument wind_instrument percussion_instrument string_instrument");
      if(has("element"))mark("musical_instrument handheld wearable electronic kitchen_item household_item wooden",false);
    }
    if (category==="food") {
      mark("beverage",has("beverage"));partition("sweet savory");
      if(has("vegetarian_friendly"))mark("contains_meat",false);
    }
    if (category==="places") {
      mark("sovereign_country",has("country"));mark("city",has("city"));
      mark("landmark",has("landmark"));
      if(has("country")||has("city"))mark("water_body mountain_place",false);
    }
    if(category==="anything") {
      mark("human animal fictional movie tv_series physical_object",false);
      mark("abstract_concept",!has("space"));
      mark("scientific_phenomenon",has("science"));mark("psychological_effect",has("psychology"));
      mark("table_game",has("game"));mark("historic_event",has("event"));
    }
    const region=Object.keys(continents).find(r=>has(r)||tokens(continents[r]).some(has)) || (has("africa")?"africa":null);
    if(region) {
      for(const c of [...Object.keys(continents),"africa"]) mark("origin_"+c,c===region);
      if (!has(region)||tokens(continents[region]||"").some(has))
        for(const c of tokens(Object.values(continents).join(" ")))mark("origin_"+c,has(c));
      if(has("india")) mark("origin_south_asia",true);
    }
    for(const key of facts)mark(key.replace(/^!/,""),!key.startsWith("!"));
    const labels=names.split("|");
    rows.push({category,labels,values});
  }
  const ids=new Set(rows.map(r=>identity(r.labels[0])));
  if(ids.size!==rows.length) throw Error("Duplicate evaluation identity");
  return rows;
}

// Interpret the actual displayed wording separately from the engine's feature encoder.
function spelling(name,text) {
  const letters=name.normalize("NFD").toUpperCase().replace(/[^A-Z]/g,"");
  if(!letters || !/name|title/i.test(text)) return;
  const contains=text.match(/contain the letter ([A-Z])\?/);
  if(contains)return letters.includes(contains[1]);
  const length=text.match(/more than (\d+) letters/);
  if(length)return letters.length>Number(length[1]);
  if(text.includes("more than one word"))return name.trim().split(/\s+/).length>1;
  if(text.includes("start with a vowel"))return "AEIOU".includes(letters[0]);
  if(text.includes("end with a vowel"))return "AEIOU".includes(letters.at(-1));
  if(text.includes("start with a letter from A to M"))return letters[0]<="M";
  if(text.includes("contain a repeated letter"))return new Set(letters).size<letters.length;
  if(text.includes("contain a number"))return /\d/.test(name);
}

export function answerer(row,index) {
  let count=0;
  const noisy = index%5===2;
  const uncertain = index%4===1;
  return ({question,attribute})=>{
    let fact=spelling(row.labels[0],question) ?? row.values.get(attribute);
    if(typeof fact!=="boolean") return "Don't Know";
    count++;
    if(noisy && count===3) fact=!fact;
    if(uncertain && count%3===1) return fact?"Probably":"Probably Not";
    return fact?"Yes":"No";
  };
}
