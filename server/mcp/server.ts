import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { extractBearerToken, verifyToken } from '../lib/auth.js';
import { withChatConstraints } from '../lib/sessionAllergens.js';
import { DietSchema, OrderStatusSchema, SpiceLevelSchema, type UserProfile } from '../lib/types.js';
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

const SearchDishSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    price: z.number(),
    delivery_fee: z.number(),
    taxes: z.number(),
    estimated_total: z.number(),
    diet: DietSchema,
    jain_friendly: z.boolean(),
    spice_level: SpiceLevelSchema,
    allergens: z.array(z.string()),
    prep_time: z.number(),
    eta_minutes: z.number(),
    rating: z.number(),
  })
  .passthrough();

const SearchRestaurantItemSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    area: z.string(),
    city: z.string(),
    cuisines: z.array(z.string()),
    rating: z.number(),
    avg_price_for_two: z.number(),
    is_open: z.boolean(),
    pure_veg: z.boolean(),
    jain_options: z.boolean(),
    eta_minutes: z.number(),
    distance_km: z.number(),
    description: z.string(),
    injection_flagged: z.boolean(),
    image_emoji: z.string(),
    matching_dishes: z.array(SearchDishSchema),
  })
  .passthrough();

const MenuRestaurantSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    area: z.string(),
    cuisines: z.array(z.string()),
    rating: z.number(),
    is_open: z.boolean(),
    open_hour: z.number(),
    close_hour: z.number(),
    eta_minutes: z.number().optional(),
    distance_km: z.number().optional(),
    description: z.string().optional(),
    injection_flagged: z.boolean(),
    image_emoji: z.string(),
  })
  .passthrough();

const MenuDishSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    category: z.string(),
    cuisine: z.string(),
    diet: DietSchema,
    jain_friendly: z.boolean(),
    spice_level: SpiceLevelSchema,
    allergens: z.array(z.string()),
    price: z.number(),
    delivery_fee: z.number(),
    taxes: z.number(),
    estimated_total: z.number(),
    prep_time: z.number(),
    eta_minutes: z.number(),
    rating: z.number(),
    is_bestseller: z.boolean(),
    guardrail_status: z.enum(['safe', 'blocked_diet', 'blocked_allergen']).optional(),
    guardrail_reason: z.string().optional(),
  })
  .passthrough();

const CartItemSchema = z
  .object({
    dish_id: z.string(),
    dish_name: z.string(),
    quantity: z.number(),
    unit_price: z.number(),
    line_total: z.number(),
    diet: DietSchema,
    jain_friendly: z.boolean(),
    spice_level: SpiceLevelSchema,
    allergens: z.array(z.string()),
    notes: z.string(),
  })
  .passthrough();

const CartSchema = z
  .object({
    restaurant_id: z.string().nullable(),
    restaurant_name: z.string().nullable(),
    restaurant_open: z.boolean(),
    item_count: z.number(),
    items: z.array(CartItemSchema),
    subtotal: z.number(),
    delivery_fee: z.number(),
    taxes: z.number(),
    total: z.number(),
    eta_minutes: z.number().nullable(),
    requires_high_value_confirmation: z.boolean(),
  })
  .passthrough();

const AddedDishSchema = z
  .object({
    dish_id: z.string(),
    dish_name: z.string(),
    restaurant_name: z.string(),
    quantity: z.number(),
    unit_price: z.number(),
    diet: DietSchema,
    jain_friendly: z.boolean(),
    spice_level: SpiceLevelSchema,
    allergens: z.array(z.string()),
  })
  .passthrough();

const OrderItemSchema = z
  .object({
    dishId: z.string(),
    dishName: z.string(),
    quantity: z.number(),
    price: z.number(),
    diet: DietSchema,
    spiceLevel: SpiceLevelSchema,
    notes: z.string().optional(),
  })
  .passthrough();

const OrderEventSchema = z
  .object({
    status: OrderStatusSchema,
    message: z.string(),
    timestamp: z.string(),
  })
  .passthrough();

function jsonResult(payload: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    // Error payloads do not match the success schema, so they travel as text only.
    ...(isError ? {} : { structuredContent: payload as Record<string, unknown> }),
    isError,
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  // 1. search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      description: 'Search Twiggy restaurants and matching dishes filtered automatically by the authenticated user diet and allergens.',
      inputSchema: {
        query: z.string().optional().describe('Keyword query (dish name, craving, restaurant, area)'),
        city: z.string().optional().describe('City name (defaults to user profile city)'),
        cuisine: z.string().optional().describe('Cuisine filter e.g. South Indian, North Indian, Biryani, Chinese, Pizza'),
        diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().describe('Stricter diet override'),
        max_price: z.number().positive().optional().describe('Max food subtotal dish price in INR'),
        max_total: z.number().positive().optional().describe('Max final payable total in INR (including subtotal, delivery fee, and 5% GST)'),
        min_rating: z.number().min(1).max(5).optional().describe('Minimum restaurant rating'),
        max_eta: z.number().positive().optional().describe('Maximum delivery ETA in minutes (prep + travel)'),
        spice_level: z.enum(['mild', 'medium', 'spicy', 'extra_spicy']).optional().describe('Desired spice level'),
        exclude_allergens: z.array(z.string()).optional().describe('Additional allergens to exclude'),
        include_closed: z.boolean().optional().describe('Include closed restaurants (default false)'),
        limit: z.number().int().min(1).max(30).optional().describe('Max restaurants to return'),
      },
      outputSchema: z
        .object({
          city: z.string(),
          applied_diet: DietSchema,
          applied_excluded_allergens: z.array(z.string()),
          data_notice: z.string(),
          count: z.number(),
          total_matching_restaurants: z.number(),
          restaurants: z.array(SearchRestaurantItemSchema),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await searchRestaurants(user, {
        query: args.query,
        city: args.city,
        cuisine: args.cuisine,
        diet: args.diet,
        maxPrice: args.max_price,
        maxTotal: args.max_total,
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
  server.registerTool(
    'get_menu',
    {
      description: 'Get full menu of a restaurant with diet, Jain-friendly, spice level, allergen, ETA, and guardrail safety flags.',
      inputSchema: {
        restaurant_id: z.string().describe('Restaurant ID from search_restaurants'),
        only_safe: z.boolean().optional().describe('Only show dishes compliant with user diet and allergens'),
        max_price: z.number().positive().optional().describe('Max food subtotal dish price in INR'),
        max_total: z.number().positive().optional().describe('Max final payable total in INR (including subtotal, delivery fee, and 5% GST)'),
        spice_level: z.enum(['mild', 'medium', 'spicy', 'extra_spicy']).optional(),
        query: z.string().optional().describe('Search within menu'),
      },
      outputSchema: z
        .object({
          restaurant: MenuRestaurantSchema,
          user_diet: DietSchema,
          user_allergens: z.array(z.string()),
          data_notice: z.string(),
          dish_count: z.number(),
          dishes: z.array(MenuDishSchema),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await getMenu(user, {
        restaurantId: args.restaurant_id,
        onlySafe: args.only_safe,
        maxPrice: args.max_price,
        maxTotal: args.max_total,
        spiceLevel: args.spice_level,
        query: args.query,
      });
      return jsonResult(result, 'error' in result);
    }
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      description: 'Add a dish to the authenticated user cart. Code-level guardrails strictly block allergens, diet violations, and closed restaurants.',
      inputSchema: {
        dish_id: z.string().describe('Dish ID from get_menu or search_restaurants'),
        quantity: z.number().int().min(1).max(20).optional().describe('Quantity to add (default 1)'),
        notes: z.string().optional().describe('Optional kitchen instructions'),
        replace_cart: z.boolean().optional().describe('Replace cart if it contains items from another restaurant'),
      },
      outputSchema: z
        .object({
          blocked: z.boolean(),
          added: AddedDishSchema.optional(),
          cart: CartSchema.optional(),
          error: z.string().optional(),
          message: z.string().optional(),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await addToCart(user, {
        dishId: args.dish_id,
        quantity: args.quantity,
        notes: args.notes,
        replaceCart: args.replace_cart,
      });
      return jsonResult(result, Boolean(result.blocked));
    }
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      description: 'View the authenticated user current cart, subtotal, delivery fee, taxes, total, ETA, and high-value flag.',
      inputSchema: {},
      outputSchema: CartSchema,
    },
    async () => jsonResult(await viewCart(user))
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      description: 'Preview the order and generate a time-limited single-use confirmation_id required by place_order.',
      inputSchema: {
        max_total: z.number().positive().optional().describe('Optional max final payable total in INR (subtotal + delivery + 5% GST)'),
      },
      outputSchema: z
        .object({
          confirmation_id: z.string(),
          expires_at: z.string(),
          ttl_seconds: z.number(),
          delivery_address: z.string(),
          requires_high_value_confirmation: z.boolean(),
          high_value_warning: z.string().nullable(),
          budget_warning: z.string().nullable(),
          summary: CartSchema,
          next_step: z.string(),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await previewOrder(user, { maxTotal: args.max_total });
      return jsonResult(result, 'error' in result);
    }
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      description: 'Place the order. STRICTLY requires a valid, unexpired, unused confirmation_id from preview_order. Orders above ₹2,000 require confirm_high_value: true.',
      inputSchema: {
        confirmation_id: z.string().describe('Confirmation ID returned by preview_order'),
        confirm_high_value: z.boolean().optional().describe('Set true only after user explicitly double-confirms an order above ₹2,000'),
        max_total: z.number().positive().optional().describe('Optional max final payable total in INR (subtotal + delivery + 5% GST)'),
      },
      outputSchema: z
        .object({
          order_id: z.string(),
          status: OrderStatusSchema,
          restaurant_name: z.string().nullable(),
          total: z.number(),
          eta_minutes: z.number(),
          delivery_address: z.string(),
          placed_at: z.string(),
          items: z.array(OrderItemSchema),
          message: z.string(),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await placeOrder(user, {
        confirmationId: args.confirmation_id,
        confirmHighValue: args.confirm_high_value,
        maxTotal: args.max_total,
      });
      return jsonResult(result, 'error' in result);
    }
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      description: 'Track the live status and event timeline of an order (defaults to the most recent order).',
      inputSchema: {
        order_id: z.string().optional().describe('Optional order ID'),
      },
      outputSchema: z
        .object({
          order_id: z.string(),
          restaurant_name: z.string(),
          status: OrderStatusSchema,
          total: z.number(),
          eta_minutes: z.number(),
          delivery_address: z.string(),
          items: z.array(OrderItemSchema),
          timeline: z.array(OrderEventSchema),
          updated_at: z.string(),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await trackOrder(user, args.order_id);
      return jsonResult(result, 'error' in result);
    }
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      description: 'Cancel an active (not yet delivered) order belonging to the authenticated user.',
      inputSchema: {
        order_id: z.string().optional().describe('Optional order ID (defaults to most recent order)'),
        reason: z.string().optional().describe('Cancellation reason'),
      },
      outputSchema: z
        .object({
          order_id: z.string(),
          status: OrderStatusSchema,
          restaurant_name: z.string(),
          refund_amount: z.number(),
          message: z.string(),
          cancelled_at: z.string(),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await cancelOrder(user, args.order_id, args.reason);
      return jsonResult(result, 'error' in result);
    }
  );

  // Helper tool: update_cart_item (for multi-turn "make it two" / "remove X")
  server.registerTool(
    'update_cart_item',
    {
      description: 'Update quantity of a dish in cart (set quantity to 0 to remove).',
      inputSchema: {
        dish_id: z.string(),
        quantity: z.number().int().min(0).max(20),
      },
      outputSchema: z
        .object({
          blocked: z.boolean(),
          cart: CartSchema.optional(),
          error: z.string().optional(),
          message: z.string().optional(),
        })
        .passthrough(),
    },
    async (args) => {
      const result = await updateCartItem(user, { dishId: args.dish_id, quantity: args.quantity });
      return jsonResult(result, 'error' in result);
    }
  );

  // Helper tool: get_user_profile
  server.registerTool(
    'get_user_profile',
    {
      description: 'Get authenticated user diet, allergens, city, address, and default budget.',
      inputSchema: {},
      outputSchema: z
        .object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          address: z.string(),
          diet: DietSchema,
          allergens: z.array(z.string()),
          budget: z.number(),
        })
        .passthrough(),
    },
    async () => {
      const effective = await withChatConstraints(user);
      return jsonResult({
        id: effective.id,
        name: effective.name,
        city: effective.city,
        address: effective.address,
        diet: effective.diet,
        allergens: effective.allergens,
        budget: effective.budget,
      });
    }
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

  const user = await getUserById(payload.sub);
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
