import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { detectLLMConfig, PORT, ROOT_DIR } from './config.js';
import { checkDbHealth, closeDb } from './db/database.js';
import { loadDataset } from './db/loadDataset.js';
import { resumePendingOrderSimulations } from './lib/simulator.js';
import { handleMcpRequest } from './mcp/server.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { commerceRouter } from './routes/commerce.js';
import { evalsRouter } from './routes/evals.js';
import { groupRouter } from './routes/group.js';

export async function createApp() {
  await loadDataset(false);
  await resumePendingOrderSimulations();

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', async (_req, res) => {
    const llm = detectLLMConfig();
    const dbHealth = await checkDbHealth();
    if (!dbHealth.ok) {
      res.status(503).json({
        ok: false,
        service: 'twiggy-genie',
        database: 'postgresql',
        error: dbHealth.error || 'Database unavailable',
      });
      return;
    }
    res.json({
      ok: true,
      service: 'twiggy-genie',
      database: 'postgresql',
      mcpEndpoint: '/mcp',
      evalTokenEndpoint: '/api/eval/token',
      llmProvider: llm.provider,
      llmModel: llm.model,
    });
  });

  // Mount REST routes
  app.use('/api', authRouter);
  app.use('/api', commerceRouter);
  app.use('/api', chatRouter);
  app.use('/api', groupRouter);
  app.use('/api', evalsRouter);

  // Mount remote Streamable HTTP MCP server at /mcp (bearer token authenticated per user)
  app.all('/mcp', (req, res) => {
    void handleMcpRequest(req, res);
  });

  // Serve built React frontend in production
  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^\/(?!api|mcp).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Centralized error handler so async DB errors return structured JSON
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Server] Unhandled error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return app;
}

const isDirectRun = process.argv[1] && process.argv[1].includes('index.');
if (isDirectRun) {
  createApp()
    .then((app) => {
      const llm = detectLLMConfig();
      const server = app.listen(PORT, () => {
        console.log(`\n🍛 Twiggy Genie server listening on http://localhost:${PORT}`);
        console.log(`   • Database:      PostgreSQL (via DATABASE_URL)`);
        console.log(`   • Commerce API:  http://localhost:${PORT}/api`);
        console.log(`   • Eval Token:    POST http://localhost:${PORT}/api/eval/token`);
        console.log(`   • MCP Endpoint:  http://localhost:${PORT}/mcp (Streamable HTTP, Bearer Auth)`);
        console.log(`   • Agent Mode:    ${llm.provider} (${llm.model})\n`);
      });

      const shutdown = async (signal: string) => {
        console.log(`[Server] Received ${signal}, shutting down gracefully...`);
        server.close(async () => {
          await closeDb().catch(() => {});
          process.exit(0);
        });
      };
      process.on('SIGTERM', () => void shutdown('SIGTERM'));
      process.on('SIGINT', () => void shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
