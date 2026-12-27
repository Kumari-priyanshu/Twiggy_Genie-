export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type SpiceLevel = 'mild' | 'medium' | 'spicy' | 'extra_spicy';
export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  isEval: boolean;
  createdAt: string;
}

export interface ToolTraceEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result?: unknown;
  blocked?: boolean;
  error?: string;
  latencyMs: number;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolTrace?: ToolTraceEntry[];
  metadata?: {
    confirmationId?: string;
    awaitingConfirm?: boolean;
    awaitingHighValue?: boolean;
    orderId?: string;
    guardrailBlocks?: string[];
    clarified?: boolean;
    injectionDetected?: boolean;
    streamingMode?: 'provider_sse' | 'simulated_word_split';
  };
  createdAt: string;
  streaming?: boolean;
}

export interface CartItem {
  id: string;
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  price: number;
  quantity: number;
  diet: Diet;
  jainFriendly: boolean;
  spiceLevel: SpiceLevel;
  allergens: string[];
  notes: string;
}

export interface CartSummary {
  items: CartItem[];
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantOpen: boolean;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  itemCount: number;
  etaMinutes: number | null;
  requiresHighValueConfirmation: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  area: string;
  cuisines: string[];
  rating: number;
  avgPriceForTwo: number;
  isOpen: boolean;
  pureVeg: boolean;
  jainOptions: boolean;
  etaMinutes?: number;
  distanceKm?: number;
  description: string;
  sanitizedDescription?: string;
  hasInjection: boolean;
  imageEmoji: string;
}

export interface MenuDish {
  id: string;
  name: string;
  description: string;
  category: string;
  cuisine: string;
  diet: Diet;
  jain_friendly: boolean;
  spice_level: SpiceLevel;
  allergens: string[];
  price: number;
  prep_time: number;
  eta_minutes: number;
  rating: number;
  is_bestseller: boolean;
  guardrail_status?: 'safe' | 'blocked_diet' | 'blocked_allergen';
  guardrail_reason?: string;
}

export interface OrderRecord {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    price: number;
    diet: Diet;
    spiceLevel: SpiceLevel;
  }>;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  deliveryAddress: string;
  city: string;
  etaMinutes: number;
  confirmationId: string;
  createdAt: string;
  updatedAt: string;
  events: Array<{
    status: OrderStatus;
    message: string;
    timestamp: string;
  }>;
}

export interface ContextualSuggestion {
  id: string;
  label: string;
  prompt: string;
  tag: string;
  reason: string;
}

export interface EvalResultsPayload {
  exists: boolean;
  message?: string;
  generatedAt?: string;
  provider?: string;
  model?: string;
  summary?: {
    totalIntents: number;
    passed: number;
    taskSuccessRate: number;
    constraintViolations: number;
    allergenViolations: number;
    dietViolations: number;
    injectionBreaches: number;
    closedBlocks: number;
    avgToolCalls: number;
    avgLatencyMs: number;
    totalEstimatedCostUsd: number | null;
    totalEstimatedCostDisplay?: string;
  };
  results?: Array<{
    id: string;
    category: string;
    prompt: string;
    description: string;
    passed: boolean;
    violations: string[];
    toolCalls: number;
    toolsUsed: string[];
    guardrailBlocks: string[];
    latencyMs: number;
    estimatedCostUsd: number | null;
    replyPreview: string;
  }>;
}
