/**
 * Test helper: Zen now calls only GNX Smith (OpenAI-style /v1/chat/completions).
 * The older tests use fake Gemini fetchers that answer Gemini SSE. This shim
 * stands in for the Smith server, turns each Smith call into the same Gemini
 * call the fakes understand, and turns the reply back into Smith's format.
 */
export const FAKE_SMITH_URL = 'https://smith.test';

export function smithShim(fake: typeof fetch, base = FAKE_SMITH_URL): typeof fetch {
  return (async (input: any, init?: any) => {
    const url = String(input);
    if (!url.startsWith(base)) return fake(input, init);
    const body = JSON.parse(String(init?.body ?? '{}'));
    const msgs: Array<{ role: string; content: string }> = Array.isArray(body.messages) ? body.messages : [];
    const system = msgs.filter(m => m.role === 'system').map(m => m.content).join('\n');
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    for (const m of msgs) {
      if (m.role === 'system') continue;
      const text = typeof m.content === 'string' ? m.content : '';
      if (!text.trim()) continue;
      const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts.push({ text });
      else contents.push({ role, parts: [{ text }] });
    }
    const gemUrl = body.stream
      ? 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse&key=test-key'
      : 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=test-key';
    const gem = await fake(gemUrl, {
      ...init,
      method: 'POST',
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents }),
    });
    if (!gem.ok || !gem.body) {
      const raw = await gem.text().catch(() => '');
      return new Response(raw, { status: gem.status, headers: { 'content-type': 'application/json' } });
    }
    const readEvents = (line: string): { text: string; finish: string } => {
      let text = '';
      let finish = '';
      if (!line.startsWith('data:')) return { text, finish };
      let ev: any;
      try { ev = JSON.parse(line.slice(5).trim()); } catch { return { text, finish }; }
      const cand = ev?.candidates?.[0];
      if (cand?.finishReason) finish = String(cand.finishReason);
      for (const p of cand?.content?.parts ?? []) if (typeof p?.text === 'string' && !p.thought) text += p.text;
      return { text, finish };
    };
    if (!body.stream) {
      const raw = await gem.text();
      let text = '';
      for (const line of raw.split('\n')) text += readEvents(line).text;
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const reader = gem.body.getReader();
    let buffer = '';
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        while (true) {
          let chunk;
          try {
            chunk = await reader.read();
          } catch (err) {
            controller.error(err);
            return;
          }
          if (chunk.done) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
            return;
          }
          buffer += decoder.decode(chunk.value, { stream: true });
          const out: string[] = [];
          let index: number;
          while ((index = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, index).replace(/\r$/, '');
            buffer = buffer.slice(index + 1);
            const { text, finish } = readEvents(line);
            if (text) out.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`);
            if (finish === 'MAX_TOKENS') out.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] })}\n\n`);
          }
          if (out.length) {
            controller.enqueue(encoder.encode(out.join('')));
            return;
          }
        }
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
}
