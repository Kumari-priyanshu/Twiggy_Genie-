import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { detectLLMConfig, PORT, ROOT_DIR } from './config.js';
import { loadDataset } from './db/loadDataset.js';
import { handleMcpRequest } from './mcp/server.js'; 
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { commerceRouter } from './routes/commerce.js';
import { evalsRouter } from './routes/evals.js';
import { groupRouter } from './routes/group.js';

export async function createApp() {
  await loadDataset(false);

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const llm = detectLLMConfig();
    res.json({
      ok: true,
      service: 'twiggy-genie',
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
    handleMcpRequest(req, res);
  });

  // Serve built React frontend in production
  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^\/(?!api|mcp).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isDirectRun = process.argv[1] && process.argv[1].includes('index.');
if (isDirectRun) {
  createApp()
    .then((app) => {
      const llm = detectLLMConfig();
      app.listen(PORT, () => {
        console.log(`\n🍛 Twiggy Genie server listening on http://localhost:${PORT}`);
        console.log(`   • Commerce API:  http://localhost:${PORT}/api`);
        console.log(`   • Eval Token:    POST http://localhost:${PORT}/api/eval/token`);
        console.log(`   • MCP Endpoint:  http://localhost:${PORT}/mcp (Streamable HTTP, Bearer Auth)`);
        console.log(`   • Agent Mode:    ${llm.provider} (${llm.model})\n`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
