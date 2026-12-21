import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { CITIES } from '../config.js';
import { dbGet, dbRun } from '../db/database.js';
import { extractBearerToken, hashPassword, signToken, verifyPassword, verifyToken } from '../lib/auth.js';
import { normalizeAllergens } from '../lib/guardrails.js';
import { DietSchema, type UserProfile } from '../lib/types.js';
import { getUserById, rowToUser } from '../mcp/tools.js';

export interface AuthedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req.headers.authorization) || (typeof req.query.token === 'string' ? req.query.token : null);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const decoded = verifyToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  const user = getUserById(decoded.sub);
  if (!user) {
    res.status(401).json({ error: 'User not found' });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}

export const authRouter = Router();

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
  name: z.string().min(1).max(80),
  address: z.string().min(2).max(200).default('MG Road'),
  city: z.string().default('Bengaluru'),
  diet: DietSchema.default('veg'),
  allergens: z.array(z.string()).default([]),
  budget: z.number().positive().max(50000).default(500),
});

authRouter.post('/auth/signup', (req, res) => {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid signup payload', details: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  const email = data.email.toLowerCase();
  const existing = dbGet('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }
  const cityInfo = CITIES[data.city] || CITIES.Bengaluru;
  const id = `user_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const allergens = normalizeAllergens(data.allergens);

  dbRun(
    `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [id, email, hashPassword(data.password), data.name, data.address, cityInfo.name, cityInfo.lat, cityInfo.lng, data.diet, JSON.stringify(allergens), data.budget, now]
  );

  const user = getUserById(id)!;
  const token = signToken(id, email, false);
  res.status(201).json({ token, user });
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/auth/login', (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid email or password format' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const row = dbGet('SELECT * FROM users WHERE email = ?', [email]);
  if (!row || !verifyPassword(parsed.data.password, String(row.password_hash))) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  const user = rowToUser(row);
  const token = signToken(user.id, user.email, user.isEval);
  res.json({ token, user });
});

authRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

const UpdateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(2).max(200).optional(),
  city: z.string().optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().max(50000).optional(),
});

authRouter.put('/auth/profile', requireAuth, (req: AuthedRequest, res) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
    return;
  }
  const u = req.user!;
  const d = parsed.data;
  const cityName = d.city && CITIES[d.city] ? CITIES[d.city].name : u.city;
  const cityInfo = CITIES[cityName] || CITIES.Bengaluru;
  const allergens = d.allergens ? normalizeAllergens(d.allergens) : u.allergens;

  dbRun(
    `UPDATE users SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ? WHERE id = ?`,
    [d.name ?? u.name, d.address ?? u.address, cityName, cityInfo.lat, cityInfo.lng, d.diet ?? u.diet, JSON.stringify(allergens), d.budget ?? u.budget, u.id]
  );

  res.json({ user: getUserById(u.id) });
});

/**
 * REQUIRED CONTRACT FOR AUTOMATED TESTS:
 * POST /api/eval/token
 * Body: {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh user with that profile and returns {"token": "..."} usable as the MCP bearer token.
 */
const EvalTokenSchema = z.object({
  diet: DietSchema.default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().max(50000).default(500),
  name: z.string().optional(),
  address: z.string().optional(),
});

authRouter.post('/eval/token', (req, res) => {
  const parsed = EvalTokenSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid eval profile payload', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  // Case-insensitive city lookup with graceful fallback to Bengaluru
  const matchedCityKey = Object.keys(CITIES).find((k) => k.toLowerCase() === d.city.trim().toLowerCase()) || 'Bengaluru';
  const cityInfo = CITIES[matchedCityKey];

  const id = `eval_${crypto.randomUUID().slice(0, 12)}`;
  const email = `${id}@eval.twiggy.local`;
  const allergens = normalizeAllergens(d.allergens);
  const now = new Date().toISOString();

  dbRun(
    `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      id,
      email,
      hashPassword(crypto.randomBytes(16).toString('hex')),
      d.name || `Eval User (${d.diet})`,
      d.address || cityInfo.defaultArea,
      cityInfo.name,
      cityInfo.lat,
      cityInfo.lng,
      d.diet,
      JSON.stringify(allergens),
      d.budget,
      now,
    ]
  );

  const token = signToken(id, email, true, 60 * 60 * 24);
  const user = getUserById(id)!;
  res.status(201).json({ token, user });
});
