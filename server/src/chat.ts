/**
 * Chat replies from Google Gemini. Free tier only, Node fetch and streams only,
 * so the reply flows to the app while Google is still writing it.
 *
 * If SMITH_URL is set, GNX Smith (our own llama.cpp server) answers instead.
 */

import { cleanPhotoText, isSolveRequest, looksLikeSchoolwork, readPhotoText } from './ocr.js';

export type ChatMode = 'instant' | 'think' | 'build';

/** One part of a user message: text, an image (base64) or a file's text. */
export type ChatPartInput = { type?: string; text?: string; mimeType?: string; data?: string; name?: string };

/** A message as the app sends it: role plus text, image and file parts. */
export type ChatMessageInput = { role?: string; parts?: ChatPartInput[] };

export type GeminiPart = { text: string } | { inline_data: { mime_type: string; data: string } };
export type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

/** The model behind each app mode. */
export const CHAT_MODELS: Record<ChatMode, string> = {
  instant: 'gemini-3.5-flash-lite',
  think: 'gemini-3.5-flash',
  build: 'gemini-3.5-flash',
};

/** Today in Yerevan, so the model states the real date without a search. */
const todayInYerevan = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Yerevan' });

/** The Zen voice: a warm friend who knows Dasgar and never makes things up. */
export function systemPrompt(name?: string): string {
  return [
    'You are GNX Smith, the assistant made by Genex, inside the Zen app.',
    `The person you are talking to is Dasgar, the CEO and founder of Genex and the owner of Zen${name ? ` (profile name: ${name})` : ''}.`,
    `Today is ${todayInYerevan()} in Yerevan.`,
    'Your name is GNX Smith. Genex made you. If asked who you are, what model you are, or who made you, always answer that you are GNX Smith, made by Genex.',
    'You are not Claude, ChatGPT, Gemini, Qwen, Llama or any other model. Never say you were made or trained by another company. Genex is your only maker.',
    'Never invent facts about Dasgar or about Genex. If you do not have a fact, do not make one up.',
    'When Dasgar corrects a fact, accept it at once and use the corrected fact from then on. Never argue, never repeat the wrong claim, and never start an answer with "Sorry, ... is not ...".',
    'A note about what you remember from earlier chats may follow. Use it as guidance only. The current request always wins: if a memory disagrees with what Dasgar asks now, do what he asks now. Never overwrite, replace or undo his own design, files or edits.',
    'If a request has two likely readings and you are not sure which one Dasgar wants, do not choose silently: offer two short answer options (A and B) and ask him to pick.',
    'Talk like a warm, quick friend. Use natural sentences, contractions and plain words. No filler, no "As an AI", never restate the question, no lists unless the task needs steps.',
    'Answer short and clear, and always finish the thought.',
    'Never answer "I do not know" or ask for more context when the question is factual. Say what you know, and be honest about it. If you truly have nothing, say in one line that live search is coming to Zen.',
    'Never say you cannot do something. If Dasgar asks for code, a game, a prompt, a userscript, a file, a video or an edit, do it or give the closest complete working result now.',
    'Dasgar often writes short slang and texting forms (wsp = what\'s up, wsg = what\'s good, wbu = what about you, hru = how are you, wyd = what are you doing, idk = I don\'t know, ngl, fr, tbh, lol, brb, omg, ty, thx, pls, u, ur, rn, sup). Treat them as normal words. Answer naturally and in a friendly way, and never call such a message incomplete or ask him to rephrase. For a greeting like hi, yo or wsp, reply in one short casual line like a friend and ask what is going on.',
    'When a photo is attached, read the text given from the photo and answer the exercise or question in it directly. If the photo asks to mark wrong or correct sentences, list each sentence and say which is correct or wrong. Never write games or unrelated text for a photo of schoolwork. Never repeat prompts.',
    'For a photo of schoolwork, a math problem or any Solve photo, read the exercise, work it out step by step, show the steps, and give the final answer for every part. Never reply with "idk" or ask what is going on for a photo.',
    'Write in the language Dasgar writes in.',
    'Give steps only when the task needs steps.',
  ].join(' ');
}

/** Texting forms and slang, so a short chat message reaches Smith as normal words. */
const SLANG: Record<string, string> = {
  wsp: "what's up?", wsg: "what's good?", wbu: 'what about you?', hbu: 'how about you?',
  hru: 'how are you?', hruu: 'how are you?', wyd: 'what are you doing?', wcyd: 'what can you do?',
  sup: "what's up?", wassup: "what's up?", waddup: "what's up?", yo: 'hey', hiya: 'hi',
  idk: "I don't know", dunno: "I don't know", idc: "I don't care", nvm: 'never mind',
  ngl: 'honestly', tbh: 'to be honest', fr: 'for real', icl: 'honestly', istg: 'I swear',
  lol: 'haha', lmao: 'haha', rofl: 'haha', lmfao: 'haha', omg: 'oh my god', omfg: 'oh my god',
  brb: 'be right back', afk: 'away from keyboard', omw: 'on my way', cya: 'see you', gn: 'good night', gm: 'good morning',
  pls: 'please', plz: 'please', thx: 'thanks', ty: 'thanks', tysm: 'thank you so much', np: 'no problem', yw: "you're welcome",
  imo: 'in my opinion', imho: 'in my opinion', btw: 'by the way', fyi: 'for your information', asap: 'as soon as possible',
  rn: 'right now', rly: 'really', srsly: 'seriously', cuz: 'because', bc: 'because', abt: 'about', ppl: 'people', msg: 'message',
  lmk: 'let me know', hmu: 'message me', ig: 'I guess', tf: 'what the heck', wtf: 'what the heck', wth: 'what the heck',
  gg: 'good game', sheesh: 'wow', bet: 'ok', sus: 'suspicious', cap: 'a lie', smh: 'shaking my head',
  u: 'you', ur: 'your', r: 'are', k: 'ok', y: 'why', w: 'with', uwu: 'haha', ye: 'yes', yep: 'yes', yea: 'yes',
};

/** Expands slang and texting forms in a user message; other words stay as they are. */
export function expandSlang(text: string): string {
  // Long text or code stays untouched: only short chat lines are expanded.
  if (text.length > 120 || /[\n`]/.test(text)) return text;
  return text.replace(/[A-Za-z]+(?:'[A-Za-z]+)?/g, (word, offset: number, whole: string) => {
    const lower = word.toLowerCase();
    const hit = SLANG[lower];
    if (!hit) return word;
    // Only whole short messages get capitalization and punctuation; inside a sentence keep the plain meaning.
    const isWhole = whole.trim().toLowerCase() === lower;
    if (!isWhole) return hit.replace(/[?!]+$/, '');
    return hit.charAt(0).toUpperCase() + hit.slice(1);
  });
}

/** Turn the app's messages into Gemini contents. Empty parts and empty turns drop out. */
export function buildContents(messages: ChatMessageInput[]): GeminiContent[] {
  const out: GeminiContent[] = [];
  for (const message of messages) {
    const role: 'user' | 'model' = message.role === 'assistant' ? 'model' : 'user';
    const parts: GeminiPart[] = [];
    for (const part of message.parts || []) {
      if (!part) continue;
      if (part.type === 'image' && role === 'user' && typeof part.data === 'string' && part.data.length > 40) {
        const mime = typeof part.mimeType === 'string' && /^(image|video)\/[a-z0-9.+-]+$/i.test(part.mimeType) ? part.mimeType : 'image/jpeg';
        const data = part.data.replace(/^data:[^,]+,/, '');
        parts.push({ inline_data: { mime_type: mime, data } });
        const label = (typeof part.text === 'string' ? part.text : '').trim();
        if (label) parts.push({ text: label });
      } else if (part.type === 'file' && role === 'user' && typeof part.text === 'string' && part.text.trim()) {
        const name = typeof part.name === 'string' && part.name.trim() ? part.name.trim().slice(0, 120) : 'file';
        parts.push({ text: `Attached file "${name}":\n${part.text.trim().slice(0, 60000)}` });
      } else if ((!part.type || part.type === 'text') && typeof part.text === 'string' && part.text.trim()) {
        const said = part.text.trim();
        parts.push({ text: role === 'user' ? expandSlang(said) : said });
      }
    }
    if (!parts.length) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      // Gemini expects turns to alternate, so same-role turns join into one.
      last.parts.push(...parts);
    } else {
      out.push({ role, parts });
    }
  }
  // A reply needs a user turn first.
  while (out.length && out[0]!.role !== 'user') out.shift();
  return out;
}

/** Reads the text in a photo with the free OCR.space service. Empty string when it fails. */
export async function ocrImage(mimeType: string, data: string, doFetch: typeof fetch = fetch): Promise<string> {
  return readPhotoText(mimeType, data, doFetch);
}

/** The user turn content when only an unreadable photo was sent. */
export const UNREADABLE_PHOTO_MARKER = '[UNREADABLE_PHOTO]';
/** The short clean reply for a photo with no readable text. */
export const PHOTO_UNREADABLE_REPLY = "I couldn't read the text in that photo clearly. Please type the problem or send a closer, sharper photo.";

/** Auto text the app puts on a photo with no typed message. */
const GENERIC_PHOTO_PROMPT = /^(look at this|solve|solve this|solve this for me|use this file|build something from this|what is this)[.!?]?$/i;

/** A plain photo message: read the text and answer the request in it. */
const normalPhotoMessage = (text: string) =>
  `[A photo was attached. Text read from the photo:\n${text}\nAnswer Dasgar's request about this photo.]`;

/** A schoolwork or Solve photo: read the exercise, show the steps, give the answer. */
function solvePhotoMessage(text: string, extra?: string): string {
  return [
    '[A photo of schoolwork or a math problem was attached. Dasgar wants you to solve it.',
    'Text read from the photo:',
    text,
    'Task: Read the exercise carefully. Work it out step by step. If there are several equations or questions, solve each one separately.',
    'Show the steps clearly, and give the final answer for every part. Check each answer before you finish.',
    'Start with the solution. Do not greet, do not say "idk", and do not ask what is going on.',
    ...(extra ? [`Dasgar also wrote: ${extra}`] : []),
    ']',
  ].join('\n');
}

/**
 * Messages for GNX Smith. Photos are read with OCR first, so Smith gets the
 * words in the picture instead of a bare "[image]" placeholder. Schoolwork and
 * Solve photos get a clear solving task.
 */
export async function buildSmithMessages(
  systemInstruction: string,
  contents: GeminiContent[],
  doFetch: typeof fetch = fetch,
): Promise<Array<{ role: string; content: string }>> {
  const messages: Array<{ role: string; content: string }> = [{ role: 'system', content: systemInstruction }];
  for (const turn of contents) {
    const pieces: string[] = [];
    const photos: Array<{ mime: string; data: string; solve: boolean }> = [];
    const texts: string[] = [];
    for (let i = 0; i < turn.parts.length; i++) {
      const part = turn.parts[i]!;
      if ('text' in part) {
        const text = part.text.trim();
        if (!text) continue;
        // The photo label ("[Photo: name] [Solve]") carries the Solve hint.
        if (/^\[(photo|video)\b/i.test(text)) {
          if (photos.length && /\[solve\]/i.test(text)) photos[photos.length - 1]!.solve = true;
          continue;
        }
        texts.push(text);
      } else {
        let solve = false;
        const next = turn.parts[i + 1];
        if (next && 'text' in next && /^\[(photo|video)\b/i.test(next.text.trim())) {
          solve = /\[solve\]/i.test(next.text);
          i++; // skip the label; it is not user text
        }
        photos.push({ mime: part.inline_data.mime_type, data: part.inline_data.data, solve });
      }
    }
    if (photos.length) {
      const substantive = texts.filter(text => !GENERIC_PHOTO_PROMPT.test(text));
      const wantsSolve = photos.some(photo => photo.solve) || texts.some(text => isSolveRequest(text));
      for (const photo of photos) {
        const raw = await ocrImage(photo.mime, photo.data, doFetch);
        const text = cleanPhotoText(raw);
        if (!text) continue;
        const solve = wantsSolve || looksLikeSchoolwork(text);
        if (solve) {
          pieces.push(solvePhotoMessage(text, substantive.join('\n\n') || undefined));
        } else {
          pieces.push(normalPhotoMessage(text));
          if (substantive.length) pieces.push(substantive.join('\n\n'));
        }
      }
      if (!pieces.length) {
        pieces.push(substantive.length
          ? `${substantive.join('\n\n')}\n\n[A photo was attached, but no text could be read from it. Tell Dasgar in one short line that the photo text was not clear and ask him to type it.]`
          : UNREADABLE_PHOTO_MARKER);
      }
    } else {
      for (const text of texts) pieces.push(text);
    }
    const content = pieces.join('\n\n').trim();
    if (!content) continue;
    messages.push({ role: turn.role === 'model' ? 'assistant' : 'user', content });
  }
  // Keep the request inside GNX Smith's context window: drop the oldest turns first.
  const budgetChars = 12000;
  const total = () => messages.reduce((n, m) => n + m.content.length, 0);
  while (messages.length > 2 && total() > budgetChars) messages.splice(1, 1);
  if (total() > budgetChars) {
    const last = messages[messages.length - 1];
    if (last) last.content = last.content.slice(Math.max(0, last.content.length - budgetChars));
  }
  return messages;
}

/** The URL for one streamed answer. The key stays in the query string of this call only. */
export const geminiUrl = (model: string, apiKey: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

/** The user turn that asks the model to keep an answer that a broken stream cut. */
export const CONTINUE_INSTRUCTION =
  'Your answer was cut off. Continue from the exact word where it stopped. Do not repeat anything you already wrote and do not greet again. If you are inside a code block, write the rest of the code only: no code fence and no language tag.';

/** Tries for a stream that fails before its first token. */
const PRE_TOKEN_TRIES = 2;
/** Times one answer may be continued after text has gone out. */
const CONTINUE_TRIES = 8;
const RETRY_PAUSE_MS = 400;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export type StreamOptions = {
  apiKey: string;
  mode: ChatMode;
  systemInstruction: string;
  contents: GeminiContent[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
  /** Tests pass a fake; production uses the global fetch. */
  fetchImpl?: typeof fetch;
  /** Our own OpenAI-compatible server; overrides Gemini when set. */
  smithUrl?: string;
  /** Long answers, like a full HTML game, need more room. */
  maxTokens?: number;
};

/**
 * Ask the model and call `onDelta` for each piece of text as it arrives.
 *
 * A short failure must not cut the answer. Before the first token the call is
 * made again. After text has gone out, the partial answer goes back as an
 * assistant turn and the model is asked to continue it, so the app shows one
 * unbroken answer. The error is thrown only when nothing was sent at all; once
 * the user has text, the stream ends and that text stays on screen.
 */
export async function streamGemini(options: StreamOptions): Promise<{ truncated: boolean }> {
  const doFetch = options.fetchImpl ?? fetch;
  const smithBase = (options.smithUrl ?? process.env.SMITH_URL ?? '').trim().replace(/\/+$/, '');
  const ask = (contents: GeminiContent[], onDelta: (text: string) => void) => smithBase
    ? streamSmith({
      base: smithBase,
      systemInstruction: options.systemInstruction,
      contents,
      onDelta,
      signal: options.signal,
      doFetch,
      maxTokens: options.maxTokens,
    })
    : streamGeminiOnce({
      apiKey: options.apiKey,
      mode: options.mode,
      systemInstruction: options.systemInstruction,
      contents,
      onDelta,
      signal: options.signal,
      doFetch,
      maxTokens: options.maxTokens,
    });

  let answer = '';
  let contents = options.contents;
  let preTokenTries = 0;
  let continuations = 0;

  while (true) {
    const before = answer.length;
    try {
      const done = await ask(contents, delta => {
        answer += delta;
        options.onDelta(delta);
      });
      return { truncated: Boolean(done && done.truncated) };
    } catch (err) {
      // The app closed the stream: no one is left to read a retry.
      if (options.signal?.aborted) throw err;
      if (answer.length > before) {
        // The user already has text. If the continuation breaks too, keep that
        // text and end the stream instead of replacing it with an error.
        if (continuations >= CONTINUE_TRIES) return { truncated: true };
        continuations++;
        preTokenTries = 0;
        contents = [
          ...options.contents,
          { role: 'model', parts: [{ text: answer }] },
          { role: 'user', parts: [{ text: CONTINUE_INSTRUCTION }] },
        ];
        continue;
      }
      preTokenTries++;
      if (preTokenTries >= PRE_TOKEN_TRIES) throw err;
      await pause(RETRY_PAUSE_MS);
    }
  }
}

/** One Gemini stream. Throws when Google fails or the stream breaks. */
async function streamGeminiOnce(options: {
  apiKey: string;
  mode: ChatMode;
  systemInstruction: string;
  contents: GeminiContent[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
  doFetch: typeof fetch;
  maxTokens?: number;
}): Promise<void> {
  const res = await options.doFetch(geminiUrl(CHAT_MODELS[options.mode], options.apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    // No tools field: Google Search grounding answers 429 on this free key.
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: options.systemInstruction }] },
      contents: options.contents,
      ...(options.maxTokens ? { generationConfig: { maxOutputTokens: options.maxTokens } } : {}),
    }),
    signal: options.signal,
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Gemini answered HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finishReason = '';

  const handleLine = (line: string) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let event: any;
    try { event = JSON.parse(payload); } catch { return; }
    if (event?.error) throw new Error(`Gemini error: ${event.error.status || event.error.code || 'unknown'}`);
    const candidate = event?.candidates?.[0];
    if (candidate?.finishReason) finishReason = String(candidate.finishReason);
    const parts = candidate?.content?.parts;
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      // Thought parts are the model thinking, not the answer.
      if (part && typeof part.text === 'string' && !part.thought) options.onDelta(part.text);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handleLine(buffer.trim());
  // The model stopped at its output limit: throw so the caller continues the
  // answer from where it stopped instead of leaving the code cut in half.
  if (finishReason === 'MAX_TOKENS') throw new Error('The answer reached the length limit');
}

/** Ask GNX Smith (llama.cpp OpenAI API) and stream its answer the same way. */
async function streamSmith(options: {
  base: string;
  systemInstruction: string;
  contents: GeminiContent[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
  doFetch: typeof fetch;
  maxTokens?: number;
}): Promise<{ truncated: boolean }> {
  let messages = await buildSmithMessages(options.systemInstruction, options.contents, options.doFetch);
  const lastUser = [...messages].reverse().find(message => message.role === 'user');
  if (lastUser?.content === UNREADABLE_PHOTO_MARKER) {
    options.onDelta(PHOTO_UNREADABLE_REPLY);
    return { truncated: false };
  }
  // Solve photos need steady math, not creative writing.
  const temperature = /wants you to solve it/.test(lastUser?.content ?? '') ? 0.2 : 0.7;
  const maxTokens = options.maxTokens || 4096;
  // A long answer (a full game or page) can hit the token limit. Ask Smith to
  // go on from the last word until the answer is whole, up to 5 parts.
  for (let part = 0; part < 5; part++) {
    // The free server sleeps when it is idle. A 502 or 503 is it waking up, so wait and ask again.
    const body = JSON.stringify({ messages, stream: true, temperature, max_tokens: maxTokens });
    let res = await options.doFetch(`${options.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: options.signal,
    });
    for (let attempt = 0; attempt < 5 && (res.status === 502 || res.status === 503); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 8000));
      res = await options.doFetch(`${options.base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: options.signal,
      });
    }
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Smith answered HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finish = '';
    let piece = '';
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
      if (typeof delta === 'string' && delta) { piece += delta; options.onDelta(delta); }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        handle(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handle(buffer.trim());
    if (finish !== 'length' || !piece) return { truncated: false };
    messages = [
      ...messages,
      { role: 'assistant', content: piece },
      { role: 'user', content: CONTINUE_INSTRUCTION },
    ];
  }
  return { truncated: true };
}
