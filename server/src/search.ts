/**
 * Live search for Zen: GNX Search 1.0 and free sources (DuckDuckGo html,
 * Wikipedia, Bing News, Google News), each page scored against the question,
 * the best pages read for real text, then the answer from that text.
 * The chat route calls answerWithSearch from here.
 */
import { streamGemini, systemPrompt, type ChatMessageInput, type ChatMode, type GeminiContent } from './chat.js';

// ---- Live search: GNX Search 1.0, with free fallbacks ----------------------

/** One page the search engine found, shaped the way the app shows it. */
export type SearchSource = { title: string; url: string; site: string; logo: string };

/** One piece of page text given to the model. */
export type SearchPart = { text: string; url: string; title?: string };

/** What a search returned: the pages plus the pieces of text they gave. */
export type SearchResult = {
  sources: SearchSource[];
  parts: SearchPart[];
};

/** A server-sent event the chat route can write. */
export type ChatEvent = Record<string, unknown>;

const siteOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** The favicon of the page's host; the app falls back to a grey letter. */
const logoOf = (url: string): string => {
  const host = siteOf(url);
  return host ? `https://${host}/favicon.ico` : '';
};

/** A page as the sources work with it. */
type FoundPage = {
  title: string;
  url: string;
  snippet: string;
  site?: string;
  /** Real text of the page, when a source already has it (Wikipedia). */
  text?: string;
  /** Which source found it; higher is more trusted. */
  priority?: number;
};

const toSource = (page: FoundPage): SearchSource => ({
  title: page.title,
  url: page.url,
  site: page.site || siteOf(page.url),
  logo: logoOf(`https://${page.site || siteOf(page.url)}`),
});

/** The last thing the user said, which is what we search for. */
export function lastUserQuestion(messages: ChatMessageInput[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (!message || message.role === 'assistant') continue;
    const text = (message.parts || [])
      .filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => (part.text as string).trim())
      .filter(Boolean)
      .join('\n\n');
    if (text) return text.slice(0, 400);
  }
  return '';
}

const SOCIAL = /^(hi|hey|hello|yo|sup|thanks|thank you|ok|okay|cool|nice|yes|no|good (morning|evening|afternoon|night)|how are you|what'?s up|who are you|what is your name|who made you|bye)\b/i;

/** Follow-ups act on the answer already on screen; they need no new search. */
const FOLLOW_UP = /^(say|repeat|continue|translate|write|make|draw|summari[sz]e|shorten|expand|go on|more|explain (that|this|it))\b/i;

/** True when live search is configured on this server. */
export const searchEnabled = () => Boolean((process.env.GNX_SEARCH_URL || '').trim());

/** True when the question is about the world, not a greeting or a fact we hold. */
export function needsSearch(question: string): boolean {
  const text = question.trim();
  if (!text) return false;
  if (text.split(/\s+/).length < 3) return false;
  if (SOCIAL.test(text)) return false;
  if (FOLLOW_UP.test(text)) return false;
  // Dasgar, Genex and Zen are known here; the open web knows nothing of them.
  if (/\b(dasgar|genex|gnx smith|zen app)\b/i.test(text)) return false;
  return true;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'what', 'when', 'where', 'which', 'who', 'why', 'how', 'last', 'this',
  'that', 'from', 'about', 'does', 'did', 'was', 'were', 'are', 'is', 'has', 'have', 'had', 'will',
  'can', 'could', 'should', 'would', 'you', 'your', 'his', 'her', 'its', 'their', 'they', 'them',
  'there', 'then', 'than', 'now', 'today', 'latest', 'tell', 'give', 'show', 'find', 'news', 'much',
  'many', 'more', 'most', 'some', 'any', 'into', 'out', 'over', 'under', 'after', 'before', 'still',
  'in', 'on', 'of', 'to', 'at', 'by', 'or', 'as', 'it', 'be', 'do', 'an', 'if', 'my', 'we', 'he', 'me',
]);

/** Words that do not name the thing asked about, so they are not key terms. */
const GENERIC_WORDS = new Set([
  'won', 'win', 'wins', 'winner', 'winners', 'winning', 'lose', 'lost', 'loses', 'beat', 'defeated',
  'name', 'named', 'called', 'say', 'said', 'current', 'currently', 'right', 'old', 'new', 'best',
  'top', 'big', 'small', 'long', 'tall', 'far', 'often', 'recent', 'recently', 'today', 'last',
  'latest', 'much', 'many', 'does', 'did', 'please', 'known', 'famous', 'people', 'country',
]);

/** The words of the question that carry meaning. */
export function questionWords(question: string): string[] {
  return (question.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).filter(word => !STOP_WORDS.has(word) && !/^\d+$/.test(word));
}

/**
 * The question without its question words: "Who is the president of France?"
 * becomes "president of France". Used as a second, cleaner search query.
 */
export function cleanQuery(question: string): string {
  let text = question.trim().replace(/[?!.]+$/g, '').trim();
  text = text.replace(/^(?:(?:hey|hi|hello|ok|okay|so|and|please)\s+)*/i, '');
  text = text.replace(
    /^(?:(?:who|what|when|where|why|which|how)(?:'s|\s+(?:is|was|are|were|do|does|did|has|have|had|can|could|will|would|should|won|wins|win))\b\s*|(?:tell|show|give|find)\s+me\s+(?:about\s+)?|(?:is|are|was|were|do|does|did|can|could|will|would)\s+)/i,
    '',
  );
  text = text.replace(/^(?:(?:the|a|an)\s+)?(?:(?:last|latest|current|most recent|recent|next)\s+)?/i, '');
  text = text.replace(/\b(?:right\s+now|at\s+the\s+moment|today|now|currently|please)\b/gi, ' ');
  text = text.replace(/\s+/g, ' ').replace(/^[\s,:-]+|[\s,:-]+$/g, '').trim();
  return text || question.trim();
}

/** Other words that name the same thing, so a page is not lost on a spelling. */
const VARIANTS: Record<string, string[]> = {
  france: ['france', 'french'],
  ceo: ['ceo', 'chief executive'],
  f1: ['f1', 'formula 1', 'formula one'],
  us: ['united states', 'u.s.', 'us'],
  usa: ['usa', 'united states', 'u.s.'],
  uk: ['uk', 'united kingdom', 'britain', 'british'],
  america: ['america', 'united states', 'u.s.'],
  russia: ['russia', 'russian'],
  china: ['china', 'chinese'],
  japan: ['japan', 'japanese'],
  germany: ['germany', 'german'],
  armenia: ['armenia', 'armenian'],
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const matchOne = (text: string, value: string): boolean => new RegExp(`(^|[^a-z0-9])${escapeRegExp(value)}`, 'i').test(text);

/** True when the page names the term, in any of its forms. */
const hasTerm = (text: string, term: string): boolean => {
  const list = VARIANTS[term] ?? [term];
  return list.some(v => matchOne(text, v));
};

/** True when the page names the exact word of the question. */
const hasExactTerm = (text: string, term: string): boolean => matchOne(text, term);

/** Pages about a different kind of thing (a game, a film) are not about the question. */
const OFF_TOPIC = /\b(video game|racing game|kart racing|film|movie|song|album|disambiguation|dictionary|definition|meaning|wiktionary|lyrics)\b/i;

/** The entities a page must contain to speak about the question. */
export function keyTerms(question: string): string[] {
  const terms = questionWords(cleanQuery(question)).filter(word => !GENERIC_WORDS.has(word));
  return [...new Set(terms)].slice(0, 4);
}

/**
 * How well a page matches the question. Zero means it is not about the
 * question: it misses a key entity, or only shares an unrelated word.
 */
export function scorePage(question: string, page: { title?: string; snippet?: string; text?: string }): number {
  const title = `${page.title || ''}`;
  const text = `${title} ${page.snippet || ''} ${page.text || ''}`.toLowerCase();
  const terms = keyTerms(question);
  if (!terms.length) return questionWords(question).some(word => text.includes(word)) ? 1 : 0;
  // A page about a game, film or dictionary word is not about the question.
  const offTopic = OFF_TOPIC.exec(`${title} ${page.snippet || ''}`)?.[0];
  if (offTopic && !new RegExp(`\\b${escapeRegExp(offTopic)}\\b`, 'i').test(question)) return 0;
  let matched = 0;
  let exact = 0;
  for (const term of terms) {
    if (hasTerm(text, term)) matched++;
    if (hasExactTerm(text, term)) exact++;
  }
  if (matched < terms.length) return 0;
  const lowerTitle = title.toLowerCase();
  const inTitle = terms.every(term => hasExactTerm(lowerTitle, term));
  const extra = questionWords(question).filter(word => !terms.includes(word));
  const bonus = extra.filter(word => hasTerm(text, word)).length;
  return matched + exact * 0.3 + bonus * 0.5 + (inTitle ? 0.5 : 0);
}

/** True when a page speaks about the question, not something else. */
export function relevantTo(question: string, page: { title?: string; snippet?: string; text?: string }): boolean {
  return scorePage(question, page) > 0;
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
// Wikimedia asks for a descriptive agent with a contact address.
const WIKI_UA = 'ZenSearch/1.0 (https://zen-auth-r6tc.onrender.com; https://genex.app)';

/** Short GET with a timeout; null on any failure. */
async function getText(url: string, doFetch: typeof fetch, accept = 'text/html,application/json', ms = 6000, userAgent = UA): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await doFetch(url, {
      headers: { 'User-Agent': userAgent, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const decodeHtml = (text: string) => text
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ')
  .trim();

/** DuckDuckGo wraps its links: //duckduckgo.com/l/?uddg=<the real url>. */
function decodeDuckLink(url: string): string {
  const fixed = url.startsWith('//') ? `https:${url}` : url;
  try {
    const parsed = new URL(fixed);
    const real = parsed.searchParams.get('uddg');
    if (real) return decodeURIComponent(real);
  } catch {
    /* not a URL */
  }
  return fixed;
}

/** The links and snippets out of DuckDuckGo's plain HTML page. */
function parseDuckHtml(html: string): FoundPage[] {
  const pages: FoundPage[] = [];
  const seen = new Set<string>();
  const push = (url: string, title: string, snippet: string) => {
    const cleanUrl = decodeDuckLink(decodeHtml(url));
    if (!/^https?:\/\//i.test(cleanUrl) || seen.has(cleanUrl)) return;
    const host = siteOf(cleanUrl);
    if (!host || /duckduckgo\.com$/i.test(host)) return;
    seen.add(cleanUrl);
    pages.push({ url: cleanUrl, title: decodeHtml(title) || host, snippet: decodeHtml(snippet).slice(0, 300), priority: 2 });
  };
  const link = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const links: Array<{ url: string; title: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = link.exec(html))) links.push({ url: match[1]!, title: match[2]! });
  const snippets = [...html.matchAll(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/g)].map(m => m[1]!);
  links.slice(0, 8).forEach((item, index) => push(item.url, item.title, snippets[index] || ''));
  return pages;
}

/** DuckDuckGo's plain HTML endpoint: GET first, then POST when it asks us to slow down. */
async function duckDuckGoPages(question: string, doFetch: typeof fetch): Promise<FoundPage[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(question)}&kl=us-en`;
  const direct = await getText(url, doFetch, 'text/html', 7000);
  if (direct) {
    const pages = parseDuckHtml(direct);
    if (pages.length) return pages;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await doFetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: { 'User-Agent': UA, Accept: 'text/html', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `q=${encodeURIComponent(question)}&kl=us-en`,
      signal: controller.signal,
    });
    if (!res.ok) return [];
    return parseDuckHtml(await res.text());
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Bing News RSS: recent articles with a real link and a short description. */
async function bingNewsPages(question: string, doFetch: typeof fetch): Promise<FoundPage[]> {
  const xml = await getText(
    `https://www.bing.com/news/search?q=${encodeURIComponent(question)}&format=RSS`,
    doFetch,
    'application/rss+xml,text/xml',
    7000,
  );
  if (!xml) return [];
  return parseRssItems(xml, 6, 1);
}

/** Google News RSS: recent articles; the source tag gives the publisher's site. */
async function googleNewsPages(question: string, doFetch: typeof fetch): Promise<FoundPage[]> {
  const xml = await getText(
    `https://news.google.com/rss/search?q=${encodeURIComponent(question)}&hl=en-US&gl=US&ceid=US:en`,
    doFetch,
    'application/rss+xml,text/xml',
    7000,
  );
  if (!xml) return [];
  return parseRssItems(xml, 6, 1);
}

/** Shared RSS reader for the two news feeds. */
function parseRssItems(xml: string, limit: number, priority: number): FoundPage[] {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(match => match[1]!);
  const pages: FoundPage[] = [];
  for (const item of items.slice(0, limit)) {
    const title = decodeHtml(/<title>([\s\S]*?)<\/title>/.exec(item)?.[1] || '');
    let link = decodeHtml(/<link>([\s\S]*?)<\/link>/.exec(item)?.[1] || '').replace(/&amp;/g, '&');
    // A Bing link is a redirect; keep the real address when it is easy to find.
    const wrapped = /[?&]url=([^&]+)/.exec(link);
    if (wrapped && /bing\.com$/i.test(siteOf(link))) {
      try { link = decodeURIComponent(wrapped[1]!); } catch { /* keep the link */ }
    }
    const rawSnippet = /<description>([\s\S]*?)<\/description>/.exec(item)?.[1] || '';
    const snippet = decodeHtml(decodeHtml(rawSnippet)).slice(0, 300);
    if (!title || !/^https?:\/\//i.test(link)) continue;
    // Google News items name the publisher in a <source url="..."> tag.
    let site: string | undefined;
    const sourceTag = /<source[^>]*url="([^"]+)"/.exec(item)?.[1];
    if (sourceTag) {
      const host = siteOf(decodeHtml(sourceTag));
      if (host && !/google\.com$/i.test(host)) site = host;
    }
    pages.push({ title, url: link, snippet, priority, ...(site ? { site } : {}) });
  }
  return pages;
}

/**
 * Wikipedia: search pages for the question, then the summary API for each
 * page, which gives real text without reading the whole article.
 */
async function wikipediaPages(question: string, doFetch: typeof fetch): Promise<FoundPage[]> {
  let found: Array<{ key: string; title: string; description?: string; excerpt?: string }> = [];
  const rest = await getText(
    `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(question)}&limit=4`,
    doFetch,
    'application/json',
    6000,
    WIKI_UA,
  );
  if (rest) {
    try {
      const parsed = JSON.parse(rest) as { pages?: Array<{ key: string; title: string; description?: string; excerpt?: string }> };
      found = Array.isArray(parsed.pages) ? parsed.pages : [];
    } catch {
      found = [];
    }
  }
  if (!found.length) {
    const json = await getText(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(question)}&format=json&srlimit=4`,
      doFetch,
      'application/json',
      6000,
      WIKI_UA,
    );
    if (json) {
      try {
        const parsed = JSON.parse(json) as { query?: { search?: Array<{ title: string; snippet?: string }> } };
        found = (parsed.query?.search || []).map(item => ({
          key: item.title.replace(/ /g, '_'),
          title: item.title,
          excerpt: item.snippet,
        }));
      } catch {
        found = [];
      }
    }
  }
  const pages = await Promise.all(found.slice(0, 4).map(async item => {
    const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.key)}`;
    const snippet = decodeHtml(`${item.description || ''} ${item.excerpt || ''}`).slice(0, 400);
    const summary = await getText(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(item.key)}`,
      doFetch,
      'application/json',
      6000,
      WIKI_UA,
    );
    let text = '';
    if (summary) {
      try {
        const parsed = JSON.parse(summary) as { extract?: string; description?: string };
        text = `${parsed.description || ''}. ${parsed.extract || ''}`.replace(/^\.\s*/, '').trim();
      } catch {
        text = '';
      }
    }
    return {
      title: item.title,
      url,
      snippet,
      text: text.slice(0, 1600),
      priority: 3,
    } as FoundPage;
  }));
  return pages;
}

/** Keeps the part of the page text around the words that matter. */
function textAround(html: string, terms: string[], max = 2200): string {
  const clean = decodeHtml(
    html
      .replace(/<(script|style|noscript|svg|header|footer|nav|aside|form)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
  if (!clean) return '';
  const lower = clean.toLowerCase();
  let at = -1;
  for (const term of terms) {
    for (const variant of VARIANTS[term] ?? [term]) {
      const index = lower.indexOf(variant.toLowerCase());
      if (index >= 0 && (at < 0 || index < at)) at = index;
    }
  }
  if (at < 0) return clean.slice(0, max).trim();
  const start = Math.max(0, at - 350);
  const window = clean.slice(start, start + max).trim();
  // Long articles often end with the latest news; keep the tail too.
  if (clean.length > start + max + 200) return `${window} … ${clean.slice(-450).trim()}`;
  return window;
}

/** The readable text of one page, cut short for the answer prompt. */
async function readPage(url: string, terms: string[], doFetch: typeof fetch, ms = 6000): Promise<string> {
  if (!/^https?:\/\//i.test(url) || /\.(pdf|jpg|jpeg|png|gif|webp|zip|mp4|mp3)(\?|$)/i.test(url)) return '';
  const html = await getText(url, doFetch, 'text/html', ms);
  if (!html) return '';
  return textAround(html, terms);
}

/** Ask GNX Search 1.0 and keep only the pages that speak about the question. */
export async function gnxSearch(
  question: string,
  doFetch: typeof fetch = fetch,
): Promise<{ pages: FoundPage[]; parts: SearchPart[]; sources: SearchSource[] } | null> {
  const base = (process.env.GNX_SEARCH_URL || '').trim().replace(/\/+$/, '');
  if (!base || !question.trim()) return null;
  const key = (process.env.GNX_SEARCH_KEY || '').trim();
  const controller = new AbortController();
  // The free search server sleeps when it is idle; give it time to wake up.
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await doFetch(`${base}/v1/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { 'x-api-key': key } : {}),
      },
      body: JSON.stringify({ query: question.trim(), limit: 6 }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json() as any;
    const pages: FoundPage[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(data?.sources) ? data.sources : []) {
      const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
      const title = typeof raw?.title === 'string' ? raw.title.trim() : '';
      const snippet = typeof raw?.snippet === 'string' ? raw.snippet.trim().slice(0, 300) : '';
      // A Google News link opens the publisher's page in a browser; show the
      // publisher, not news.google.com, on the bubble.
      const rawSite = typeof raw?.site === 'string' ? raw.site.trim().toLowerCase().replace(/^www\./, '') : '';
      const site = rawSite || (/^news\.google\.com$/i.test(siteOf(url)) ? '' : undefined);
      if (!url || !title || seen.has(url)) continue;
      if (!/^https?:\/\//i.test(url)) continue;
      seen.add(url);
      // Keep only the pages that speak about the question, not the junk the
      // cloud address of the search server sometimes gets.
      if (!relevantTo(question, { title, snippet })) continue;
      pages.push({ ...(site ? { title, url, snippet, site } : { title, url, snippet }), priority: 2 });
    }
    const parts = (Array.isArray(data?.parts) ? data.parts : [])
      .filter((part: any) => part && typeof part.text === 'string' && relevantTo(question, { snippet: String(part.text) }))
      .slice(0, 8)
      .map((part: any) => ({ text: String(part.text).trim(), url: typeof part.url === 'string' ? part.url : '' }));
    if (!pages.length && !parts.length) return null;
    return { pages, parts, sources: pages.slice(0, 6).map(toSource) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Free pages for a question when GNX Search is down or gives junk. */
export async function freeSearch(question: string, doFetch: typeof fetch = fetch): Promise<FoundPage[]> {
  const cleaned = cleanQuery(question);
  const queries = cleaned.toLowerCase() !== question.trim().replace(/[?!.]+$/g, '').toLowerCase() ? [cleaned, question.trim()] : [cleaned];
  // For results, races and elections, also ask the news for the results page.
  const newsQueries = [...queries, ...(/\b(won|win|wins|winner|last|latest|score|results|election|race|champion)\b/i.test(question) ? [`${cleaned} results`] : [])];
  const [wiki, ...rest] = await Promise.all([
    wikipediaPages(cleaned, doFetch).catch(() => [] as FoundPage[]),
    ...queries.flatMap(q => [duckDuckGoPages(q, doFetch).catch(() => [] as FoundPage[])]),
    ...newsQueries.flatMap(q => [
      bingNewsPages(q, doFetch).catch(() => [] as FoundPage[]),
      googleNewsPages(q, doFetch).catch(() => [] as FoundPage[]),
    ]),
  ]);
  const all = [...wiki, ...rest.flat()];
  const seen = new Set<string>();
  const out: FoundPage[] = [];
  for (const page of all) {
    if (seen.has(page.url)) continue;
    if (!relevantTo(question, page)) continue;
    seen.add(page.url);
    out.push(page);
  }
  return out;
}

/**
 * The whole search: GNX Search and the free sources for the question and for
 * its clean form, every page scored against the question, the best ones read
 * for real text. Null when nothing matches.
 */
export async function liveSearch(question: string, doFetch: typeof fetch = fetch): Promise<SearchResult | null> {
  const cleaned = cleanQuery(question);
  const gnxPromise = gnxSearch(cleaned, doFetch).catch(() => null);
  const [free, gnx] = await Promise.all([
    freeSearch(question, doFetch).catch(() => [] as FoundPage[]),
    gnxPromise,
  ]);

  const terms = keyTerms(question);
  const scored: Array<{ page: FoundPage; score: number }> = [];
  const seen = new Set<string>();
  const add = (page: FoundPage) => {
    if (!page.url || !page.title || seen.has(page.url)) return;
    const score = scorePage(question, { title: page.title, snippet: page.snippet, ...(page.text ? { text: page.text } : {}) });
    if (score <= 0) return;
    seen.add(page.url);
    scored.push({ page, score });
  };
  for (const page of gnx ? gnx.pages : []) add(page);
  for (const page of free) add(page);

  scored.sort((a, b) => b.score - a.score || (b.page.priority ?? 0) - (a.page.priority ?? 0));
  // When enough pages name every key term exactly, leave out pages that only
  // match a related form (for example "French Polynesia" for "France").
  const whole = (page: FoundPage) => {
    const text = `${page.title} ${page.snippet} ${page.text || ''}`.toLowerCase();
    return terms.every(term => hasExactTerm(text, term));
  };
  const exactPages = scored.filter(item => whole(item.page));
  const chosen = exactPages.length >= 3 ? exactPages : scored;
  const ranked = chosen.slice(0, 6).map(item => item.page);
  if (!ranked.length) return null;

  // Read the best pages for real text: the model gets text, not just links.
  const parts: SearchPart[] = [];
  const toRead = ranked.slice(0, 4);
  const texts = await Promise.all(toRead.map(async page => {
    if (page.text && page.text.length >= 160) return page.text;
    if (/^news\.google\.com$/i.test(siteOf(page.url))) return '';
    const read = await readPage(page.url, terms, doFetch, 6500).catch(() => '');
    return read;
  }));
  const byUrl = new Map<string, string>();
  texts.forEach((text, index) => {
    if (text) byUrl.set(toRead[index]!.url, text);
  });
  // Keep any text GNX Search itself gave for these pages.
  for (const part of gnx ? gnx.parts : []) {
    if (part.url && part.text && !byUrl.has(part.url) && ranked.some(page => page.url === part.url)) {
      byUrl.set(part.url, part.text);
    }
  }
  const filled: FoundPage[] = ranked.map((page, index) => {
    const text = byUrl.get(page.url);
    const limit = index < 2 ? 2800 : 1500;
    const body = text ? text.slice(0, limit) : (page.snippet || page.text || page.title);
    return { ...page, text: body };
  });
  for (const page of filled) {
    parts.push({ text: page.text || page.title, url: page.url, title: page.title });
  }
  if (!parts.length) return null;
  return { sources: filled.map(toSource), parts };
}

/** The instruction that puts the page texts in front of the model. */
export function searchInstruction(question: string, result: SearchResult): string {
  const lines = result.parts.map((part, index) =>
    `[${index + 1}] ${part.title ? `${part.title}: ` : ''}${part.text} (${part.url || 'no link'})`);
  return [
    `Live web pages for the question "${question}" are below.`,
    'Answer from these pages. Give the answer directly in the first sentence.',
    'When the question asks about the last, latest or today, answer about the most recent event or date the pages name, not an older one.',
    'A season review or results page lists events in order: read to its end, or use the page title, before you give the latest winner.',
    'If the pages do not contain the answer, use your own knowledge and say plainly that the answer comes from your own knowledge, not from the pages.',
    'Never reply that you could not find the answer. Never leave the answer empty.',
    'Live search has already run for this question. Never say that live search is coming, and never say that you cannot search.',
    'Name the source you used in a short phrase in brackets, like (formula1.com). Do not list links; the app shows them.',
    'Do not invent facts, dates, names or numbers. Use facts from the pages first, then your own knowledge.',
    ...lines,
  ].join('\n');
}

/** A full HTML page inside the answer, as the app preview card needs it. */
export function htmlFromAnswer(answer: string): { name: string; title: string; content: string } | null {
  const fenced = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(answer);
  const raw = fenced ? fenced[1]! : (/<!DOCTYPE html[\s\S]*<\/html>/i.exec(answer)?.[0] ?? '');
  const content = raw.trim();
  if (!content || content.length < 120) return null;
  if (!/<html[\s>]/i.test(content) || !/<\/html>/i.test(content)) return null;
  const title = (/<title>([^<]{1,80})<\/title>/i.exec(content)?.[1] || 'index.html').trim();
  return { name: 'index.html', title, content };
}

/** The last resort model: GNX Smith, our own small Qwen server. */
const SMITH_FALLBACK_URL = 'https://smith-63p0.onrender.com';

type ModelStep = { label: string; mode: ChatMode; smithUrl?: string };

/** Models to try, in order, until one sends text. Think mode never dies on a 429. */
export function modelChain(mode: ChatMode, smithUrl = (process.env.SMITH_URL || '').trim() || SMITH_FALLBACK_URL): ModelStep[] {
  const smith: ModelStep = { label: 'gnx-smith', mode: 'instant', smithUrl };
  if (mode === 'think') {
    return [
      { label: 'gemini-3.5-flash', mode: 'think' },
      { label: 'gemini-3.5-flash-lite', mode: 'instant' },
      smith,
    ];
  }
  return [{ label: 'gemini-3.5-flash-lite', mode: 'instant' }, smith];
}

/** One streamed answer from GNX Smith (OpenAI-compatible API). Returns the text. */
async function streamSmithAnswer(
  base: string,
  systemInstruction: string,
  contents: GeminiContent[],
  onDelta: (text: string) => void,
  signal: AbortSignal | undefined,
  doFetch: typeof fetch,
): Promise<string> {
  const messages = [
    { role: 'system', content: systemInstruction },
    ...contents.map(turn => ({ role: turn.role === 'model' ? 'assistant' : 'user', content: turn.parts.map(part => part.text).join('\n\n') })),
  ];
  const body = JSON.stringify({ messages, stream: true, temperature: 0.7, max_tokens: 1600 });
  let lastError: unknown;
  // The free Smith server sleeps when idle: a 502 or 503 is it waking up.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) break;
    try {
      const res = await doFetch(`${base.replace(/\/+$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body,
        signal,
      });
      if (!res.ok || !res.body) {
        const detail = await res.text().catch(() => '');
        lastError = new Error(`Smith answered HTTP ${res.status}${detail ? `: ${detail.slice(0, 120)}` : ''}`);
        if ((res.status === 502 || res.status === 503) && attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 5000));
          continue;
        }
        throw lastError;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';
      const handle = (line: string) => {
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        let event: any;
        try { event = JSON.parse(payload); } catch { return; }
        if (event?.error) throw new Error(`Smith error: ${event.error.message || 'unknown'}`);
        const delta = event?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
          text += delta;
          onDelta(delta);
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index: number;
        while ((index = buffer.indexOf('\n')) >= 0) {
          handle(buffer.slice(0, index).replace(/\r$/, ''));
          buffer = buffer.slice(index + 1);
        }
      }
      if (buffer.trim()) handle(buffer.trim());
      return text;
    } catch (err) {
      lastError = err;
      if (signal?.aborted) throw err;
      if (attempt < 2 && /fetch failed|network|ECONN|ETIMEDOUT/i.test(String(err))) {
        await new Promise(resolve => setTimeout(resolve, 5000));
        continue;
      }
      throw err;
    }
  }
  throw lastError ?? new Error('Smith did not answer');
}

export type AnswerOptions = {
  apiKey: string;
  mode: ChatMode;
  name?: string;
  contents: GeminiContent[];
  /** The user's question, used for the search. */
  question: string;
  /** Writes one server-sent event to the app. */
  send: (event: ChatEvent) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
};

/**
 * Search first when the question needs facts, show the search to the app, then
 * answer from what the search found. When the search finds nothing, the answer
 * comes from the model alone and no search is shown or claimed.
 *
 * The app gets, in order: one status line, one source per page, the answer as
 * text deltas, then the list of the sources. When the answer holds a full HTML
 * page, the app also gets it as a file to preview and edit.
 */
export async function answerWithSearch(options: AnswerOptions): Promise<void> {
  const question = options.question.trim();
  let found: SearchResult | null = null;

  if (needsSearch(question) && searchEnabled()) {
    found = await liveSearch(question, options.fetchImpl ?? fetch).catch(() => null);
    if (found && !found.sources.length) found = null;
  }

  if (found) {
    options.send({ type: 'status', text: `Hm, let me search about ${question}` });
    for (const source of found.sources) {
      options.send({ type: 'source', title: source.title, url: source.url, site: source.site, logo: source.logo });
    }
  }

  const instruction = found
    ? `${systemPrompt(options.name)} ${searchInstruction(question, found)}`
    : systemPrompt(options.name);

  let sent = 0;
  let answer = '';
  let lastError: unknown;
  for (const step of modelChain(options.mode)) {
    if (options.signal?.aborted) break;
    const before = sent;
    const onDelta = (delta: string) => {
      if (!delta) return;
      sent += delta.trim().length;
      answer += delta;
      options.send({ type: 'text-delta', delta });
    };
    try {
      if (step.smithUrl) {
        await streamSmithAnswer(step.smithUrl, instruction, options.contents, onDelta, options.signal, options.fetchImpl ?? fetch);
      } else {
        await streamGemini({
          apiKey: options.apiKey,
          mode: step.mode,
          systemInstruction: instruction,
          contents: options.contents,
          signal: options.signal,
          fetchImpl: options.fetchImpl,
          onDelta,
        });
      }
      // The model answered with text: done.
      if (sent > before) break;
      lastError = new Error(`${step.label} sent no text`);
    } catch (err) {
      // Once text is on the screen the partial answer stays; no error replaces it.
      if (sent > before) break;
      lastError = err;
    }
  }
  if (!sent && lastError) throw lastError;

  if (!sent) {
    options.send({ type: 'error', errorText: 'Zen could not answer. Please try again.' });
    return;
  }
  const file = htmlFromAnswer(answer);
  if (file) options.send({ type: 'file', name: file.name, title: file.title, content: file.content });
  if (found && found.sources.length) {
    options.send({ type: 'sources', items: found.sources });
  }
}
