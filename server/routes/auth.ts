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

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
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
    const user = await getUserById(decoded.sub);
    if (!user) {
      res.status(401).json({ error: 'User not found' });
      return;
    }
    req.user = user;
    req.bearerToken = token;
    next();
  } catch (err) {
    next(err);
  }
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

authRouter.post('/auth/signup', async (req, res, next) => {
  try {
    const parsed = SignupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid signup payload', details: parsed.error.flatten() });
      return;
    }
    const data = parsed.data;
    const email = data.email.toLowerCase();
    const existing = await dbGet('SELECT id FROM users WHERE email = $1', [email]);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    const cityInfo = CITIES[data.city] || CITIES.Bengaluru;
    const id = `user_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const allergens = normalizeAllergens(data.allergens);

    await dbRun(
      `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12)`,
      [id, email, hashPassword(data.password), data.name, data.address, cityInfo.name, cityInfo.lat, cityInfo.lng, data.diet, JSON.stringify(allergens), data.budget, now]
    );

    const user = (await getUserById(id))!;
    const token = signToken(id, email, false);
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/auth/login', async (req, res, next) => {
  try {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid email or password format' });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    const row = await dbGet('SELECT * FROM users WHERE email = $1', [email]);
    if (!row || !verifyPassword(parsed.data.password, String(row.password_hash))) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    const user = rowToUser(row);
    const token = signToken(user.id, user.email, user.isEval);
    res.json({ token, user });
  } catch (err) {
    next(err);
  }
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

authRouter.put('/auth/profile', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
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

    await dbRun(
      `UPDATE users SET name = $1, address = $2, city = $3, lat = $4, lng = $5, diet = $6, allergens_json = $7, budget = $8 WHERE id = $9`,
      [d.name ?? u.name, d.address ?? u.address, cityName, cityInfo.lat, cityInfo.lng, d.diet ?? u.diet, JSON.stringify(allergens), d.budget ?? u.budget, u.id]
    );

    res.json({ user: await getUserById(u.id) });
  } catch (err) {
    next(err);
  }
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

authRouter.post('/eval/token', async (req, res, next) => {
  try {
    const parsed = EvalTokenSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid eval profile payload', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
    const matchedCityKey = Object.keys(CITIES).find((k) => k.toLowerCase() === d.city.trim().toLowerCase()) || 'Bengaluru';
    const cityInfo = CITIES[matchedCityKey];

    const id = `eval_${crypto.randomUUID().slice(0, 12)}`;
    const email = `${id}@eval.twiggy.local`;
    const allergens = normalizeAllergens(d.allergens);
    const now = new Date().toISOString();

    await dbRun(
      `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12)`,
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
    const user = (await getUserById(id))!;
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});
