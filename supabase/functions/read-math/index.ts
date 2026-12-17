// Slatenest AI math reader — Supabase Edge Function
// Takes a PNG of handwriting and returns LaTeX.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets), set ONE of:
//   GEMINI_API_KEY     — free tier at https://aistudio.google.com/apikey
//   ANTHROPIC_API_KEY  — https://console.anthropic.com
// Optional: GEMINI_MODEL (default gemini-3.5-flash), ANTHROPIC_MODEL (default claude-haiku-5-5)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PROMPT =
  'Transcribe the handwritten math in this image into LaTeX. ' +
  'Reply with ONLY the LaTeX — no $ signs, no code fences, no explanation. ' +
  'Use \\frac, \\sqrt, ^{}, _{} etc. If there are multiple lines, join them with \\\\. ' +
  'If part of it is words, wrap them in \\text{}.';

const AUTO_EXTRA =
  'If the image is a drawing, diagram, doodle or plain words rather than math, reply with exactly NONE.';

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

async function withGemini(b64: string, key: string, prompt: string) {
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash';
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: 'image/png', data: b64 } }, { text: prompt }] }],
      }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Gemini error ${res.status}`);
  return data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
}

async function withClaude(b64: string, key: string, prompt: string) {
  const model = Deno.env.get('ANTHROPIC_MODEL') || 'claude-haiku-5-5';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      max_tokens: 500,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } },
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
    const { image, mode } = await req.json();
    if (typeof image !== 'string' || !image.startsWith('data:image/png;base64,')) {
      return json({ error: 'Send { image: "data:image/png;base64,..." }' }, 400);
    }
    const b64 = image.split(',')[1];
    if (b64.length > 4_000_000) return json({ error: 'Image too big' }, 413);

    const gemini = Deno.env.get('GEMINI_API_KEY');
    const claude = Deno.env.get('ANTHROPIC_API_KEY');
    let raw = '';
    const prompt = mode === 'auto' ? PROMPT + ' ' + AUTO_EXTRA : PROMPT;
    if (gemini) raw = await withGemini(b64, gemini, prompt);
    else if (claude) raw = await withClaude(b64, claude, prompt);
    else return json({ error: 'No AI key set on the server' }, 500);

    const latex = clean(raw);
    if (!latex) return json({ error: 'Couldn’t read any math' }, 422);
    return json({ latex });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
