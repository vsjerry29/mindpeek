"""Build WordNet noun-sense lookup from the WordNet 3.0 distribution.
Format reference https://wordnet.princeton.edu/documentation/wndb5wn
Run inside the same public-data directory as prepareSearch.py.
"""
from functools import lru_cache
from zipfile import ZipFile
import json

z=ZipFile("wordnet.zip")
words={}
parents={}
lex={}
for line in z.open("wordnet/data.noun"):
    if not line[0:1].isdigit():
        continue
    f=line.split(b"|")[0].decode().split()
    sid=f[0]
    lex[sid]=int(f[1])
    j=4+2*int(f[3],16)
    words[sid]=set(f[4:j:2])
    parents[sid]=[f[p+1] for p in range(j+1,len(f),4) if f[p] in {"@","@i"}]

@lru_cache(None)
def above(i):
    out=set(words[i])
    for p in parents[i]:
        out.update(above(p))
    return out

domains={5:"animals",6:"objects",13:"food"}
groups={
 "animals":{
  "mammal":"mammal", "fish":"fish", "amphibian":"amphibian", "reptile":"reptile",
  "bird":"bird", "bird_of_prey":"bird_of_prey", "invertebrate":"invertebrate",
  "aquatic":"aquatic_vertebrate aquatic_mammal", "insect_species":"insect",
  "feline":"feline", "marsupial":"marsupial", "primate_species":"primate",
  "rodent_species":"rodent", "reptile_snake":"snake", "marine_habitat":"cetacean",
  "has_horns_antlers":"antelope deer", "lays_eggs":"bird",
 },
 "objects":{
  "musical_instrument":"musical_instrument", "percussion_instrument":"percussion_instrument",
  "string_instrument":"stringed_instrument", "wind_instrument":"wind_instrument",
  "keyboard_instrument":"keyboard_instrument", "handheld":"hand_tool hand_glass writing_implement",
  "portable":"hand_tool writing_implement luggage", "wearable":"clothing garment footwear wearable",
  "keeps_time":"timepiece", "measuring_tool":"measuring_instrument measuring_device",
  "mechanical_tool":"machine_tool", "kitchen_item":"kitchen_utensil cooking_utensil",
  "household_item":"household_appliance furniture kitchen_utensil",
  "writing_reading":"writing_implement", "optical_lens":"optical_instrument",
  "electronic":"electronic_device computer", "sharp_blade":"knife cutting_implement",
  "footwear_item":"footwear", "sitting_furniture":"seat",
 },
 "food":{
  "beverage":"beverage drinkable", "contains_meat":"meat meat_dish",
  "contains_cheese":"cheese", "dessert_item":"dessert", "sweet":"dessert candy sweet",
  "soup_or_stew":"soup stew", "alcoholic_drink":"alcoholic_beverage",
  "contains_dairy":"dairy_product", "baked_bread_pastry":"bread pastry",
  "has_noodles_pasta":"pasta noodle", "seafood_dish":"seafood", "frozen_food":"frozen_dessert",
 }
}
result={}
for line in z.open("wordnet/index.noun"):
    if line.startswith(b" "):
        continue
    f=line.decode().split()
    # First (most commonly attested) noun sense. Never infer a negative
    # property solely because an ancestor is missing.
    sid=f[-int(f[2])]
    domain=domains.get(lex[sid])
    name=f[0].replace("_"," ")
    if not domain or len(name)<3:
        continue
    ancestors=above(sid)
    if domain=="objects" and {"building","structure","facility","road","way","area"} & ancestors:
        continue
    if domain=="animals" and {"taxonomic_group","genus","order"} & ancestors:
        continue
    traits=[key for key,types in groups[domain].items() if ancestors.intersection(types.split())]
    result[name]=[domain,traits]
with open("english-nouns.json","w") as out:
    json.dump(result,out)
print(len(result))
