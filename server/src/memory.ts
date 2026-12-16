/**
 * Memory rules: turning reactions and clear corrections into one short,
 * lasting preference, and turning those preferences into guidance for the model.
 *
 * Only clear, lasting preferences are kept. Task details, questions and plain
 * feedback on one answer ("there is a typo in line 4") are ignored. A memory is
 * guidance only: the current request always wins, and Zen never changes the
 * user's own work or edits.
 */

export type MemorySource = 'like' | 'dislike' | 'feedback' | 'correction';

export type MemoryDraft = { topic: string; text: string; source: MemorySource };

export type MemoryView = {
  id: string;
  topic: string;
  text: string;
  source: MemorySource;
  weight: number;
  count: number;
  createdAt: string;
  updatedAt: string;
};

/** The line the process block shows while a memory is saved. */
export const memoryLine = (topic: string): string => `Updating memory… ${topic}`;

export const TOPIC_OWN_EDITS = 'your own edits';
export const TOPIC_GAME_LOOK = 'your game graphics taste';
export const TOPIC_GAME = 'your game taste';
export const TOPIC_APP = 'your app style';
export const TOPIC_WORDING = 'your wording';

const OWN_EDITS = /\b(my (exact |own )?(design|edit|edits|work|version|file|code)|use my|keep my|don'?t (change|touch|overwrite|replace) my|do not (change|touch|overwrite|replace) my|exact design)\b/i;
const GAME_THING = /\b(game|games|gameplay|gaming|graphics|pixel art|pixelated|blocky|voxel|sprites?|levels?|arcade|player|character art|art style)\b/i;
const LOOK_WORDS = /\b(graphics|look|looks|style|colou?rs?|blocky|green|pixel|smooth|round(?:ed)?|gradient|dark|neon|glow|grid|shadows?|visuals?|art)\b/i;
const APP_WORDS = /\b(app|ui|ux|button|buttons|screen|design|layout|font|fonts|glass|corner|rounded|logo|theme|dark mode|menu|sidebar|page|interface|animation|icon|icons)\b/i;
const WORDING_WORDS = /\b(wording|tone|voice|words|phrasing|language|reply|answers? style|shorter|longer|concise|brevity|brief|emoji|formal|casual|sentences?)\b/i;
const PREFERENCE_WORDS = /\b(not|no|never|always|don'?t|do not|dislike|hate|like|love|prefer|want|avoid|use|keep|make|instead|round|rounded|exact|less|more|stop|should|style|design)\b/i;

/** The topic label for a lasting preference, or null when the text is not about one. */
export function classifyTopic(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  if (OWN_EDITS.test(value)) return TOPIC_OWN_EDITS;
  if (GAME_THING.test(value)) return LOOK_WORDS.test(value) ? TOPIC_GAME_LOOK : TOPIC_GAME;
  if (WORDING_WORDS.test(value)) return TOPIC_WORDING;
  if (APP_WORDS.test(value)) return TOPIC_APP;
  // A visual taste word on its own ("not blocky", "not all green") is about a game or app look.
  if (/\b(blocky|pixel art|voxel|all green|all-green)\b/i.test(value)) return TOPIC_GAME_LOOK;
  return null;
}

/** True when the text talks about one answer, one file, one line or a mistake, not a lasting taste. */
export function isOneOff(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  if (/\b(this|that|the) (answer|reply|response|code|snippet|output|file|page|paragraph|sentence|line|number|date|name|link|source|chart|table)\b/i.test(value)) return true;
  if (/\b(line \d+|typo|syntax error|spelling|wrong (date|number|year|name|price|time|link|url|source|fact)|outdated|incorrect|missed the|forgot the)\b/i.test(value)) return true;
  if (/^(you (forgot|missed|made|didn'?t|should)|why did you|that'?s wrong|this is wrong|it'?s wrong|wrong)\b/i.test(value)) return true;
  return false;
}

function tidy(text: string): string {
  return text.replace(/[.!]+$/g, '').replace(/\s+/g, ' ').trim();
}

function sentence(raw: string, verdict: 'like' | 'dislike' | null): string {
  let text = tidy(raw);
  if (!text) return '';
  text = text.replace(/^(?:no+|nope|well|actually|please|ok|okay)[,\s]+/i, '');
  const I = /^i\s+(like|love|prefer|want|hate|dislike|don'?t like|do not like|don'?t want|do not want)\s+(.+)$/i.exec(text);
  if (I) {
    const verb = I[1]!.toLowerCase();
    const rest = I[2]!.trim();
    const good = verb === 'like' || verb === 'love' || verb === 'prefer' || verb === 'want';
    const word = good ? (verb === 'love' ? 'loves' : verb === 'prefer' ? 'prefers' : 'likes') : (verb === 'hate' ? 'hates' : 'does not like');
    return `Dasgar ${word} ${rest}.`;
  }
  if (/^(?:not|never|avoid|no more|don'?t|do not|stop)\b/i.test(text)) {
    const parts = text.split(/,|\band\b/i).map(part => part.trim().replace(/^(?:not|never|avoid|no more|don'?t use|do not use|don'?t|do not|stop doing|stop)\s+/i, '')).filter(Boolean);
    const joined = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}` : (parts[0] || '');
    if (joined) return `Dasgar does not want ${joined}.`;
  }
  if (/^(?:use|keep|always|make|give|put|stick with|choose)\b/i.test(text)) {
    return `Dasgar wants you to ${text}.`;
  }
  if (verdict === 'like') return `Dasgar likes ${text}.`;
  if (verdict === 'dislike') return `Dasgar does not like ${text}.`;
  return `Dasgar prefers ${text}.`;
}

function cap(value: string): string {
  const out = value[0]!.toUpperCase() + value.slice(1);
  return out.length > 190 ? `${out.slice(0, 187).trimEnd()}…` : out;
}

/**
 * A like or dislike with feedback. A lasting preference needs at least a few
 * words of feedback that name a taste; a bare thumb, a question or a note
 * about one answer gives no memory.
 */
export function memoryFromFeedback(input: { verdict: 'like' | 'dislike'; feedback?: string; kind?: string }): MemoryDraft | null {
  const raw = (input.feedback || '').trim().slice(0, 400);
  if (raw.length < 3) return null;
  if (/\?\s*$/.test(raw)) return null;
  if (isOneOff(raw)) return null;
  const topic = classifyTopic(raw);
  if (!topic) return null;
  if (topic !== TOPIC_OWN_EDITS && !PREFERENCE_WORDS.test(raw)) return null;
  let text: string;
  if (topic === TOPIC_OWN_EDITS) {
    text = "Never overwrite or change Dasgar's own design, files or edits; follow his exact current request.";
  } else {
    text = cap(sentence(raw, input.verdict));
  }
  if (!text) return null;
  const source: MemorySource = input.verdict === 'like' ? 'like' : input.verdict === 'dislike' ? 'dislike' : 'feedback';
  return { topic, text, source: input.kind === 'feedback' ? 'feedback' : source };
}

/**
 * A clear correction in a later message ("not blocky, not all green",
 * "I said round buttons", "use my exact design"). A normal question, a new
 * task or a note about one file or line gives no memory.
 */
export function memoryFromCorrection(text: string): MemoryDraft | null {
  const raw = text.trim();
  if (!raw || raw.length > 500) return null;
  const mentionsSaid = /\bi (said|told you|meant|asked for)\b/i.test(raw);
  if (/\?\s*$/.test(raw) && !mentionsSaid) return null;
  const cue = /\b(not|no+|nope|don'?t|do not|never|stop|instead|i said|i told you|i meant|use my|exact|wrong|fix it|change it|change them)\b/i.test(raw);
  if (!cue) return null;
  const topic = classifyTopic(raw);
  if (!topic) return null;
  if (topic !== TOPIC_OWN_EDITS && isOneOff(raw)) return null;
  if (topic === TOPIC_OWN_EDITS) {
    return { topic, text: "Never overwrite or change Dasgar's own design, files or edits; follow his exact current request.", source: 'correction' };
  }
  const said = /\b(?:i (?:said|told you|meant)|i asked for)\b[:\s,]*(.+)$/i.exec(raw);
  let core = (said ? said[1]! : raw).trim().replace(/^(?:no+|nope|actually|instead|please|ok|okay)[,\s]+/i, '');
  core = core.replace(/^(?:it'?s|that'?s|they'?re|these are|it is|that is)\s+/i, '').trim();
  if (!core) return null;
  let out: string;
  if (/\bnot\b|^(?:never|avoid|no more|don'?t|do not|stop)\b/i.test(core)) {
    const parts = core.split(/,|\band\b/i).map(part => part.trim().replace(/^(?:not|no|never|don'?t|do not|stop)\s+/i, '')).filter(Boolean);
    if (!parts.length) return null;
    out = `Dasgar does not want ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}` : parts[0]}.`;
  } else if (/^(?:use|keep|always|make|give|put|stick with|choose)\b/i.test(core)) {
    out = `Dasgar wants you to ${core}.`;
  } else {
    out = `Dasgar prefers ${core}.`;
  }
  return { topic, text: cap(out), source: 'correction' };
}

/** The block of guidance for the model. Empty when there are no memories yet. */
export function memoryGuidance(memories: MemoryView[]): string {
  if (!memories.length) return '';
  return [
    'What you remember about Dasgar from earlier chats (guidance only):',
    ...memories.map(memory => `- ${memory.text} (topic: ${memory.topic})`),
    "Use a memory only when it helps the current request. The current request ALWAYS wins: if a memory disagrees with what Dasgar asks now, do what he asks now, even when it looks like a memory. Never overwrite, replace or undo Dasgar's own design, files or edits. If the request has two likely readings and you are not sure which one he wants, do not choose silently: offer two short options (A and B) and ask him to pick.",
  ].join('\n');
}
