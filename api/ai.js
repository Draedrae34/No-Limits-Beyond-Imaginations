// api/ai.js — Lil Mystic brain router (Vercel Hobby consolidation).
//
// Merged from api/ai/chat.js (POST, JSON reply) and api/ai/stream.js
// (GET/POST, SSE tokens). Both stay verifyAdmin-gated and rate-limited.
// Lil Mystic's brain is LOCAL Ollama only — no OpenAI anywhere (see the
// comments in the handlers). Old URLs keep working via vercel.json
// rewrites: /api/ai/chat -> /api/ai?route=chat, /api/ai/stream ->
// /api/ai?route=stream.

import { verifyAdmin } from '../src/utils/auth.js';
import { auditLog } from '../src/utils/audit.js';
import { allowRequest } from '../src/utils/rate_limiter.js';
import { getLilMysticSystemPrompt, buildLilMysticCreativeReply } from '../src/lil-mystic-persona.js';

// ================= chat (was api/ai/chat.js) =================

// Lil Mystic's brain is LOCAL: an Ollama-compatible endpoint on the owner's
// own computer. No API key anywhere in this path — a local Ollama needs
// none. The workshop server must run on the same machine as Ollama for the
// default localhost URL to work: a Vercel-hosted workshop cannot reach a
// model on a home computer, so run the workshop locally (vercel dev / node)
// when using the local brain.
const LIL_MYSTIC_BASE_URL = (process.env.LIL_MYSTIC_BASE_URL || 'http://localhost:11434/v1').replace(/\/$/, '');
const LIL_MYSTIC_MODEL = process.env.LIL_MYSTIC_MODEL || 'qwen2.5:7b';
async function chatHandler(req, res) {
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

// ================= stream (was api/ai/stream.js) =================

// Lil Mystic's brain is LOCAL: an Ollama-compatible endpoint on the owner's
// own computer. No API key anywhere in this path — a local Ollama needs
// none. The workshop server must run on the same machine as Ollama for the
// default localhost URL to work: a Vercel-hosted workshop cannot reach a
// model on a home computer, so run the workshop locally (vercel dev / node)
// when using the local brain.

function sendSSE(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
}
async function streamHandler(req, res) {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).end();

    if (!(await verifyAdmin(req))) {
      // 401 (not 403) so the workshop client redirects to the login page,
      // matching /api/agent's behaviour for an expired session.
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    // Rate limiting by IP
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const rlKey = `ai:stream:${ip}`;
    const rlCheck = allowRequest(rlKey);
    if (!rlCheck.allowed) {
      // send SSE error and close
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      sendSSE(res, 'error', { error: 'Rate limit exceeded. Try again later.' });
      sendSSE(res, 'done', { success: false });
      await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.stream.rate_limited', { remaining: rlCheck.remaining }).catch(()=>{});
      return res.end();
    }
    await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.stream.request', { method: req.method }).catch(()=>{});
    // messages can be sent in POST body or as query param 'message'
    let messages = [];
    if (req.method === 'POST') {
      messages = req.body?.messages || (req.body?.message ? [{ role: 'user', content: String(req.body.message) }] : []);
    } else {
      const url = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
      const m = url.searchParams.get('message');
      if (m) messages = [{ role: 'user', content: m }];
    }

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

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    // Local brain streaming request (Ollama OpenAI-compatible endpoint).
    // If the local endpoint is down or errors, fall back to a single canned
    // persona reply instead of failing the stream.
    let localResp = null;
    try {
      localResp = await fetch(`${LIL_MYSTIC_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: LIL_MYSTIC_MODEL,
          messages,
          max_tokens: 800,
          temperature: 0.9,
          stream: true
        }),
      });
      if (!localResp.ok || !localResp.body) {
        const txt = await localResp.text().catch(() => '');
        console.error('Local model stream failed:', localResp.status, txt.slice(0, 200));
        await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.stream.error', { status: localResp.status, text: txt.slice(0, 200) }).catch(()=>{});
        localResp = null;
      }
    } catch (err) {
      console.error('Local model stream error:', err?.message || err);
      localResp = null;
    }

    if (!localResp) {
      const reply = buildLilMysticCreativeReply(conversationText);
      sendSSE(res, 'token', { token: reply });
      await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.stream.fallback', { replyLength: String((reply||'').length) }).catch(()=>{});
      sendSSE(res, 'done', { success: true, brain: 'fallback' });
      return res.end();
    }

    const reader = localResp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    // Read chunks from the local model and forward token deltas as SSE tokens
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Ollama streams with lines prefixed by 'data: ' (OpenAI-compatible)
      let lines = buffer.split(/\n/);
      buffer = lines.pop(); // incomplete last line

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.replace(/^data:\s*/, '');
        if (payload === '[DONE]') {
          sendSSE(res, 'done', { success: true, brain: 'local' });
          res.end();
          return;
        }
        try {
          const json = JSON.parse(payload);
          const delta = json.choices?.[0]?.delta?.content || '';
          if (delta) sendSSE(res, 'token', { token: delta });
          // function call handling or tool events could be sent as specific events here
        } catch (e) {
          // ignore parse errors
        }
      }
    }

    await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'ai.stream.done', {}).catch(()=>{});
    sendSSE(res, 'done', { success: true, brain: 'local' });
    return res.end();
  } catch (err) {
    console.error('AI stream handler error:', err);
    try { sendSSE(res, 'error', { error: String(err) }); } catch (e) {}
    try { sendSSE(res, 'done', { success: false }); } catch (e) {}
    try { res.end(); } catch (e) {}
  }
}

// --- Router ---
const ROUTES = {
  'chat': chatHandler,
  'stream': streamHandler,
};

export default async function handler(req, res) {
  const route = req.query?.route;
  const fn = ROUTES[route];
  if (!fn) {
    return res.status(404).json({ error: `Unknown ai route '${route || ''}'. Available: chat, stream` });
  }
  return fn(req, res);
}
