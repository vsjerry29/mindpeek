import assert from "node:assert/strict";
import { KnowledgeBase } from "./importer.js";

const kb = new KnowledgeBase(":memory:");

kb.addMany([
  {
    id: "Q1",
    label: "Lionel Messi",
    aliases: ["Messi", "Leo Messi"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true,
      footballer: true,
      argentine: true,
      actor: false,
    },
  },
  {
    id: "Q2",
    label: "Cristiano Ronaldo",
    aliases: ["Ronaldo", "CR7"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true,
      footballer: true,
      portuguese: true,
      actor: false,
    },
  },
  {
    id: "Q3",
    label: "Batman",
    aliases: ["Bruce Wayne"],
    category: "characters",
    types: ["fictional_character"],
    attributes: {
      human: false,
      footballer: false,
      fictional: true,
      superhero: true,
    },
  },
]);

assert.equal(kb.getEntityCount(), 3);
assert.equal(kb.getByAttribute("footballer", true).length, 2);
assert.equal(kb.searchAlias("CR7")[0]?.id, "Q2");
assert.equal(kb.getBoundedEntities({ category: "characters", limit: 2 }).length, 2);

console.log("Knowledge storage test passed:", kb.stats());
kb.close();
