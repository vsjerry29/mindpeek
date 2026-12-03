function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Evaluates and maintains empirical confidence calibration using held-out outcomes:
 * Brier score, Expected Calibration Error (ECE), reliability diagram bins,
 * and smoothed isotonic/bin calibration mapping.
 */
export function computeBrierScore(records = []) {
  if (!Array.isArray(records) || records.length === 0) return null;
  let sum = 0;
  let count = 0;
  for (const r of records) {
    const p = Number(r?.predictedConfidence);
    const y = r?.correct ? 1 : 0;
    if (!Number.isFinite(p)) continue;
    const pc = clamp(p, 0, 1);
    sum += (pc - y) * (pc - y);
    count++;
  }
  return count > 0 ? Number((sum / count).toFixed(4)) : null;
}

export function buildReliabilityDiagram(records = [], numBins = 10) {
  const bins = Array.from({ length: numBins }, (_, i) => ({
    binIndex: i,
    lowerBound: Number((i / numBins).toFixed(2)),
    upperBound: Number(((i + 1) / numBins).toFixed(2)),
    count: 0,
    correctCount: 0,
    avgConfidence: 0,
    empiricalAccuracy: 0,
    calibrationGap: 0,
  }));

  for (const r of records) {
    const p = Number(r?.predictedConfidence);
    if (!Number.isFinite(p)) continue;
    const clamped = clamp(p, 0, 1);
    const idx = Math.min(numBins - 1, Math.floor(clamped * numBins));
    bins[idx].count += 1;
    bins[idx].avgConfidence += clamped;
    if (r.correct) bins[idx].correctCount += 1;
  }

  let totalCount = 0;
  let weightedEce = 0;
  for (const bin of bins) {
    if (bin.count > 0) {
      bin.avgConfidence = Number((bin.avgConfidence / bin.count).toFixed(4));
      bin.empiricalAccuracy = Number((bin.correctCount / bin.count).toFixed(4));
      bin.calibrationGap = Number(Math.abs(bin.avgConfidence - bin.empiricalAccuracy).toFixed(4));
      totalCount += bin.count;
      weightedEce += bin.count * bin.calibrationGap;
    }
  }

  const ece = totalCount > 0 ? Number((weightedEce / totalCount).toFixed(4)) : null;
  return { bins, ece, sampleCount: totalCount };
}

export class ConfidenceCalibrator {
  constructor(records = [], { numBins = 10, shrinkageWeight = 6 } = {}) {
    this.numBins = numBins;
    this.shrinkageWeight = shrinkageWeight;
    this.updateFromHistory(records);
  }

  updateFromHistory(records = []) {
    const valid = (Array.isArray(records) ? records : []).filter((r) =>
      Number.isFinite(Number(r?.predictedConfidence))
    );
    this.sampleCount = valid.length;
    this.brierScore = computeBrierScore(valid);
    const diagram = buildReliabilityDiagram(valid, this.numBins);
    this.bins = diagram.bins;
    this.ece = diagram.ece;
  }

  /**
   * Calibrates a raw multi-signal score toward empirical hit accuracy
   * using empirical Bayes bin shrinkage (Laplace/Beta prior toward conservative baseline).
   * Requires >= 20 calibration outcomes before applying strong bin adjustments.
   */
  calibrate(rawScore) {
    const raw = clamp(Number(rawScore || 0), 0, 1);
    if (this.sampleCount < 20) {
      return raw;
    }

    const idx = Math.min(this.numBins - 1, Math.floor(raw * this.numBins));
    const bin = this.bins[idx];
    if (!bin || bin.count < 3) {
      return raw;
    }

    // Beta shrinkage toward slightly conservative prior around raw confidence
    const priorMean = clamp(raw * 0.94, 0.05, 0.96);
    const adjusted =
      (bin.correctCount + this.shrinkageWeight * priorMean) /
      (bin.count + this.shrinkageWeight);

    return clamp(Number(adjusted.toFixed(4)), 0, 1);
  }

  getSummary() {
    return {
      sampleCount: this.sampleCount,
      brierScore: this.brierScore,
      ece: this.ece,
      calibratedActive: this.sampleCount >= 20,
      bins: this.bins.filter((b) => b.count > 0),
    };
  }
}
