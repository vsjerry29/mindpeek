const WIKI_HEADERS = {
  "User-Agent": "MindPeek/1.0 (https://localhost; educational guessing game)",
  Accept: "application/json",
};

async function fetchJsonWithTimeout(url, timeoutMs = 2400) {
  const response = await fetch(url, {
    headers: WIKI_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    return null;
  }
  return response.json();
}

function isSafeHttpsImage(url) {
  return typeof url === "string" && url.startsWith("https://");
}

async function fetchSummaryByTitle(title) {
  if (!title) return null;
  const slug = encodeURIComponent(title.trim().replace(/\s+/g, "_"));
  const data = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`
  );
  if (!data || data.type === "disambiguation") {
    return null;
  }

  const imageUrl = data.thumbnail?.source || data.originalimage?.source || null;
  return {
    imageUrl: isSafeHttpsImage(imageUrl) ? imageUrl : null,
    summary: typeof data.extract === "string" ? data.extract.split(". ")[0] : null,
    wikiUrl: isSafeHttpsImage(data.content_urls?.desktop?.page)
      ? data.content_urls.desktop.page
      : null,
  };
}

export async function lookupEntityImage(queryTitle, fallbackName) {
  const candidates = [
    queryTitle,
    fallbackName && fallbackName !== queryTitle ? fallbackName : null,
  ].filter(Boolean);

  try {
    for (const title of candidates) {
      const direct = await fetchSummaryByTitle(title);
      if (direct?.imageUrl) {
        return direct;
      }
    }

    const searchQuery = encodeURIComponent(candidates[0] || "");
    if (!searchQuery) {
      return { imageUrl: null, summary: null, wikiUrl: null };
    }

    const searchRes = await fetchJsonWithTimeout(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${searchQuery}&format=json&srlimit=1`
    );
    const bestTitle = searchRes?.query?.search?.[0]?.title;
    if (!bestTitle) {
      return { imageUrl: null, summary: null, wikiUrl: null };
    }

    const searched = await fetchSummaryByTitle(bestTitle);
    return searched || { imageUrl: null, summary: null, wikiUrl: null };
  } catch {
    return { imageUrl: null, summary: null, wikiUrl: null };
  }
}
