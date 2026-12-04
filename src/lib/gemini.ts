import { z } from 'zod';
import { round2, sum, type Cart, type CartItem } from './cart';
import { CATEGORIES, CATEGORY_IDS, isCategoryId } from './categories';
import { formatWeekdayLong, isValidISO } from './dates';

/**
 * Reads cart and order screenshots with Google's Gemini, through the Gemini
 * API's free tier. The request goes straight from this device to Google with
 * the user's own key (from aistudio.google.com/apikey); nothing else sees it.
 */

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

/**
 * Free-tier models that read images and return structured JSON, tried in this
 * order. The free tier is often "experiencing high demand" (503), so when one is
 * busy the next is tried. Times are what a phone screenshot took in testing:
 * Hydrogen ~20 s, 3.6 Flash ~13 s, 3.5 Flash-Lite ~4 s. 3.8 Flash is left out:
 * it was free but took four minutes.
 */
export const GEMINI_MODELS = [
  { id: 'gemini-4-hydrogen', timeoutMs: 75_000 },
  { id: 'gemini-3.6-flash', timeoutMs: 60_000 },
  { id: 'gemini-3.5-flash-lite', timeoutMs: 45_000 },
] as const;

const SYSTEM = `You read screenshots of a shopping cart, checkout page or order summary from a delivery app (Zepto, Swiggy, Swiggy Instamart, Blinkit, Zomato, BigBasket, Amazon Fresh, Flipkart Minutes and similar) for Daybook, a personal expense tracker. The person checks what you return before anything is logged, and the app does the arithmetic, so copy what the screen shows rather than estimating.

Several screenshots may be parts of the same cart scrolled down. Treat them as one order and list an item only once even when it appears on two screenshots.

Return:
- readable: false when the images are not a cart, bill or order from a shop or delivery app, or the prices cannot be read. Then say why in "problem", in one short friendly sentence, and leave the lists empty.
- store: the app's name as people say it ("Zepto", "Swiggy", "Swiggy Instamart", "Blinkit"). For a restaurant order on Swiggy or Zomato use the app's name. Empty string when you cannot tell.
- items: every product line. name is short and plain, two to five words, with the size if shown ("Amul Taaza Milk 500 ml", "Chicken Biryani"). quantity is the count in the cart (1 when not shown). amount is what that line costs in all: the selling price actually charged (not the struck-out MRP) times the quantity. Leave out free items and items marked out of stock or unavailable.
- category for each item, from this list:
${CATEGORIES.map((c) => `  - ${c.id}: ${c.name}`).join('\n')}
  From grocery apps, food staples, fruit and vegetables, dairy, packaged snacks, drinks, household and cleaning supplies and toiletries are "groceries". Ready-to-eat meals and café orders (Zepto Café, Swiggy or Zomato restaurant food) are "food". Medicines and supplements are "health". Electronics, stationery, toys, clothes and kitchenware are "shopping".
- charges: each fee or tax in the bill details that is actually charged: delivery fee, handling charge, platform fee, small cart fee, surge, rain or late night fee, packaging charge, GST and restaurant charges, tip, donation. Leave out any shown as free, waived or struck out.
- savings: the total of order-level discounts not already taken off the item amounts you listed: coupon, offer or bank discount, wallet cashback applied to this bill. 0 when there are none. Do not count the difference between MRP and selling price; that is already in the item amounts.
- total: the final amount to pay or paid ("To pay", "Grand total", "Total bill", "Paid"). 0 when it is not on any screenshot.
- date: YYYY-MM-DD when the screenshot shows when the order was placed; otherwise an empty string. Never a date after today.

All amounts are plain positive numbers in the bill's currency, without symbols.`;

/** The JSON the model must return; Gemini enforces it, and zod checks it again below. */
const JSON_SCHEMA = {
  type: 'object',
  properties: {
    readable: { type: 'boolean' },
    problem: { type: 'string' },
    store: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          quantity: { type: 'number' },
          amount: { type: 'number' },
          category: { type: 'string', enum: CATEGORY_IDS },
        },
        required: ['name', 'quantity', 'amount', 'category'],
      },
    },
    charges: {
      type: 'array',
      items: {
        type: 'object',
        properties: { label: { type: 'string' }, amount: { type: 'number' } },
        required: ['label', 'amount'],
      },
    },
    savings: { type: 'number' },
    total: { type: 'number' },
    date: { type: 'string' },
  },
  required: ['readable', 'problem', 'store', 'items', 'charges', 'savings', 'total', 'date'],
};

const Result = z.object({
  readable: z.boolean(),
  problem: z.string().catch(''),
  store: z.string().catch(''),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.number().catch(1),
      amount: z.number(),
      category: z.string(),
    }),
  ),
  charges: z.array(z.object({ label: z.string(), amount: z.number() })).catch([]),
  savings: z.number().catch(0),
  total: z.number().catch(0),
  date: z.string().catch(''),
});

/** The interaction as the REST API returns it; only the parts Daybook reads. */
const Interaction = z.object({
  status: z.string().optional(),
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
      }),
    )
    .catch([]),
});

export interface ScreenshotImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** Base64, with no data: prefix. */
  data: string;
}

/** A failure with a sentence fit to show in the chat. */
export class GeminiError extends Error {
  /** True when another model may well succeed: busy, rate limited, slow or briefly broken. */
  constructor(
    message: string,
    readonly tryAnother = false,
    readonly timedOut = false,
  ) {
    super(message);
  }
}

function failureFor(status: number, detail: string): GeminiError {
  if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(detail))) {
    return new GeminiError('Google rejected the Gemini API key. Check it in Settings.');
  }
  if (status === 429) return new GeminiError('The free Gemini limit is used up for now. Try again in a minute, or tomorrow.', true);
  if (status >= 500) return new GeminiError('Gemini is busy right now. Try again in a minute.', true);
  return new GeminiError(`Gemini returned an error (${status}).`);
}

/** One piece of what is sent: a picture, a PDF, or words. */
export type GeminiPart =
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'document'; data: string; mime_type: 'application/pdf' }
  | { type: 'text'; text: string };

export interface GeminiRequest<T> {
  system: string;
  input: GeminiPart[];
  /** JSON schema Gemini must follow. */
  schema: object;
  thinking: 'low' | 'medium' | 'high';
  /** Checks the parsed JSON. Throws a GeminiError (tryAnother when worth asking another model). */
  read(json: unknown): T;
  /** Multiplies each model's time limit, for long inputs such as a statement. */
  slowness?: number;
}

/**
 * Asks the free models in turn until one answers. "Busy" answers come back
 * within a few seconds, so after a pause it is worth going round once more.
 * A model that timed out is not asked a second time.
 */
export async function askGemini<T>(request: GeminiRequest<T>, apiKey: string): Promise<T> {
  let last: GeminiError | null = null;
  let queue: (typeof GEMINI_MODELS)[number][] = [...GEMINI_MODELS];
  for (let round = 0; round < 2 && queue.length > 0; round++) {
    const busy: typeof queue = [];
    for (const model of queue) {
      if (last) await pause(2_000);
      try {
        return request.read(await askModel(model.id, model.timeoutMs * (request.slowness ?? 1), request, apiKey));
      } catch (error) {
        if (!(error instanceof GeminiError) || !error.tryAnother) throw error;
        last = error;
        if (!error.timedOut) busy.push(model);
      }
    }
    queue = busy;
  }
  throw last ?? new GeminiError('Gemini could not be reached.');
}

export function readCartWithGemini(
  images: ScreenshotImage[],
  ctx: { today: string; currency: string },
  apiKey: string,
): Promise<Cart> {
  return askGemini(
    {
      system: SYSTEM,
      input: [
        ...images.map((image): GeminiPart => ({ type: 'image', data: image.data, mime_type: image.mediaType })),
        {
          type: 'text',
          text: [
            `Today is ${formatWeekdayLong(ctx.today)}, ${ctx.today}.`,
            `Currency: ${ctx.currency}.`,
            images.length === 1 ? 'Read this screenshot.' : `Read these ${images.length} screenshots as one order.`,
          ].join('\n'),
        },
      ],
      schema: JSON_SCHEMA,
      // Matching items across overlapping screenshots and telling fees from
      // savings is worth some thought; more than this mostly adds waiting.
      thinking: 'medium',
      read: (json) => {
        const parsed = Result.safeParse(json);
        // Malformed: another model may do better.
        if (!parsed.success) throw new GeminiError('Gemini returned something Daybook could not read.', true);
        return toCart(parsed.data, ctx.today);
      },
    },
    apiKey,
  );
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function askModel(model: string, timeoutMs: number, request: GeminiRequest<unknown>, apiKey: string): Promise<unknown> {
  const body = {
    model,
    system_instruction: request.system,
    input: request.input,
    generation_config: { thinking_level: request.thinking },
    response_format: { type: 'text', mime_type: 'application/json', schema: request.schema },
    // Nothing to continue later, so ask Google not to keep the conversation.
    store: false,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new GeminiError('Gemini took too long to answer. Try again in a minute.', true, true);
    }
    throw new GeminiError('Could not reach Gemini (offline?).');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw failureFor(response.status, detail);
  }

  const interaction = Interaction.safeParse(await response.json().catch(() => null));
  if (!interaction.success) throw new GeminiError('Gemini returned something Daybook could not read.', true);
  const text = interaction.data.steps
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
    .join('');
  try {
    return JSON.parse(text);
  } catch {
    // Cut off or malformed: another model may do better.
    throw new GeminiError('Gemini returned something Daybook could not read.', true);
  }
}

/** "zepto" and "SWIGGY INSTAMART" read better as "Zepto" and "Swiggy Instamart". */
function tidyStore(name: string): string {
  const trimmed = name.trim().slice(0, 30);
  if (trimmed !== trimmed.toLowerCase() && trimmed !== trimmed.toUpperCase()) return trimmed;
  return trimmed.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());
}

/** Checks and tidies what the model returned. Exported for tests. */
export function toCart(out: z.infer<typeof Result>, today: string): Cart {
  if (!out.readable) throw new GeminiError(out.problem.trim() || 'That does not look like a cart or a bill.');

  const positive = (n: number) => (Number.isFinite(n) && n > 0 ? round2(n) : 0);
  const items: CartItem[] = out.items
    .map((item, i) => ({
      id: `item-${i}`,
      name: item.name.trim().slice(0, 50) || 'Item',
      quantity: Number.isFinite(item.quantity) && item.quantity >= 1 ? Math.round(item.quantity) : 1,
      amount: positive(item.amount),
      category: isCategoryId(item.category) ? item.category : 'other',
    }))
    .filter((item) => item.amount > 0);
  const charges = out.charges
    .map((c) => ({ label: c.label.trim().slice(0, 40) || 'Fee', amount: positive(c.amount) }))
    .filter((c) => c.amount > 0);
  const total = positive(out.total);

  if (items.length === 0 && total === 0) throw new GeminiError('Gemini could not find any prices on that screenshot.');

  // Models are unreliable about savings (some add up MRP differences, some list
  // a coupon as a negative fee). With the total on screen, the savings are
  // simply what the items and fees come to beyond it.
  const lines = sum(items.map((i) => i.amount)) + sum(charges.map((c) => c.amount));
  const savings = total > 0 && items.length > 0 ? Math.max(0, round2(lines - total)) : positive(out.savings);

  return {
    store: tidyStore(out.store),
    date: isValidISO(out.date) && out.date <= today ? out.date : today,
    items,
    charges,
    savings,
    total,
  };
}
