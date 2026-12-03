function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Weak, geographically neutral initial prior:
 * Popularity only provides a gentle tie-breaking tilt (+35% max) so a single
 * affirmative evidence clue (+0.63 log) outweighs any fame gap and regional/lesser-known
 * entities remain fully competitive.
 * Unknown or provisional entries retain a slightly wider safety margin against overconfidence.
 */
export function calculateEntityPrior(entity) {
  const metadata = entity?.metadata || {};
  const popularity = Number(metadata.popularity ?? 0);
  const popularityScore = clamp(popularity / 100, 0, 1);

  const sourceConfidence = clamp(Number(metadata.sourceConfidence ?? 1), 0, 1);
  const trustLevel = metadata.trustLevel || "trusted";
  const verificationStatus = metadata.verificationStatus || trustLevel;

  let trustFactor = 1.0;
  if (verificationStatus === "player_submitted") {
    trustFactor = 0.62;
  } else if (verificationStatus === "provisional" || trustLevel === "provisional") {
    trustFactor = 0.74;
  }

  const prior =
    (1 + popularityScore * 0.35) *
    (0.75 + 0.25 * sourceConfidence) *
    trustFactor;

  return Math.max(prior, 1e-6);
}

export function calculateEntityLogPrior(entity) {
  return Math.log(calculateEntityPrior(entity));
}

export function calculatePriors(entities = []) {
  const priors = new Map();
  for (const entity of entities) {
    priors.set(entity.id, calculateEntityPrior(entity));
  }
  return priors;
}
