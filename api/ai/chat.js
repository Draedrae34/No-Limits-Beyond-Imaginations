import { verifyAdmin } from '../../src/utils/auth.js';
import { auditLog } from '../../src/utils/audit.js';
import { allowRequest } from '../../src/utils/rate_limiter.js';
import { getLilMysticSystemPrompt, buildLilMysticCreativeReply } from '../../src/lil-mystic-persona.js';

// Lil Mystic's brain is LOCAL: an Ollama-compatible endpoint on the owner's
// own computer. No API key anywhere in this path — a local Ollama needs
// none. The workshop server must run on the same machine as Ollama for the
// default localhost URL to work: a Vercel-hosted workshop cannot reach a
// model on a home computer, so run the workshop locally (vercel dev / node)
// when using the local brain.
const LIL_MYSTIC_BASE_URL = (process.env.LIL_MYSTIC_BASE_URL || 'http://localhost:11434/v1').replace(/\/$/, '');
const LIL_MYSTIC_MODEL = process.env.LIL_MYSTIC_MODEL || 'qwen2.5:7b';

export default async function handler(req, res) {
  try {
    if (!(await verifyAdmin(req))) {
      // 401 (not 403) so the workshop client redirects to the login page,
      // matching /api/agent's behaviour for an expired session.
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

    const body = req.body || {};
    const messages = body.messages || (body.message ? [{ role: 'user', content: String(body.message) }] : []);
    // Lil Mystic always answers in persona: prepend her system prompt unless
    // the caller already supplied one. The canned fallback below only sees
    // the user/assistant turns — the system prompt's own keywords (video,
    // code, beats...) would otherwise hijack its keyword matching.
    if (!messages.some((m) => m?.role === 'system')) {
      messages.unshift({ role: 'system', content: getLilMysticSystemPrompt() });
    }
    const conversationText = messages
      .filter((m) => m?.role !== 'system')
      .map((m) => m.content)
      .join('\n');
    // Rate limiting by IP (admin access still limited)
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const rlKey = `ai:chat:${ip}`;
    const rl = allowRequest(rlKey);
    if (!rl.allowed) {
      await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.chat.rate_limited', { remaining: rl.remaining }).catch(()=>{});
      return res.status(429).json({ success: false, error: 'Rate limit exceeded. Try again later.' });
    }
    await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.chat.request', { messageSize: String(messages.map(m=>m.content).join('\n').length) }).catch(()=>{});

    // Local brain first; the canned persona reply is the last resort when
    // the local endpoint is down or returns nothing usable.
    let reply = null;
    let brain = 'local';
    try {
      const response = await fetch(`${LIL_MYSTIC_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: LIL_MYSTIC_MODEL,
          messages: messages,
          max_tokens: 512,
          temperature: 0.9,
        }),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`Local model HTTP ${response.status}: ${text.slice(0, 200)}`);
      }
      const data = await response.json();
      reply = data?.choices?.[0]?.message?.content || null;
    } catch (err) {
      console.error('Local model error:', err?.message || err);
    }

    if (!reply) {
      brain = 'fallback';
      reply = buildLilMysticCreativeReply(conversationText);
    }
    await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.chat.reply', { replyLength: String((reply||'').length), brain }).catch(()=>{});
    return res.status(200).json({ success: true, reply, brain });
  } catch (err) {
    console.error('AI chat handler error:', err);
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
}
