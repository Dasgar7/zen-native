/**
 * Live search for Zen: GNX Search 1.0 and free fallbacks, then the answer from
 * the results. The chat route calls answerWithSearch from here.
 */
import { streamGemini, systemPrompt, type ChatMessageInput, type ChatMode, type GeminiContent } from './chat.js';

// ---- Live search: GNX Search 1.0, with free fallbacks ----------------------

/** One page the search engine found, shaped the way the app shows it. */
export type SearchSource = { title: string; url: string; site: string; logo: string };

/** What a search returned: the pages plus the pieces of text they gave. */
export type SearchResult = {
  sources: SearchSource[];
  parts: Array<{ text: string; url: string }>;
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

/** A page as the free lookups work with it. */
type FoundPage = { title: string; url: string; snippet: string; site?: string };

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

/** The words of the question that carry meaning. */
export function questionWords(question: string): string[] {
  return (question.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).filter(word => !STOP_WORDS.has(word) && !/^\d+$/.test(word));
}

/** True when a page speaks about the question, not something else. */
export function relevantTo(question: string, page: { title?: string; snippet?: string }): boolean {
  const words = questionWords(question);
  if (!words.length) return true;
  const text = `${page.title || ''} ${page.snippet || ''}`.toLowerCase();
  return words.some(word => text.includes(word));
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/** Short GET with a timeout; null on any failure. */
async function getText(url: string, doFetch: typeof fetch, accept = 'text/html,application/json', ms = 6000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await doFetch(url, {
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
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

/** DuckDuckGo's plain HTML page: the first pages for a query. */
async function duckDuckGoPages(question: string, doFetch: typeof fetch): Promise<FoundPage[]> {
  const pages: FoundPage[] = [];
  const seen = new Set<string>();
  const push = (url: string, title: string, snippet: string) => {
    const cleanUrl = decodeDuckLink(decodeHtml(url));
    if (!/^https?:\/\//i.test(cleanUrl) || seen.has(cleanUrl)) return;
    const host = siteOf(cleanUrl);
    if (!host || /duckduckgo\.com$/i.test(host)) return;
    seen.add(cleanUrl);
    pages.push({ url: cleanUrl, title: decodeHtml(title) || host, snippet: decodeHtml(snippet).slice(0, 300) });
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  let html = '';
  try {
    const res = await doFetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: { 'User-Agent': UA, Accept: 'text/html', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `q=${encodeURIComponent(question)}&kl=us-en`,
      signal: controller.signal,
    });
    if (res.ok) html = await res.text();
  } catch {
    html = '';
  } finally {
    clearTimeout(timer);
  }
  if (!html) return [];
  const link = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const links: Array<{ url: string; title: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = link.exec(html))) links.push({ url: match[1]!, title: match[2]! });
  const snippets = [...html.matchAll(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/g)].map(m => m[1]!);
  links.slice(0, 6).forEach((item, index) => push(item.url, item.title, snippets[index] || ''));
  return pages;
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
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(match => match[1]!);
  const pages: FoundPage[] = [];
  for (const item of items.slice(0, 5)) {
    const title = decodeHtml(/<title>([\s\S]*?)<\/title>/.exec(item)?.[1] || '');
    const link = decodeHtml(/<link>([\s\S]*?)<\/link>/.exec(item)?.[1] || '').replace(/&amp;/g, '&');
    const snippet = decodeHtml(/<description>([\s\S]*?)<\/description>/.exec(item)?.[1] || '').slice(0, 300);
    if (!title || !/^https?:\/\//i.test(link)) continue;
    // A Bing link is a redirect; keep the real address when it is easy to find.
    let url = link;
    const uddg = /[?&]url=([^&]+)/.exec(link);
    if (uddg) {
      try { url = decodeURIComponent(uddg[1]!); } catch { url = link; }
    }
    pages.push({ title, url, snippet });
  }
  return pages;
}

/** Wikipedia: pages about the question, with a short extract each. */
async function wikipediaPages(question: string, doFetch: typeof fetch): Promise<FoundPage[]> {
  const json = await getText(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(question)}&format=json&srlimit=3`,
    doFetch,
    'application/json',
    6000,
  );
  if (!json) return [];
  let titles: Array<{ title: string; snippet: string }> = [];
  try {
    const parsed = JSON.parse(json) as { query?: { search?: Array<{ title: string; snippet: string }> } };
    titles = Array.isArray(parsed.query?.search) ? parsed.query!.search! : [];
  } catch {
    return [];
  }
  const pages: FoundPage[] = [];
  for (const item of titles.slice(0, 3)) {
    if (!item || typeof item.title !== 'string') continue;
    const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
    pages.push({ title: item.title, url, snippet: decodeHtml(item.snippet || '').slice(0, 300) });
  }
  return pages;
}

/** The readable text of one page, cut short for the answer prompt. */
async function readPage(url: string, doFetch: typeof fetch): Promise<string> {
  if (!/^https?:\/\//i.test(url) || /\.(pdf|jpg|jpeg|png|gif|webp|zip|mp4|mp3)(\?|$)/i.test(url)) return '';
  const html = await getText(url, doFetch, 'text/html', 5000);
  if (!html) return '';
  const text = html
    .replace(/<(script|style|noscript|svg|header|footer|nav)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 900);
}

/** Ask GNX Search 1.0 and keep only the pages that speak about the question. */
export async function gnxSearch(
  question: string,
  doFetch: typeof fetch = fetch,
): Promise<{ pages: FoundPage[]; parts: Array<{ text: string; url: string }>; sources: SearchSource[] } | null> {
  const base = (process.env.GNX_SEARCH_URL || '').trim().replace(/\/+$/, '');
  if (!base || !question.trim()) return null;
  const key = (process.env.GNX_SEARCH_KEY || '').trim();
  const controller = new AbortController();
  // The free search server sleeps when it is idle; give it time to wake up.
  const timer = setTimeout(() => controller.abort(), 15000);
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
      pages.push(site ? { title, url, snippet, site } : { title, url, snippet });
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
  const [news, ddg, wiki] = await Promise.all([
    bingNewsPages(question, doFetch).catch(() => [] as FoundPage[]),
    duckDuckGoPages(question, doFetch).catch(() => [] as FoundPage[]),
    wikipediaPages(question, doFetch).catch(() => [] as FoundPage[]),
  ]);
  const out: FoundPage[] = [];
  const seen = new Set<string>();
  for (const page of [...news, ...wiki, ...ddg]) {
    if (seen.has(page.url) || !relevantTo(question, page)) continue;
    seen.add(page.url);
    out.push(page);
  }
  return out.slice(0, 6);
}

/**
 * The whole search: GNX Search first, then free fallbacks, then read the top
 * pages so the answer has real text to work from. Null when nothing was found.
 */
export async function liveSearch(question: string, doFetch: typeof fetch = fetch): Promise<SearchResult | null> {
  const found = await gnxSearch(question, doFetch).catch(() => null);
  const pages: FoundPage[] = [];
  const seen = new Set<string>();
  const add = (page: FoundPage) => {
    if (!page.url || !page.title || seen.has(page.url)) return;
    seen.add(page.url);
    pages.push(page);
  };
  if (found) found.pages.forEach(add);
  // GNX Search often gives Google News redirect links with only a headline.
  // Add free results too, so there are real pages with real text.
  if (pages.length < 5) {
    const free = await freeSearch(question, doFetch).catch(() => [] as FoundPage[]);
    free.forEach(add);
  }
  const parts: Array<{ text: string; url: string }> = found ? [...found.parts] : [];
  // Read the top pages for text the model can use.
  for (const page of pages.slice(0, 3)) {
    if (parts.some(part => part.url === page.url)) continue;
    // A Google News link is a redirect page; its snippet is all we can use.
    if (/^news\.google\.com$/i.test(siteOf(page.url))) continue;
    const text = await readPage(page.url, doFetch).catch(() => '');
    if (text) parts.push({ text, url: page.url });
    else if (page.snippet) parts.push({ text: page.snippet, url: page.url });
  }
  if (!parts.length) {
    for (const page of pages.slice(0, 3)) if (page.snippet) parts.push({ text: page.snippet, url: page.url });
  }
  const sources = pages.slice(0, 6).map(toSource);
  if (!sources.length && !parts.length) return null;
  return { sources, parts: parts.slice(0, 8) };
}

/** The instruction that puts the search results in front of the model. */
export function searchInstruction(question: string, result: SearchResult): string {
  const lines = result.parts.map((part, index) => `[${index + 1}] ${part.text} (${part.url || 'no link'})`);
  return [
    `Live web results for the question "${question}" are below.`,
    'Answer only from these results. When they give the answer, say it clearly. When they only hint at it, give the closest fact you can find and name its source. Say in one short line that you could not find it only when the results are of no use.',
    'Name the source you used in a short phrase in brackets, like (formula1.com). Do not list links; the app shows them.',
    'Do not invent facts, dates or names that are not in the results.',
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
 * answer from what the search found.
 *
 * The app gets, in order: one status line, one source per page, the answer as
 * text deltas, then the list of the sources. When the answer holds a full HTML
 * page, the app also gets it as a file to preview and edit.
 */
export async function answerWithSearch(options: AnswerOptions): Promise<void> {
  const question = options.question.trim();
  let found: SearchResult | null = null;

  if (needsSearch(question) && searchEnabled()) {
    options.send({ type: 'status', text: `Hm, let me search about ${question}` });
    found = await liveSearch(question, options.fetchImpl ?? fetch);
    if (found && found.sources.length) {
      for (const source of found.sources) {
        options.send({ type: 'source', title: source.title, url: source.url, site: source.site, logo: source.logo });
      }
    }
  }

  const instruction = found
    ? `${systemPrompt(options.name)} ${searchInstruction(question, found)}`
    : systemPrompt(options.name);

  let sent = 0;
  let answer = '';
  try {
    await streamGemini({
      apiKey: options.apiKey,
      mode: options.mode,
      systemInstruction: instruction,
      contents: options.contents,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      onDelta: delta => {
        if (!delta) return;
        sent += delta.trim().length;
        answer += delta;
        options.send({ type: 'text-delta', delta });
      },
    });
  } catch (err) {
    // Once text is on the screen the partial answer stays; no error replaces it.
    if (sent) return;
    throw err;
  }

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
