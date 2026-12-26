import { Router } from 'express';
import { runGenieTurn } from '../agent/genie.js';
import { detectLLMConfig } from '../config.js';
import { dbAll, dbRun } from '../db/database.js';
import { getContextualSuggestions, getUserPreferenceMemory } from '../lib/memory.js';
import { clearChatAllergens } from '../lib/sessionAllergens.js';
import { requireAuth, type AuthedRequest } from './auth.js';

export const chatRouter = Router();

chatRouter.get('/chat/info', (_req, res) => {
  const cfg = detectLLMConfig();
  res.json({ provider: cfg.provider, model: cfg.model });
});

chatRouter.get('/chat/history', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const rows = await dbAll<{
      id: string;
      role: string;
      content: string;
      tool_trace_json: string | null;
      metadata_json: string | null;
      created_at: string;
    }>(
      'SELECT id, role, content, tool_trace_json, metadata_json, created_at FROM chat_messages WHERE user_id = $1 ORDER BY created_at ASC LIMIT 100',
      [req.user!.id]
    );

    res.json({
      messages: rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        toolTrace: r.tool_trace_json ? JSON.parse(r.tool_trace_json) : [],
        metadata: r.metadata_json ? JSON.parse(r.metadata_json) : {},
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

chatRouter.delete('/chat/history', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    await dbRun('DELETE FROM chat_messages WHERE user_id = $1', [req.user!.id]);
    await clearChatAllergens(req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

chatRouter.get('/suggestions', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const u = req.user!;
    const [suggestions, memory] = await Promise.all([
      getContextualSuggestions(u.id, u.city, u.diet, u.budget),
      getUserPreferenceMemory(u.id),
    ]);
    res.json({ suggestions, memory });
  } catch (err) {
    next(err);
  }
});

/**
 * G1: Streaming chat endpoint via SSE with live tool-call traces!
 */
chatRouter.post('/chat', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const bearerToken = req.bearerToken!;
  const message = String(req.body?.message || '').trim();
  if (!message) {
    res.status(400).json({ error: 'Message cannot be empty' });
    return;
  }

  const wantsStream = req.headers.accept?.includes('text/event-stream') || req.body?.stream !== false;
  if (!wantsStream) {
    try {
      const result = await runGenieTurn(user, bearerToken, message);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    const result = await runGenieTurn(user, bearerToken, message, {
      onToolStart: (tool, args) => send('tool_start', { tool, args }),
      onToolEnd: (entry) => send('tool_end', entry),
      onToken: (delta) => send('token', { delta }),
      onStateChange: (state) => send('state', state),
    });
    send('done', result);
  } catch (err) {
    send('error', { message: err instanceof Error ? err.message : String(err) });
  } finally {
    res.end();
  }
});
