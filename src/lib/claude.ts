import { CATEGORIES, CATEGORY_IDS, isCategoryId } from './categories';
import { formatWeekdayLong, isValidISO, periodOf } from './dates';
import type { ParseContext, Parsed, ParsedExpense, Query } from './parser';
import type { PaymentMethod, Settings } from './types';

/**
 * Optional: reads a chat message with Claude instead of the on-device parser.
 * The request goes straight from this device to Anthropic with the user's own
 * key. The SDK is loaded on first use so it costs nothing until a key is set.
 */

const SYSTEM = `You read messages typed or dictated into Daybook, a personal expense tracker, and turn each one into structured data. The app logs the expenses you return and does all the arithmetic itself, so your job is only to understand what the person meant.

A message is one of:
- "expenses": the person is telling you what they spent. Return one entry per separate purchase. A message can hold several ("coffee 150 auto 80 lunch 250" is three), and dictated messages usually have no punctuation between them.
- "query": the person is asking about their spending (a total, their biggest expenses, or a weekly or monthly report). Fill in the query fields.
- "income": money coming in (salary, a refund, cashback). The app tracks spending only.
- "undo": they want the last entry removed.
- "other": anything else. Put a short, friendly reply in "reply" saying what they can type instead.

For each expense:
- amount: a positive number in the person's currency. Read shorthand such as 2k, 1.5 lakh, "two fifty" (250), and Indian digit grouping (1,20,000). Quantities, times, model numbers and years are not amounts.
- note: two to five words naming what it was, starting with a capital, keeping any shop or person they mentioned ("Lunch at Truffles", "Uber to airport"). Leave out the amount, the date and how it was paid.
- category: the closest fit from the list below; use "other" when nothing fits.
- date: YYYY-MM-DD, worked out from the date given in the message ("yesterday", "on Monday", "3 Dec"). Use today's date when none is mentioned, and never a date in the future.
- method: how it was paid if they said (cash, upi for UPI/GPay/PhonePe/Paytm, card, bank, wallet), otherwise "unknown".

Categories:
${CATEGORIES.map((c) => `- ${c.id}: ${c.name}${c.keywords.length ? ` (${c.keywords.slice(0, 8).join(', ')}, ...)` : ''}`).join('\n')}

For a query:
- type: "total" for how much was spent, "biggest" for the largest expenses, "report" for a weekly or monthly report or summary.
- from and to: the inclusive date range as YYYY-MM-DD. When no period is mentioned use the current month. Weeks start on the day given in the message.
- label: how the range reads in a sentence, such as "this week", "last month" or "in November 2026".
- category: a category id when they ask about one ("how much on food"), otherwise "any".
- search: a word or two to match against expense notes when they ask about something narrower than a category ("how much on Swiggy"), otherwise an empty string.
- report_period: "week" or "month"; only matters for reports.

People write in English, Hindi written in Latin letters, or a mix of both. When the kind is not "expenses" return an empty expenses list, and when it is not "query" fill the query fields with any valid values; the app ignores them.`;

export class ClaudeParseError extends Error {}

export async function parseWithClaude(text: string, ctx: ParseContext, settings: Settings): Promise<Parsed> {
  const [{ default: Anthropic }, { z }, { betaZodOutputFormat }] = await Promise.all([
    import('@anthropic-ai/sdk'),
    import('zod'),
    import('@anthropic-ai/sdk/helpers/beta/zod'),
  ]);

  const categoryIds = CATEGORY_IDS as [string, ...string[]];
  const Schema = z.object({
    kind: z.enum(['expenses', 'query', 'income', 'undo', 'other']),
    expenses: z.array(
      z.object({
        amount: z.number(),
        note: z.string(),
        category: z.enum(categoryIds),
        date: z.string(),
        method: z.enum(['cash', 'upi', 'card', 'bank', 'wallet', 'unknown']),
      }),
    ),
    query: z.object({
      type: z.enum(['total', 'biggest', 'report']),
      from: z.string(),
      to: z.string(),
      label: z.string(),
      category: z.enum([...categoryIds, 'any']),
      search: z.string(),
      report_period: z.enum(['week', 'month']),
    }),
    reply: z.string(),
  });

  // The key belongs to the person using the app and never leaves their device
  // except in this request, which is why direct browser access is acceptable here.
  const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });

  // Haiku 5.5 has no server-side fallback; the other models retry a declined
  // request on the model Anthropic recommends.
  const withFallback = settings.model !== 'claude-haiku-5-5';

  const response = await client.beta.messages.parse(
    {
      model: settings.model,
      max_tokens: 4096,
      system: SYSTEM,
      output_config: { effort: 'low', format: betaZodOutputFormat(Schema) },
      messages: [
        {
          role: 'user',
          content: [
            `Today is ${formatWeekdayLong(ctx.today)}, ${ctx.today}.`,
            `Weeks start on ${ctx.weekStart === 1 ? 'Monday' : 'Sunday'}.`,
            `Currency: ${settings.currency}.`,
            '',
            'Message:',
            text,
          ].join('\n'),
        },
      ],
      ...(withFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    },
    { timeout: 25_000, maxRetries: 1 },
  );

  if (response.stop_reason === 'refusal') throw new ClaudeParseError('Claude declined to read that message.');
  const out = response.parsed_output;
  if (!out) throw new ClaudeParseError('Claude returned something Daybook could not read.');

  switch (out.kind) {
    case 'expenses': {
      const items: ParsedExpense[] = [];
      for (const e of out.expenses) {
        if (!(e.amount > 0) || !Number.isFinite(e.amount)) continue;
        const date = isValidISO(e.date) && e.date <= ctx.today ? e.date : ctx.today;
        items.push({
          amount: Math.round(e.amount * 100) / 100,
          note: e.note.trim().slice(0, 60) || 'Expense',
          category: isCategoryId(e.category) ? e.category : 'other',
          date,
          method: e.method === 'unknown' ? undefined : (e.method as PaymentMethod),
        });
      }
      return items.length > 0 ? { kind: 'expenses', items } : { kind: 'unknown' };
    }
    case 'query': {
      const q = out.query;
      if (!isValidISO(q.from) || !isValidISO(q.to) || q.from > q.to) return { kind: 'unknown' };
      if (q.type === 'report') {
        const period = periodOf(q.report_period, q.from, ctx.weekStart);
        return {
          kind: 'query',
          query: { type: 'report', from: period.start, to: period.end, label: q.label, reportType: q.report_period },
        };
      }
      const query: Query = { type: q.type, from: q.from, to: q.to, label: q.label || 'in that period' };
      if (isCategoryId(q.category)) query.category = q.category;
      else if (q.search.trim()) query.search = q.search.trim().toLowerCase();
      return { kind: 'query', query };
    }
    case 'income':
      return { kind: 'income' };
    case 'undo':
      return { kind: 'undo' };
    default:
      return { kind: 'unknown' };
  }
}

/** A sentence for the chat when Claude could not be used and the device parser took over. */
export async function describeClaudeError(error: unknown): Promise<string> {
  if (error instanceof ClaudeParseError) return `${error.message} Read on this device instead.`;
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return 'Anthropic rejected the API key. Read on this device instead; check the key in Settings.';
  }
  if (error instanceof Anthropic.RateLimitError) {
    return 'The API key is rate limited or out of credit. Read on this device instead.';
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return 'Could not reach Claude (offline?). Read on this device instead.';
  }
  if (error instanceof Anthropic.APIError) {
    return `Claude returned an error (${error.status ?? 'unknown'}). Read on this device instead.`;
  }
  return 'Claude could not be reached. Read on this device instead.';
}
