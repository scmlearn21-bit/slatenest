// Slatenest AI math reader — Supabase Edge Function
// Takes a PNG of handwriting (plus an optional handwriting reference sheet) and returns LaTeX.
// mode: 'solve' instead returns step-by-step working: { problem, steps: [{ title, math, why }], answer }
//
// Secrets (Supabase dashboard → Edge Functions → Secrets), set ONE of:
//   GEMINI_API_KEY     — free tier at https://aistudio.google.com/apikey
//   ANTHROPIC_API_KEY  — https://console.anthropic.com
// Optional: GEMINI_MODEL (default gemini-3.5-flash-lite — fast), ANTHROPIC_MODEL (default claude-haiku-5-5)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PROMPT =
  'Transcribe the handwritten math in the LAST image into LaTeX. ' +
  'Reply with ONLY the LaTeX — no $ signs, no code fences, no explanation. ' +
  'Use \\frac, \\sqrt, ^{}, _{} etc. If there are multiple lines, join them with \\\\. ' +
  'If part of it is words, wrap them in \\text{}.';

const AUTO_EXTRA =
  'First decide what it is. MATH (an equation, expression, number, or even a single variable like x): reply with the LaTeX. ' +
  'Ordinary handwritten WORDS or sentences that are not math: reply with TEXT: followed by the exact words (fix nothing, keep line breaks as \\n). ' +
  'A drawing, diagram, shape, sketch, arrow or doodle: reply with exactly NONE.';

const LESSON_PROMPT =
  'You are a friendly teacher looking at a student\'s whiteboard (image below, plus any typed math listed after it). ' +
  'Work out the topic and help them learn it. Reply with ONLY JSON in this shape: ' +
  '{"topic":"<2-5 words>","summary":["<3-5 short bullet points that explain the key ideas, may use $...$ for math>"],' +
  '"examples":[{"title":"<short>","math":"<LaTeX, no $>","why":"<one sentence>"}],' +
  '"practice":[{"question":"<the question, may use $...$>","math":"<the problem as LaTeX if it is math, else empty>","answer":"<final answer, LaTeX or short words>"}]}. ' +
  'Give 2-3 examples and 3-4 practice problems that get a little harder each time. Match the level of what is on the board. ' +
  'If the board is empty or has nothing to teach, reply {"error":"Write or draw something first"}.';

const REF_NOTE =
  'The FIRST image is a reference sheet of this person\'s handwriting: each box has the typed character ' +
  'in its top-left corner and the person\'s handwritten version of it. Use it to read their handwriting.';

type Img = { b64: string; mime: string };
type Opts = { json?: boolean; maxTokens?: number; think?: string };

const SOLVE_PROMPT =
  'You are a patient math tutor. Solve the math problem ' +
  '(given as LaTeX below, or handwritten in the LAST image). Show the working the way a good teacher writes it on a board: ' +
  'small, clear steps, each one doing ONE thing. Reply with ONLY JSON in this shape: ' +
  '{"problem":"<the problem in LaTeX>","steps":[{"title":"<3-6 word name of the move, e.g. Subtract 3 from both sides>",' +
  '"math":"<the result of this step in LaTeX, no $ signs>","why":"<one short sentence explaining why, plain words, may use $...$ for tiny math>"}],' +
  '"answer":"<final answer in LaTeX>"}. Use 2 to 10 steps. If it is not something to solve (just an expression), simplify or evaluate it instead. ' +
  'If there is no math at all, reply {"error":"No math problem found"}.';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function clean(latex: string) {
  return latex
    .trim()
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```$/, '')
    .replace(/^\$+|\$+$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .trim();
}

function parseDataUrl(s: unknown): Img | null {
  if (typeof s !== 'string') return null;
  const m = s.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/);
  return m ? { mime: m[1], b64: m[2] } : null;
}

// If a model is overloaded ("high demand"), fall back to the next one
const GEMINI_MODELS = [
  Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withGemini(images: Img[], key: string, prompt: string, opts: Opts = {}) {
  let lastErr: Error | null = null;
  for (const model of [...new Set(GEMINI_MODELS)]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await geminiOnce(model, images, key, prompt, opts);
      } catch (e) {
        lastErr = e as Error;
        const busy = (e as { status?: number }).status;
        if (busy !== 429 && busy !== 503 && busy !== 500) throw e; // real error: stop
        if (attempt === 0) await sleep(400);
      }
    }
  }
  throw lastErr || new Error('Gemini is busy, try again in a moment');
}

async function geminiOnce(model: string, images: Img[], key: string, prompt: string, opts: Opts = {}) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{
          parts: [
            ...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.b64 } })),
            { text: prompt },
          ],
        }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: opts.maxTokens || 400,
          // reading handwriting doesn't need deep "thinking" — this is what makes it fast
          thinkingConfig: { thinkingLevel: opts.think || 'MINIMAL' },
          ...(opts.json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini error ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data?.candidates?.[0]?.content?.parts
    ?.filter((p: { thought?: boolean }) => !p.thought)
    .map((p: { text?: string }) => p.text || '')
    .join('') || '';
}

async function withClaude(images: Img[], key: string, prompt: string, opts: Opts = {}) {
  const model = Deno.env.get('ANTHROPIC_MODEL') || 'claude-haiku-5-5';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      max_tokens: opts.maxTokens || 400,
      messages: [{
        role: 'user',
        content: [
          ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.b64 } })),
          { type: 'text', text: prompt },
        ],
      }],
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Claude error ${res.status}`);
  return data?.content?.map((c: { text?: string }) => c.text || '').join('') || '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  try {
    const { image, mode, reference, latex: givenLatex } = await req.json();
    if (mode === 'solve') return await solve(image, givenLatex);
    if (mode === 'lesson') return await lesson(image, givenLatex);
    const main = parseDataUrl(image);
    if (!main) return json({ error: 'Send { image: "data:image/png;base64,..." }' }, 400);
    if (main.b64.length > 4_000_000) return json({ error: 'Image too big' }, 413);
    const ref = parseDataUrl(reference);
    const images = ref && ref.b64.length < 2_000_000 ? [ref, main] : [main];

    let prompt = PROMPT;
    if (mode === 'auto') prompt += ' ' + AUTO_EXTRA;
    if (images.length > 1) prompt = REF_NOTE + ' ' + prompt;

    const gemini = Deno.env.get('GEMINI_API_KEY');
    const claude = Deno.env.get('ANTHROPIC_API_KEY');
    let raw = '';
    if (gemini) raw = await withGemini(images, gemini, prompt);
    else if (claude) raw = await withClaude(images, claude, prompt);
    else return json({ error: 'No AI key set on the server' }, 500);

    const latex = clean(raw);
    if (!latex) return json({ error: 'Couldn’t read any math' }, 422);
    return json({ latex });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

async function solve(image: unknown, latex: unknown) {
  const img = parseDataUrl(image);
  const tex = typeof latex === 'string' ? latex.slice(0, 2000) : '';
  if (!img && !tex) return json({ error: 'Send { mode: "solve", latex } or an image' }, 400);
  if (img && img.b64.length > 4_000_000) return json({ error: 'Image too big' }, 413);
  const prompt = SOLVE_PROMPT + (tex ? '\n\nProblem (LaTeX): ' + tex : '');
  const images = img && !tex ? [img] : [];
  const opts: Opts = { json: true, maxTokens: 4000, think: 'LOW' };
  const gemini = Deno.env.get('GEMINI_API_KEY');
  const claude = Deno.env.get('ANTHROPIC_API_KEY');
  let raw = '';
  if (gemini) raw = await withGemini(images, gemini, prompt, opts);
  else if (claude) raw = await withClaude(images, claude, prompt, opts);
  else return json({ error: 'No AI key set on the server' }, 500);
  const m = raw.match(/\{[\s\S]*\}/);
  let out: { problem?: string; steps?: { title?: string; math?: string; why?: string }[]; answer?: string; error?: string } = {};
  try { out = JSON.parse(m ? m[0] : raw); } catch { return json({ error: 'Couldn’t work that one out, try again' }, 502); }
  if (out.error) return json({ error: out.error }, 422);
  const steps = (out.steps || []).slice(0, 14).map((st) => ({
    title: String(st.title || '').slice(0, 120), math: clean(String(st.math || '')), why: String(st.why || '').slice(0, 400),
  }));
  if (!steps.length) return json({ error: 'Couldn’t work that one out, try again' }, 422);
  return json({ problem: clean(String(out.problem || tex)), steps, answer: clean(String(out.answer || '')) });
}

async function lesson(image: unknown, latex: unknown) {
  const img = parseDataUrl(image);
  const tex = typeof latex === 'string' ? latex.slice(0, 3000) : '';
  if (!img && !tex) return json({ error: 'Write or draw something first' }, 400);
  if (img && img.b64.length > 4_000_000) return json({ error: 'Board too big' }, 413);
  const prompt = LESSON_PROMPT + (tex ? '\n\nTyped math on the board: ' + tex : '');
  const opts: Opts = { json: true, maxTokens: 4000, think: 'LOW' };
  const gemini = Deno.env.get('GEMINI_API_KEY');
  const claude = Deno.env.get('ANTHROPIC_API_KEY');
  let raw = '';
  const images = img ? [img] : [];
  if (gemini) raw = await withGemini(images, gemini, prompt, opts);
  else if (claude) raw = await withClaude(images, claude, prompt, opts);
  else return json({ error: 'No AI key set on the server' }, 500);
  const m = raw.match(/\{[\s\S]*\}/);
  let out: Record<string, unknown> = {};
  try { out = JSON.parse(m ? m[0] : raw); } catch { return json({ error: 'Couldn’t figure out the topic, try again' }, 502); }
  if (out.error) return json({ error: String(out.error) }, 422);
  const arr = (x: unknown) => (Array.isArray(x) ? x : []);
  return json({
    lesson: true,
    topic: String(out.topic || 'Your board').slice(0, 60),
    summary: arr(out.summary).slice(0, 6).map((x) => String(x).slice(0, 300)),
    examples: arr(out.examples).slice(0, 4).map((e: any) => ({ title: String(e?.title || '').slice(0, 100), math: clean(String(e?.math || '')), why: String(e?.why || '').slice(0, 300) })),
    practice: arr(out.practice).slice(0, 5).map((q: any) => ({ question: String(q?.question || '').slice(0, 400), math: clean(String(q?.math || '')), answer: clean(String(q?.answer || '')) })),
  });
}
