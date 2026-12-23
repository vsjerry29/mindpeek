export class CandidateRetriever {
  constructor(
    knowledgeBase,
    {
      maxCandidates = 200,
      minCandidates = 30,
    } = {}
  ) {
    this.knowledgeBase = knowledgeBase;
    this.maxCandidates = Math.min(Math.max(Number(maxCandidates) || 200, 10), 1000);
    this.minCandidates = Math.min(Math.max(Number(minCandidates) || 30, 1), this.maxCandidates);
  }

  getIdsForAttribute(attribute, value) {
    return this.knowledgeBase.getIdsByAttribute(attribute, value, this.maxCandidates);
  }

  getInitialCandidates({ category = null, excludeIds = [] } = {}) {
    return this.knowledgeBase.queryCandidates({
      category,
      excludeIds,
      limit: this.maxCandidates,
    });
  }

  retrieve({
    category = null,
    knownAttributes = {},
    observed,
    excludeIds = [],
  } = {}) {
    const positiveAttrs = [];
    const negativeAttrs = [];

    for (const [attr, value] of Object.entries(knownAttributes || {})) {
      if (value === "YES" || value === "PROBABLY_YES" || value === true) {
        positiveAttrs.push(attr);
      } else if (value === "NO" || value === "PROBABLY_NO" || value === false) {
        negativeAttrs.push(attr);
      }
    }

    return this.knowledgeBase.queryCandidates({
      category,
      observed, expanded: knownAttributes,
      recoverOverlooked: true,
      positiveAttrs,
      negativeAttrs,
      excludeIds,
      limit: this.maxCandidates,
    });
  }

  stats() {
    return {
      maxCandidates: this.maxCandidates,
      minCandidates: this.minCandidates,
      totalEntities: this.knowledgeBase.getEntityCount(),
    };
  }
}
