import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { DATA_DIR, ROOT_DIR } from '../config.js';

export const evalsRouter = Router();

evalsRouter.get('/evals/results', (_req, res) => {
  const resultsPath = path.join(ROOT_DIR, 'evals', 'results.json');
  if (!fs.existsSync(resultsPath)) {
    res.json({ exists: false, message: 'No eval run found yet. Run `npm run eval` to generate results.' });
    return;
  }
  try {
    const data = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
    res.json({ exists: true, ...data });
  } catch (err) {
    res.status(500).json({ error: 'Failed to read eval results', message: String(err) });
  }
});

evalsRouter.get('/evals/intents', (_req, res) => {
  const intentsPath = path.join(DATA_DIR, 'intents.json');
  if (!fs.existsSync(intentsPath)) {
    res.json({ intents: [] });
    return;
  }
  const intents = JSON.parse(fs.readFileSync(intentsPath, 'utf8'));
  res.json({ count: intents.length, intents });
});
