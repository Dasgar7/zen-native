/**
 * Live search for Zen: GNX Search 1.0 and free sources (DuckDuckGo html,
 * Wikipedia, Bing News, Google News), each page scored against the question,
 * the best pages read for real text, then the answer from that text.
 * The chat route calls answerWithSearch from here.
 */
import { CONTINUE_INSTRUCTION, PHOTO_UNREADABLE_REPLY, UNREADABLE_PHOTO_MARKER, buildSmithMessages, streamGemini, systemPrompt, type ChatMessageInput, type ChatMode, type GeminiContent } from './chat.js';
import { buildArtifacts } from './artifacts.js';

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

/** True when the user asks for a written prompt, not for the thing itself. */
export function isPromptRequest(question: string): boolean {
  const q = question.trim().toLowerCase();
  if (!q) return false;
  return /\b(write|give|make|create|send|generate|show|need|want)\b[^.?!]{0,30}\bprompt\b/.test(q)
    || /\bprompt\b\s+(to|for|that|which)\b/.test(q)
    || /^\s*(a |the )?prompt\b/.test(q);
}

/** True when the user wants a Tampermonkey / Greasemonkey userscript or a mod for a real site. */
export function isUserscriptRequest(question: string): boolean {
  const q = question.trim().toLowerCase();
  if (!q) return false;
  const names = /\b(tampermonkey|greasemonkey|violentmonkey|userscript|user script|userscripts|mod script)\b/.test(q);
  const modFor = /\b(mod|addon|add-on|extension script|script)\b[^.?!]{0,40}\b(for|on|to)\b[^.?!]{0,30}\b(instagram|youtube|tiktok|twitter|x\.com|facebook|reddit|discord|whatsapp|telegram|spotify|twitch|google|chrome|website|site|web)\b/.test(q);
  const modWord = /\b(mod|script)\b[^.?!]{0,25}\b(for|to)\b[^.?!]{0,25}\b(instagram|youtube|tiktok|twitter|facebook|reddit|whatsapp|spotify|twitch)\b/.test(q);
  return names || modFor || modWord;
}

/** True when the user asks Zen to build something: code, a game, a page, an app. */
export function isBuildRequest(question: string): boolean {
  const q = question.trim();
  if (!q || q.length > 600) return false;
  if (isPromptRequest(q) || isUserscriptRequest(q)) return false;
  const verb = /\b(build|make|create|code|program|write|develop|implement|design|generate)\b/i.test(q);
  const thing = /\b(app|game|site|website|web ?page|html|clone|script|program|tool|calculator|clock|timer|todo|dashboard|landing|page|form|editor|player|quiz|snake|tetris|pong|chess|minecraft|flappy|bot|component|function|interface|shooter|platformer|runner|puzzle|car|tank|plane|3d)\b/i.test(q);
  return verb && thing;
}

/** True when the question is about the world, not a greeting or a fact we hold. */
export function needsSearch(question: string): boolean {
  const text = question.trim();
  if (!text) return false;
  if (text.split(/\s+/).length < 3) return false;
  if (SOCIAL.test(text)) return false;
  if (FOLLOW_UP.test(text)) return false;
  // Build, prompt and userscript requests are written, not searched.
  if (isBuildRequest(text) || isPromptRequest(text) || isUserscriptRequest(text)) return false;
  // Dasgar, Genex and Zen are known here; the open web knows nothing of them.
  if (/\b(dasgar|genex|gnx smith|zen app)\b/i.test(text)) return false;
  // Plain arithmetic and sums are done by the model, not the web.
  if (/^[\d\s+\-*/x×÷().^%?=]+$/i.test(text)) return false;
  if (/^(what is|what's|how much is|calculate|solve)\s+[\d\s+\-*/x×÷().^%]+\??$/i.test(text.replace(/\b(times|plus|minus|divided by|multiplied by|over)\b/gi, (w) => ({ times: '*', plus: '+', minus: '-', 'divided by': '/', 'multiplied by': '*', over: '/' }[w.toLowerCase()] || w)))) return false;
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
  const timer = setTimeout(() => controller.abort(), 7000);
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
      // Keep every page the engine ranked. Pages that only loosely match the
      // words are scored low and used when tighter matches are missing.
      pages.push({ ...(site ? { title, url, snippet, site } : { title, url, snippet }), priority: 2 });
    }
    const parts = (Array.isArray(data?.parts) ? data.parts : [])
      .filter((part: any) => part && typeof part.text === 'string' && part.text.trim().length > 0)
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
  const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> => Promise.race([
    p,
    new Promise<T>(resolve => setTimeout(() => resolve(fallback), ms)),
  ]);
  // Speed: never wait long for the search. What is ready in time is used.
  const gnxPromise = within(gnxSearch(cleaned, doFetch).catch(() => null), 7000, null);
  const [free, gnx] = await Promise.all([
    within(freeSearch(question, doFetch).catch(() => [] as FoundPage[]), 5000, [] as FoundPage[]),
    gnxPromise,
  ]);

  const terms = keyTerms(question);
  const scored: Array<{ page: FoundPage; score: number }> = [];
  const loose: Array<{ page: FoundPage; score: number }> = [];
  const seen = new Set<string>();
  const add = (page: FoundPage) => {
    if (!page.url || !page.title || seen.has(page.url)) return;
    const score = scorePage(question, { title: page.title, snippet: page.snippet, ...(page.text ? { text: page.text } : {}) });
    seen.add(page.url);
    if (score <= 0) { loose.push({ page, score }); return; }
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
  // A vague or chatty question can score zero on every page. The search still
  // found pages for it, so show and read the best ones instead of dropping them.
  const pool = chosen.length ? chosen : loose.sort((a, b) => (b.page.priority ?? 0) - (a.page.priority ?? 0));
  const ranked = pool.slice(0, 6).map(item => item.page);
  if (!ranked.length) return null;

  // Read the best pages for real text: the model gets text, not just links.
  const parts: SearchPart[] = [];
  const toRead = ranked.slice(0, 4);
  const texts = await Promise.all(toRead.map(async page => {
    if (page.text && page.text.length >= 160) return page.text;
    if (/^news\.google\.com$/i.test(siteOf(page.url))) return '';
    const read = await readPage(page.url, terms, doFetch, 2500).catch(() => '');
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

/** The build rule for GNX Smith: small models copy long instructions, so keep it short. */
export function smithBuildInstruction(): string {
  return [
    'You write ONE complete, working HTML file for the request in the last message.',
    'Reply with only a ```html code block. Start with <!DOCTYPE html> and end with </html>.',
    'Every part must hold real code. Never leave an empty block and never write placeholders like /* CSS styles */, // JavaScript, <!-- game logic -->, TODO or "add code here".',
    'For a 3D game: a canvas, WebGL or Three.js from a CDN, a light, a shadow, a sky, textured blocks, a first person camera, WASD keys, mouse look, jump, gravity, block placing with a click, and a HUD.',
    'For a web app: real screens, a working search or form, and buttons that change the page.',
    'Write a long file, 400 lines or more when the request is big. Do not describe the code.',
  ].join(' ');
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

/** The instruction for a prompt request: write the prompt text, never the game or code. */
export function promptInstruction(question: string): string {
  return [
    `The user asked: "${question}".`,
    'The user wants a PROMPT they can give to an AI builder. Do NOT build the game or app. Do NOT write code or HTML.',
    'Write one strong, ready-to-paste prompt in one fenced ```text code block. It must be complete and specific: the goal, the look, the controls, the screens, the rules, sound, and mobile support where it fits.',
    'Before the block, a short line of one sentence. After the block, nothing else.',
  ].join('\n');
}

/** The instruction for a Tampermonkey / Greasemonkey userscript request. */
export function userscriptInstruction(question: string): string {
  return [
    `The user asked: "${question}".`,
    'This is a request for a real userscript that runs in the user\'s browser on the real website. Never make a clone or a new site.',
    'Write one complete Tampermonkey / Violentmonkey / Greasemonkey userscript in one ```javascript code block.',
    'It must start with the real metadata header: // ==UserScript==, then @name, @namespace, @version, @description, @match (the real site URLs), @grant, @run-at document-idle, and // ==/UserScript==.',
    'Use the real page DOM selectors and MutationObserver where the site is a single-page app. Use GM_addStyle or GM_setValue / GM_getValue only when @grant names them. Add a small on-page button or panel to turn it on and off when useful.',
    'Do not use placeholder selectors like .example if a real one is likely; explain in one line after the code how to install it: open Tampermonkey, create a new script, paste, save, then reload the site.',
  ].join('\n');
}

/** The instruction for Build mode: write the working thing, whole. */
export function buildInstruction(question: string): string {
  return [
    `The user asked: "${question}".`,
    'This is a build request. Build it now in one complete working HTML file in one ```html code block. All CSS in <style>, all JS in <script>, no build step, no outside files. Start the code at once and keep it tight: no comments, no blank-line padding, so it finishes fast.',
    'Make it look like a real modern app, not a demo page. Use a dark theme with the real colors of the site or product asked for, a sticky top bar with a logo mark, a search field and round icon buttons, a horizontal row of rounded filter chips, and a scrollable grid of cards with rounded corners.',
    'Every card needs a real picture: draw thumbnails with CSS gradients, SVG shapes or emoji art, a duration badge in the corner, and a title, channel line and view count under it. Never use plain text links or bullet lists as content.',
    'A real video app or clone needs: a home feed of video cards, a search that filters the cards as you type, a short or tall bottom navigation bar with icons (Home, Shorts, +, Subscriptions, You), a dark video watch view that plays a moving CSS animation or sample clip in the player, like, share and comment buttons, and a working upload button that adds a new card. Tapping a card opens the player and a back button returns home.',
    'A social app needs a feed, stories row, like and comment buttons, and a profile tab. A store needs product cards with prices and a cart. A chat app needs message bubbles and a working send box. Choose the screens the real app has.',
    'Use simple inline SVG or Unicode icons, rem units, flexbox and grid, and media queries so it looks right on a phone. Add small lively transitions, hover states and keyboard or touch input.',
    'For a 3D game or scene use WebGL or Canvas with real lighting, shadows, textures and smooth animation; never plain flat blocks, and add a menu, pause, score, sound and desktop plus mobile controls.',
    'For a full-stack app with a backend, APIs, database or secrets: write every file as its own block with this exact opening line and path: ```file path="server.js" ... ``` and ```file path="public/index.html" ... ```. Include server.js (or app.py), package.json, public files, README.md and .env.example with placeholder secret names (never real secrets). It must run with npm install and npm start. Two or more file blocks are zipped for the user to download.',
    'For a drawing, logo, icon, chart, poster or vector art: write a complete standalone SVG in one ```svg code block with viewBox, real shapes, gradients and no external images.',
    'For music or sound: include real Web Audio code.',
    'Make it polished and complete: working logic, clear design, no placeholder or TODO code, and never stop halfway. After the code, add one short sentence that says how to use it or what files came.',
  ].join('\n');
}

/** A full HTML page inside the answer, as the app preview card needs it. */
export function htmlFromAnswer(answer: string): { name: string; title: string; content: string } | null {
  const fenced = /```(?:html|HTML)?[ \t]*\r?\n?([\s\S]*?)```/.exec(answer);
  const raw = fenced ? fenced[1]! : (/<!DOCTYPE html[\s\S]*<\/html>/i.exec(answer)?.[0] ?? '');
  const content = raw.trim();
  if (!content || content.length < 120) return null;
  if (!/<html[\s>]/i.test(content) || !/<\/html>/i.test(content)) return null;
  const title = (/<title>([^<]{1,80})<\/title>/i.exec(content)?.[1] || 'index.html').trim();
  return { name: 'index.html', title, content };
}

/** The short status line the app shows while Zen works. */
export async function writeStatus(question: string, _apiKey: string, _doFetch: typeof fetch, build = false): Promise<string> {
  return build ? 'Writing your code' : 'Searching the web';
}

/** The short thinking lines inside the process card, built from the real steps. */
export async function writeThoughts(
  _question: string,
  info: { build: boolean; found: number; titles: string[]; read: number },
  _apiKey: string,
  _doFetch: typeof fetch,
): Promise<string[]> {
  if (info.build) return ['Planning the page', 'Writing the HTML file'];
  const lines = ['Searching the web'];
  if (info.found) lines.push(`Found ${info.found} pages`);
  if (info.read) lines.push(`Reading ${info.read} pages`);
  lines.push('Writing the answer');
  return lines;
}

/** The last resort model: GNX Smith, our own small Qwen server. */
const SMITH_FALLBACK_URL = 'https://smith-63p0.onrender.com';

type ModelStep = { label: string; mode: ChatMode; smithUrl?: string };

/** Zen answers with GNX Smith only, our own model. No other model is used. */
export function modelChain(_mode: ChatMode, smithUrl = (process.env.SMITH_URL || '').trim() || SMITH_FALLBACK_URL): ModelStep[] {
  return [{ label: 'gnx-smith', mode: 'instant', smithUrl }];
}

/** True when the question asks who the model is or who made it. */
export function identityQuestion(question: string): boolean {
  return /\b(who are you|what are you|who made you|who created you|who built you|who trained you|what model are you|which model|are you (gnx|smith|claude|chatgpt|gpt|gemini|qwen|llama|deepseek|mistral|an ai|a human)|is this (gnx|smith)|your (name|maker|creator))\b/i.test(question);
}

const FOREIGN_MAKER = /anthropic|openai|open ai|alibaba|qwen|google|deepseek|meta\b|mistral|chatgpt|claude|gemini|llama|microsoft|\bgpt\b|ai21|cohere/i;
export const IDENTITY_LINE = 'I am GNX Smith, made by Genex.';

/** Keep a self-identity answer on GNX Smith when the small model slips. */
export function guardIdentity(answer: string, question: string): string {
  if (!identityQuestion(question)) return answer;
  if (FOREIGN_MAKER.test(answer)) return IDENTITY_LINE;
  return answer;
}

/** One streamed answer from GNX Smith (OpenAI-compatible API). Returns the text. */
async function streamSmithAnswer(
  base: string,
  systemInstruction: string,
  contents: GeminiContent[],
  onDelta: (text: string) => void,
  signal: AbortSignal | undefined,
  doFetch: typeof fetch,
  maxTokens = 4096,
): Promise<{ text: string; truncated: boolean }> {
  let messages = await buildSmithMessages(systemInstruction, contents, doFetch);
  const lastMessage = [...messages].reverse().find(message => message.role === 'user');
  if (lastMessage?.content === UNREADABLE_PHOTO_MARKER) {
    onDelta(PHOTO_UNREADABLE_REPLY);
    return { text: PHOTO_UNREADABLE_REPLY, truncated: false };
  }
  // Solve photos need steady math, not creative writing.
  const temperature = /wants you to solve it/.test(lastMessage?.content ?? '') ? 0.2 : 0.7;
  const lastUser = [...contents].reverse().find(turn => turn.role === 'user');
  const askedIdentity = identityQuestion(lastUser ? lastUser.parts.map(part => ('text' in part ? part.text : '')).join(' ') : '');
  let whole = '';
  // A long answer (a full game or page) can hit the token limit. Ask Smith to
  // go on from the last word until the answer is whole, up to 5 parts.
  for (let part = 0; part < 5; part++) {
    const body = JSON.stringify({ messages, stream: true, temperature, max_tokens: maxTokens });
    let lastError: unknown;
    let finish = '';
    let piece = '';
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
        const handle = (line: string) => {
          if (!line.startsWith('data:')) return;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') return;
          let event: any;
          try { event = JSON.parse(payload); } catch { return; }
          if (event?.error) throw new Error(`Smith error: ${event.error.message || 'unknown'}`);
          const choice = event?.choices?.[0];
          if (choice?.finish_reason) finish = String(choice.finish_reason);
          const delta = choice?.delta?.content;
          if (typeof delta === 'string' && delta) {
            piece += delta;
            if (!(askedIdentity && part === 0)) onDelta(delta);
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
        lastError = undefined;
        break;
      } catch (err) {
        if (signal?.aborted) throw err;
        // Text is already here: keep it and ask Smith to go on from the last word.
        if (piece) {
          finish = 'length';
          lastError = undefined;
          break;
        }
        lastError = err;
        if (attempt < 2 && /fetch failed|network|ECONN|ETIMEDOUT/i.test(String(err))) {
          await new Promise(resolve => setTimeout(resolve, 5000));
          continue;
        }
        throw err;
      }
    }
    if (lastError) throw lastError;
    if (askedIdentity && part === 0) {
      const safe = guardIdentity(piece, 'who are you');
      if (safe) onDelta(safe);
      whole += safe;
      if (safe !== piece) piece = safe;
    } else {
      whole += piece;
    }
    if (finish !== 'length' || !piece) return { text: whole, truncated: false };
    messages = [
      ...messages,
      { role: 'assistant', content: piece },
      { role: 'user', content: CONTINUE_INSTRUCTION },
    ];
  }
  return { text: whole, truncated: true };
}

export type AnswerOptions = {
  apiKey: string;
  mode: ChatMode;
  name?: string;
  contents: GeminiContent[];
  /** The user's question, used for the search. */
  question: string;
  /** What this account's memory says, as guidance for the model. Empty when there is none. */
  memory?: string;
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
  const prompt = isPromptRequest(question);
  const userscript = !prompt && isUserscriptRequest(question);
  const build = options.mode === 'build' || (!prompt && !userscript && isBuildRequest(question));
  const writing = build || prompt || userscript;
  const doFetch = options.fetchImpl ?? fetch;
  let found: SearchResult | null = null;
  let statusText = '';

  if (writing) {
    statusText = prompt ? 'Writing your prompt' : userscript ? 'Writing your userscript' : await writeStatus(question, options.apiKey, doFetch, true);
  } else if (!identityQuestion(question) && needsSearch(question) && searchEnabled()) {
    const [result, line] = await Promise.all([
      liveSearch(question, doFetch).catch(() => null),
      writeStatus(question, options.apiKey, doFetch, false).catch(() => 'Searching the web'),
    ]);
    found = result && result.sources.length ? result : null;
    if (found) statusText = line || 'Searching the web';
  }

  if (writing) {
    options.send({ type: 'status', text: statusText });
  } else if (found) {
    options.send({ type: 'status', text: statusText });
    const thoughts = await writeThoughts(question, {
      build: false,
      found: found.sources.length,
      titles: found.sources.map(source => source.title),
      read: found.parts.length,
    }, options.apiKey, doFetch).catch(() => [] as string[]);
    for (const line of thoughts) options.send({ type: 'thought', text: line });
    options.send({
      type: 'found',
      count: found.sources.length,
      items: found.sources.map(source => ({ site: source.site, logo: source.logo, title: source.title, url: source.url })),
    });
    options.send({ type: 'read', count: found.parts.length });
    for (const source of found.sources) {
      options.send({ type: 'source', title: source.title, url: source.url, site: source.site, logo: source.logo });
    }
  }

  // The account's memory goes into every answer and every build prompt. The
  // build prompt says it again, so the current request always wins over a memory.
  const memoryBlock = options.memory ? `\n\n${options.memory}` : '';
  const buildMemoryRule = options.memory ? ' If anything above from memory disagrees with this request, this request wins; build exactly what the request asks for.' : '';
  const instruction = prompt
    ? `${systemPrompt(options.name)}${memoryBlock}\n\n${promptInstruction(question)}`
    : userscript
      ? `${systemPrompt(options.name)}${memoryBlock}\n\n${userscriptInstruction(question)}`
      : build
    ? `${systemPrompt(options.name)}${memoryBlock}\n\n${smithBuildInstruction()}${buildMemoryRule}`
    : found
      ? `${systemPrompt(options.name)}${memoryBlock}\n\n${searchInstruction(question, found)}`
      : `${systemPrompt(options.name)}${memoryBlock}`;

  let sent = 0;
  let answer = '';
  let truncated = false;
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
        const res = await streamSmithAnswer(step.smithUrl, instruction, options.contents, onDelta, options.signal, options.fetchImpl ?? fetch, build ? 8192 : 4096);
        truncated = res.truncated;
      } else {
        const res = await streamGemini({
          apiKey: options.apiKey,
          mode: step.mode,
          systemInstruction: instruction,
          contents: options.contents,
          signal: options.signal,
          fetchImpl: options.fetchImpl,
          onDelta,
          maxTokens: build ? 32768 : 16384,
        });
        truncated = res.truncated;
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
  const file = build ? htmlFromAnswer(answer) : null;
  if (file) options.send({ type: 'file', name: file.name, title: file.title, content: file.content });
  if (build) {
    for (const artifact of buildArtifacts(answer)) options.send({ type: 'artifact', ...artifact });
  }
  if (found && found.sources.length) {
    options.send({ type: 'sources', items: found.sources });
  }
  // The answer stopped at the model limit even after asking it to go on: the
  // app shows a Continue button so one tap finishes it.
  if (truncated) options.send({ type: 'limit' });
}
