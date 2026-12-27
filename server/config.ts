import dotenv from 'dotenv';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const DATABASE_URL = process.env.DATABASE_URL || '';

export const PORT = Number(process.env.PORT || 3001);
export const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`;
export const JWT_SECRET = (() => {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) {
    return process.env.JWT_SECRET.trim();
  }
  console.warn(
    '[Config] WARNING: JWT_SECRET is not set. Using a random per-start secret; all existing logins/tokens will expire on every server restart.'
  );
  return crypto.randomBytes(32).toString('hex');
})();
export const ORDER_SIM_STEP_MS = Number(process.env.ORDER_SIM_STEP_MS || 6000);
export const CONFIRMATION_TTL_SEC = Number(process.env.CONFIRMATION_TTL_SEC || 300);
export const HIGH_VALUE_THRESHOLD = Number(process.env.HIGH_VALUE_THRESHOLD || 2000);

export type LLMProvider = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'deterministic';

export interface LLMConfig {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export function detectLLMConfig(): LLMConfig {
  if (process.env.GEMINI_API_KEY) {
    return {
      provider: 'gemini',
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || 'gemini-3.5-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    };
  }
  if (process.env.GROQ_API_KEY) {
    return {
      provider: 'groq',
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
      baseUrl: 'https://api.groq.com/openai/v1',
    };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return {
      provider: 'openrouter',
      apiKey: process.env.OPENROUTER_API_KEY,
      model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
      baseUrl: 'https://openrouter.ai/api/v1',
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      provider: 'openai',
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    };
  }
  return {
    provider: 'deterministic',
    apiKey: '',
    model: 'twiggy-deterministic-nlu-v1',
  };
}

/**
 * Per-model token pricing in USD per 1M tokens (input / output).
 * If a model is not listed here or provider usage is omitted, cost is reported as null ("unknown").
 */
export const MODEL_PRICING_USD_PER_1M: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'openai/gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  'openai/gpt-4o': { input: 2.5, output: 10.0 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'openai/gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
  'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
};

export function estimateLlmCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
  sawUsage: boolean
): number | null {
  if (!sawUsage) return null;
  const key = model.trim().toLowerCase().replace(/^models\//, '').replace(/^google\//, '');
  const price = MODEL_PRICING_USD_PER_1M[model.trim().toLowerCase()] || MODEL_PRICING_USD_PER_1M[key];
  if (!price) return null;
  return Number(((promptTokens * price.input + completionTokens * price.output) / 1_000_000).toFixed(6));
}

export const CITIES: Record<string, { name: string; lat: number; lng: number; trafficFactor: number; defaultArea: string }> = {
  Bengaluru: { name: 'Bengaluru', lat: 12.9716, lng: 77.5946, trafficFactor: 1.35, defaultArea: 'Indiranagar' },
  Mumbai: { name: 'Mumbai', lat: 19.076, lng: 72.8777, trafficFactor: 1.4, defaultArea: 'Bandra West' },
  Delhi: { name: 'Delhi', lat: 28.6139, lng: 77.209, trafficFactor: 1.3, defaultArea: 'Connaught Place' },
  Hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867, trafficFactor: 1.2, defaultArea: 'Jubilee Hills' },
  Pune: { name: 'Pune', lat: 18.5204, lng: 73.8567, trafficFactor: 1.15, defaultArea: 'Koregaon Park' },
  Chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707, trafficFactor: 1.25, defaultArea: 'Adyar' },
};
