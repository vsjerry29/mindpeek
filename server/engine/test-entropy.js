import { entropy } from "./entropy.js";

console.log("50/50:");
console.log(entropy([0.5, 0.5]));

console.log("\n90/10:");
console.log(entropy([0.9, 0.1]));

console.log("\n99/1:");
console.log(entropy([0.99, 0.01]));