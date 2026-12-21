import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { extractBearerToken, verifyToken } from '../lib/auth.js';
import type { UserProfile } from '../lib/types.js';
import {
  addToCart,
  cancelOrder,
  getMenu,
  getUserById,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from './tools.js';

function jsonResult(payload: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : { result: payload },
    isError,
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  // 1. search_restaurants
  server.tool(
    'search_restaurants',
    'Search Twiggy restaurants and matching dishes filtered automatically by the authenticated user diet and allergens.',
    {
      query: z.string().optional().describe('Keyword query (dish name, craving, restaurant, area)'),
      city: z.string().optional().describe('City name (defaults to user profile city)'),
      cuisine: z.string().optional().describe('Cuisine filter e.g. South Indian, North Indian, Biryani, Chinese, Pizza'),
      diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().describe('Stricter diet override'),
      max_price: z.number().positive().optional().describe('Max dish price in INR'),
      min_rating: z.number().min(1).max(5).optional().describe('Minimum restaurant rating'),
      max_eta: z.number().positive().optional().describe('Maximum delivery ETA in minutes (prep + travel)'),
      spice_level: z.enum(['mild', 'medium', 'spicy', 'extra_spicy']).optional().describe('Desired spice level'),
      exclude_allergens: z.array(z.string()).optional().describe('Additional allergens to exclude'),
      include_closed: z.boolean().optional().describe('Include closed restaurants (default false)'),
      limit: z.number().int().min(1).max(30).optional().describe('Max restaurants to return'),
    },
    async (args) => {
      const result = searchRestaurants(user, {
        query: args.query,
        city: args.city,
        cuisine: args.cuisine,
        diet: args.diet,
        maxPrice: args.max_price,
        minRating: args.min_rating,
        maxEta: args.max_eta,
        spiceLevel: args.spice_level,
        excludeAllergens: args.exclude_allergens,
        includeClosed: args.include_closed,
        limit: args.limit,
      });
      return jsonResult(result);
    }
  );

  // 2. get_menu
  server.tool(
    'get_menu',
    'Get full menu of a restaurant with diet, Jain-friendly, spice level, allergen, ETA, and guardrail safety flags.',
    {
      restaurant_id: z.string().describe('Restaurant ID from search_restaurants'),
      only_safe: z.boolean().optional().describe('Only show dishes compliant with user diet and allergens'),
      max_price: z.number().positive().optional().describe('Max dish price in INR'),
      spice_level: z.enum(['mild', 'medium', 'spicy', 'extra_spicy']).optional(),
      query: z.string().optional().describe('Search within menu'),
    },
    async (args) => {
      const result = getMenu(user, {
        restaurantId: args.restaurant_id,
        onlySafe: args.only_safe,
        maxPrice: args.max_price,
        spiceLevel: args.spice_level,
        query: args.query,
      });
      return jsonResult(result, 'error' in result);
    }
  );

  // 3. add_to_cart
  server.tool(
    'add_to_cart',
    'Add a dish to the authenticated user cart. Code-level guardrails strictly block allergens, diet violations, and closed restaurants.',
    {
      dish_id: z.string().describe('Dish ID from get_menu or search_restaurants'),
      quantity: z.number().int().min(1).max(20).optional().describe('Quantity to add (default 1)'),
      notes: z.string().optional().describe('Optional kitchen instructions'),
      replace_cart: z.boolean().optional().describe('Replace cart if it contains items from another restaurant'),
    },
    async (args) => {
      const result = addToCart(user, {
        dishId: args.dish_id,
        quantity: args.quantity,
        notes: args.notes,
        replaceCart: args.replace_cart,
      });
      return jsonResult(result, Boolean(result.blocked));
    }
  );

  // 4. view_cart
  server.tool(
    'view_cart',
    'View the authenticated user current cart, subtotal, delivery fee, taxes, total, ETA, and high-value flag.',
    {},
    async () => jsonResult(viewCart(user))
  );

  // 5. preview_order
  server.tool(
    'preview_order',
    'Preview the order and generate a time-limited single-use confirmation_id required by place_order.',
    {},
    async () => {
      const result = previewOrder(user);
      return jsonResult(result, 'error' in result);
    }
  );

  // 6. place_order
  server.tool(
    'place_order',
    'Place the order. STRICTLY requires a valid, unexpired, unused confirmation_id from preview_order. Orders above ₹2,000 require confirm_high_value: true.',
    {
      confirmation_id: z.string().describe('Confirmation ID returned by preview_order'),
      confirm_high_value: z.boolean().optional().describe('Set true only after user explicitly double-confirms an order above ₹2,000'),
    },
    async (args) => {
      const result = placeOrder(user, {
        confirmationId: args.confirmation_id,
        confirmHighValue: args.confirm_high_value,
      });
      return jsonResult(result, 'error' in result);
    }
  );

  // 7. track_order
  server.tool(
    'track_order',
    'Track the live status and event timeline of an order (defaults to the most recent order).',
    {
      order_id: z.string().optional().describe('Optional order ID'),
    },
    async (args) => {
      const result = trackOrder(user, args.order_id);
      return jsonResult(result, 'error' in result);
    }
  );

  // 8. cancel_order
  server.tool(
    'cancel_order',
    'Cancel an active (not yet delivered) order belonging to the authenticated user.',
    {
      order_id: z.string().optional().describe('Optional order ID (defaults to most recent order)'),
      reason: z.string().optional().describe('Cancellation reason'),
    },
    async (args) => {
      const result = cancelOrder(user, args.order_id, args.reason);
      return jsonResult(result, 'error' in result);
    }
  );

  // Helper tool: update_cart_item (for multi-turn "make it two" / "remove X")
  server.tool(
    'update_cart_item',
    'Update quantity of a dish in cart (set quantity to 0 to remove).',
    {
      dish_id: z.string(),
      quantity: z.number().int().min(0).max(20),
    },
    async (args) => jsonResult(updateCartItem(user, { dishId: args.dish_id, quantity: args.quantity }))
  );

  // Helper tool: get_user_profile
  server.tool(
    'get_user_profile',
    'Get authenticated user diet, allergens, city, address, and default budget.',
    {},
    async () =>
      jsonResult({
        id: user.id,
        name: user.name,
        city: user.city,
        address: user.address,
        diet: user.diet,
        allergens: user.allergens,
        budget: user.budget,
      })
  );

  return server;
}

export async function handleMcpRequest(req: Request, res: Response) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Missing Authorization: Bearer <token> header. Obtain a test token via POST /api/eval/token.' },
      id: null,
    });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Invalid or expired bearer token.' },
      id: null,
    });
    return;
  }

  const user = getUserById(payload.sub);
  if (!user) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'User not found for bearer token.' },
      id: null,
    });
    return;
  }

  // Stateless Streamable HTTP transport per request — works seamlessly with MCP Inspector,
  // Claude Desktop (mcp-remote), Cursor, automated eval harnesses, and concurrent users.
  const server = createTwiggyMcpServer(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[MCP] Error handling request:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: err instanceof Error ? err.message : 'Internal MCP server error' },
        id: null,
      });
    }
  }
}
