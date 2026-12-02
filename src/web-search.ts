export type WebSource = { title: string; url: string; snippet?: string; provider?: 'mwmbl' };

export const searchEndpoint = 'https://api.mwmbl.org/api/v2/search/';
const searchInterval = 1_100;
const lastSearchKey = 'browza-last-web-search';
let lastSearchAt = 0;

const explicitSearch = /^(?:(?:please|can you|could you)\s+)?(search(?: the web| online| on the internet)? for|look up|find online|check online|browse for)\s+/i;
const freshness = /\b(?:latest|newest|current|up.to.date|recent|today(?:'s|’s)?|this (?:week|month|year)|right now)\b/i;
const publicFacts = /\b(?:weather|forecast|news|price|exchange rate|release|version|schedule|standings|score|official|population|stock|election|results|regulations?|visa|hours|reviews?|tickets?|restaurants?|nearby|availability|citations?|sources?|documentation|won)\b/i;

// A request to search placed after the question, as in "What is WebGPU? Search the web."
const trailingSearch = /(^|[.?!,;])?\s*\b(?:please\s+)?(?:search (?:the web|online|the internet)(?: for (?:it|this|that))?|look (?:it|this|that) up(?: online)?|check online|use (?:the )?web(?: search)?)[.!]?\s*$/i;

// Mwmbl matches keywords literally, so filler words and typos pull in pages that merely contain them.
const fillerWords = new Set('a about an and are as at be by can could do does for from give how i in is it its me my of on or please should show tell that the this to was what whats when where which who why will with would you your'.split(' '));
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const keywords = (text: string) => [...new Set(words(text).filter((word) => word.length > 1 && !fillerWords.has(word)))];

/** The search engine query: the question's keywords without filler words. */
export function searchQuery(text: string) {
  const terms = keywords(text);
  return terms.length ? terms.join(' ') : text.trim();
}

/**
 * Keeps results that cover most of the query, so unrelated pages never reach the model. Terms are
 * weighted by how few of the results contain them: in "latest version node js", pages that only say
 * "latest version" miss the distinctive word and are dropped.
 */
export function relevantResults(results: WebSource[], query: string) {
  const terms = keywords(query);
  if (!terms.length) return results;
  const has = (words: Set<string>, term: string) => words.has(term) || words.has(`${term}s`) || words.has(`${term}es`) || (term.endsWith('s') && words.has(term.slice(0, -1)));
  const pages = results.map(({ title, snippet }) => new Set(words(`${title} ${snippet ?? ''}`)));
  const weight = terms.map((term) => Math.log(1 + results.length / Math.max(1, pages.filter((page) => has(page, term)).length)));
  const total = weight.reduce((sum, value) => sum + value, 0);
  return results.filter((_, index) => terms.reduce((sum, term, at) => sum + (has(pages[index], term) ? weight[at] : 0), 0) >= total * 0.6);
}

/** Keeps only the sources an answer cites, renumbering its citations to match the shorter list. */
export function citedSources(answer: string, sources: WebSource[]) {
  const cited: number[] = [];
  for (const [, number] of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const index = Number(number) - 1;
    if (sources[index] && !cited.includes(index)) cited.push(index);
  }
  const text = answer.replace(/\[(\d{1,2})\]/g, (mark, number) => {
    const position = cited.indexOf(Number(number) - 1);
    return position < 0 ? mark : `[${position + 1}]`;
  });
  return { text, sources: cited.map((index) => sources[index]) };
}

export function searchIntent(prompt: string) {
  let topic = prompt.split(/\n|```/)[0].trim().replace(/\btodya\b/gi, 'today');
  // Start at the first question, so a lead-in such as "Hello!" doesn't hide it.
  const sentences = topic.split(/(?<=[.!?])\s+/);
  const question = sentences.findIndex((sentence) => sentence.endsWith('?'));
  if (question > 0) topic = sentences.slice(question).join(' ');
  if (/\b(?:don['’]t|do not|never|without)\b.{0,25}\b(?:search|browse|web|online)\b/i.test(topic)) return;
  const trailing = trailingSearch.test(topic);
  if (trailing) topic = topic.replace(trailingSearch, '$1').trim();
  const searchCommand = topic.match(explicitSearch)?.[1];
  const explicit = Boolean(searchCommand) || trailing;
  const asksForFact = /^(?:what|who|where|when|which|how (?:much|many)|can you (?:check|tell me)|give me|show me|find|recommend|compare)\b/i.test(topic);
  // "What is" questions about a named thing are facts a small model often lacks.
  const lookup = /^(?:who|where|when|which|what (?:year|country|city|date))\b/i.test(topic) ||
    /^[Ww]hat(?:['’]s| (?:is|are|was|were)) (?:(?:the|a|an) )?(?:[A-Z]|\d+[A-Za-z])/.test(topic);
  // Questions about Browza or the user themselves are not web lookups.
  const personal = /\b(?:you|your|yourself|I|me|my|mine)\b/i.test(topic);
  const headline = /^(?:latest|weather (?:for|in)|current (?:price|time|weather)|today['’]s weather|best (?:restaurants|hotels|flights))\b/i.test(topic);
  if (!explicit && !(lookup && !personal) && !headline && !(asksForFact && (freshness.test(topic) || publicFacts.test(topic)))) return;
  const subject = topic.replace(explicitSearch, '')
    .replace(/https?:\/\/\S+|\b[^\s@]+@[^\s@]+\.[^\s@]+|\b(?:\d[ .()-]?){7,}\b/gi, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 240);
  if (subject.length >= 4) return {
    subject,
    explicit,
    resultsOnly: /^search\b/i.test(searchCommand ?? ''),
    // A small model's own knowledge of public facts is unreliable, so lookups always search.
    lookup: lookup && !personal,
    requiresFreshness: freshness.test(topic) || /\b(?:weather|forecast|news|exchange rate|standings|stock price)\b/i.test(topic),
  };
}

export function plannedQuery(plan: string, intent: NonNullable<ReturnType<typeof searchIntent>>) {
  if (!intent.explicit && !intent.requiresFreshness && !intent.lookup && /^\s*NO_SEARCH\b/i.test(plan)) return;
  const query = plan.match(/^\s*SEARCH:\s*([^\r\n]+)\s*$/i)?.[1].trim();
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const allowed = new Set(words(intent.subject));
  if (query && query.length <= 240 && !/https?:|@/.test(query) && words(query).length >= 2 && words(query).every((word) => allowed.has(word))) return query;
  return intent.explicit || intent.requiresFreshness || intent.lookup ? intent.subject : undefined;
}

export function comparisonQueries(subject: string) {
  const match = subject.match(/^compare\s+(.+?)\s+(?:with|versus|vs\.?)\s+(.+?)(?:[.!?](?=\s|$)|$)/i);
  if (!match) return [];
  const topics = match.slice(1).map((topic) => topic.trim());
  return topics.every((topic) => topic.length >= 4) ? topics : [];
}

export function mergeSearchResults(batches: WebSource[][]) {
  const results: WebSource[] = [];
  const urls = new Set<string>();
  const ranks = Math.max(0, ...batches.map((batch) => batch.length));
  for (let rank = 0; rank < ranks; rank++) {
    for (const batch of batches) {
      const result = batch[rank];
      if (!result || urls.has(result.url)) continue;
      urls.add(result.url);
      results.push(result);
      if (results.length === 5) return results;
    }
  }
  return results;
}

export function readWebSource(value: unknown): WebSource[] {
  if (!value || typeof value !== 'object') return [];
  const { title, url, snippet, provider } = value as Record<string, unknown>;
  if (typeof title !== 'string' || typeof url !== 'string' || url.length > 2048) return [];
  try {
    const link = new URL(url);
    if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) return [];
    const excerpt = typeof snippet === 'string' ? snippet.replace(/\s+/g, ' ').trim().slice(0, 350) : '';
    return [{
      title: title.slice(0, 180), url: link.href,
      ...(excerpt ? { snippet: excerpt } : {}),
      ...(provider === 'mwmbl' ? { provider } : {}),
    }];
  } catch {
    return [];
  }
}

export function webSourceFollowUp(prompt: string) {
  const references = /\b(?:these|those|the|your|earlier|previous|above|first|second|third|fourth|fifth|last)\b.{0,30}\b(?:links?|sources?|pages?|articles?|search results?)\b|\b(?:links?|sources?|pages?|articles?)\s+(?:you (?:shared|found|linked|gave|provided|listed|cited)|from (?:your|the) (?:earlier|previous|last) (?:answer|reply|response))\b/i;
  const request = prompt.replace(/\s+/g, ' ').trim();
  if (explicitSearch.test(request) || /https?:\/\//i.test(request) || !references.test(request)) return;
  if (/\b(?:summari[sz][a-z]*|summary|recap|key takeaways)\b/i.test(request)) return 'summary';
  if (/\b(?:what|which|why|how|explain|compare|tell me)\b/i.test(request)) return 'question';
}

export function webSourceDigest(sources: WebSource[], heading = 'Here’s what the saved search excerpts say.') {
  if (!sources.some(({ snippet }) => snippet)) return 'I have the saved links for that reply. A fresh search or the article text will give me something to summarize.';
  const plain = (text: string) => text.replace(/[\\`*_{}\[\]<>~]/g, '\\$&');
  return [heading, ...sources.map(({ title, snippet }) =>
    `- **${plain(title)}** — ${snippet ? plain(snippet) : 'The search result had no excerpt.'}`)].join('\n\n');
}

async function waitForSearch(signal: AbortSignal) {
  signal.throwIfAborted();
  let previous = lastSearchAt;
  try {
    previous = Math.max(previous, Number(localStorage.getItem(lastSearchKey)) || 0);
  } catch { /* The in-memory interval still applies when browser storage is unavailable. */ }
  const wait = Math.min(searchInterval, previous + searchInterval - Date.now());
  if (wait > 0) await new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, wait);
    signal.addEventListener('abort', abort, { once: true });
  });
  signal.throwIfAborted();
  lastSearchAt = Date.now();
  try { localStorage.setItem(lastSearchKey, String(lastSearchAt)); } catch { /* Browser storage is optional here. */ }
}

export async function searchWeb(queries: string[], signal: AbortSignal) {
  const batches: WebSource[][] = [];
  let limited = false;
  for (const query of queries) {
    await waitForSearch(signal);
    if (!navigator.onLine) break;
    const url = new URL(searchEndpoint);
    url.searchParams.set('q', searchQuery(query));
    try {
      const response = await fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (response.status === 429) { limited = true; break; }
      if (!response.ok) continue;
      const data = await response.json();
      if (!Array.isArray(data?.results)) continue;
      batches.push(relevantResults(data.results.slice(0, 12).flatMap((row: unknown) => {
        if (!row || typeof row !== 'object') return [];
        const { title, url, content } = row as Record<string, unknown>;
        return readWebSource({ title, url, snippet: content, provider: 'mwmbl' });
      }), query).slice(0, 5));
    } catch {
      signal.throwIfAborted();
    }
  }
  return { results: mergeSearchResults(batches), limited };
}
