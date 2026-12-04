import { z } from 'zod';
import { round2 } from './cart';
import { CATEGORIES, CATEGORY_IDS, isCategoryId } from './categories';
import { formatWeekdayLong, isValidISO } from './dates';
import { GeminiError, askGemini, type GeminiPart } from './gemini';
import type { LineKind, Statement, StatementLine } from './statement';
import type { PaymentMethod } from './types';

/**
 * Reads a bank or card statement (PDF, CSV, or a password-protected PDF the
 * person unlocks here) with Gemini and lists the money that went out.
 */

/** Gemini takes up to about 20 MB in one request, and the file grows a third as base64. */
const MAX_BYTES = 14 * 1024 * 1024;
/** A locked PDF is sent as pictures of its pages; this many is a few months of a busy account. */
const MAX_PAGES = 12;
const MAX_CSV_CHARS = 400_000;

const KINDS: LineKind[] = ['spend', 'transfer', 'cash', 'card_bill', 'investment'];
const METHODS = ['upi', 'card', 'bank', 'wallet', 'cash', 'unknown'] as const;

const SYSTEM = `You read a bank account or credit card statement for Daybook, a personal expense tracker, and list the money that went out, so the person can add what they forgot to log. They check the list before anything is added.

Return:
- readable: false when this is not a bank or card statement or its transactions cannot be read; say why in "problem", in one short friendly sentence.
- source: the bank or card, as people say it ("HDFC Bank", "ICICI credit card", "SBI"). Empty string when you cannot tell.
- payments: every debit, withdrawal or charge, oldest first. Leave out deposits, credits, refunds, cashback, interest earned and reversals. On a credit card statement, leave out the payment made to the card.
  - date: YYYY-MM-DD, the transaction date (not the value or posting date when both are shown). Indian statements write dates day first: 05/11/2026 is 5 November 2026.
  - name: who was paid, short and plain, as a person would note it: "Swiggy", "Zepto", "Uber", "Netflix", "Amazon", "Airtel recharge", "Electricity bill". For a UPI payment to a person or a small shop, their name in normal capitals ("Ramesh Kumar"). Never the reference numbers, UPI ids or bank codes.
  - amount: a positive number, without symbols.
  - kind: "spend" for buying something or paying a bill or a person; "transfer" for moving money to the account holder's own account, a wallet top-up or sending money that is not spending; "cash" for an ATM or cash withdrawal; "card_bill" for paying a credit card bill; "investment" for SIP, mutual funds, stocks, fixed or recurring deposits and insurance premiums.
  - category, from this list:
${CATEGORIES.map((c) => `    - ${c.id}: ${c.name}`).join('\n')}
    Restaurants and food delivery are "food"; grocery apps and supermarkets "groceries"; cabs, fuel, metro and FASTag "transport"; rent, electricity, gas, water, broadband, phone and subscriptions "home" unless the list has something closer. Use "other" when the name says nothing about what was bought.
  - method: "upi", "card", "bank" (NEFT, IMPS, RTGS, standing instruction or auto-debit), "wallet", "cash", or "unknown".`;

const JSON_SCHEMA = {
  type: 'object',
  properties: {
    readable: { type: 'boolean' },
    problem: { type: 'string' },
    source: { type: 'string' },
    payments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          name: { type: 'string' },
          amount: { type: 'number' },
          kind: { type: 'string', enum: KINDS },
          category: { type: 'string', enum: CATEGORY_IDS },
          method: { type: 'string', enum: METHODS },
        },
        required: ['date', 'name', 'amount', 'kind', 'category', 'method'],
      },
    },
  },
  required: ['readable', 'problem', 'source', 'payments'],
};

const Result = z.object({
  readable: z.boolean(),
  problem: z.string().catch(''),
  source: z.string().catch(''),
  payments: z.array(
    z.object({
      date: z.string(),
      name: z.string(),
      amount: z.number(),
      kind: z.string().catch('spend'),
      category: z.string().catch('other'),
      method: z.string().catch('unknown'),
    }),
  ),
});

function isPdf(file: File): boolean {
  return /pdf/i.test(file.type) || /\.pdf$/i.test(file.name);
}

/** The PDF asks for a password: the person is asked for it, then the file is read again. */
export class LockedPdfError extends Error {
  constructor(readonly wrongPassword: boolean) {
    super(wrongPassword ? 'That password did not open it.' : 'This PDF is locked with a password.');
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Bank PDFs sent by email are usually locked; the trailer says so before any page is read. */
function looksEncrypted(bytes: Uint8Array): boolean {
  const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 4096)));
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  return /\/Encrypt\b/.test(tail) || /\/Encrypt\b/.test(head);
}

/**
 * Opens a locked PDF here, with the password the person typed, and turns its
 * pages into pictures Gemini can read. The file and password never leave the device.
 */
async function unlockPdf(bytes: Uint8Array, password: string | undefined): Promise<GeminiPart[]> {
  if (password === undefined) throw new LockedPdfError(false);
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes.slice(), password });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (error) {
      if (error instanceof pdfjs.PasswordException) throw new LockedPdfError(true);
      throw new GeminiError('That PDF could not be opened.');
    }
    const parts: GeminiPart[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2.5, 1600 / Math.max(base.width, base.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const url = canvas.toDataURL('image/jpeg', 0.85);
      parts.push({ type: 'image', data: url.slice(url.indexOf(',') + 1), mime_type: 'image/jpeg' });
      page.cleanup();
    }
    return parts;
  } finally {
    void task.destroy();
  }
}

async function fileParts(file: File, password: string | undefined): Promise<GeminiPart[]> {
  if (file.size > MAX_BYTES) throw new GeminiError('That file is too big to read. Try a statement for one month.');
  if (isPdf(file)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (looksEncrypted(bytes)) return unlockPdf(bytes, password);
    return [{ type: 'document', data: toBase64(bytes), mime_type: 'application/pdf' }];
  }
  const text = (await file.text()).slice(0, MAX_CSV_CHARS);
  if (!text.trim()) throw new GeminiError('That file is empty.');
  return [{ type: 'text', text: `The statement, exported as CSV:\n\n${text}` }];
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s/&-])\p{L}/gu, (c) => c.toUpperCase());

/** "SWIGGY" reads better as "Swiggy"; names already in mixed case are left alone. */
function tidyName(name: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  return trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase() ? titleCase(trimmed) : trimmed;
}

/** Checks and tidies what the model returned. Exported for tests. */
export function toStatement(out: z.infer<typeof Result>, today: string): Statement {
  if (!out.readable) throw new GeminiError(out.problem.trim() || 'That does not look like a bank or card statement.');
  const lines: StatementLine[] = out.payments
    .map((p, i): StatementLine => ({
      id: `line-${i}`,
      date: p.date,
      name: tidyName(p.name) || 'Payment',
      amount: Number.isFinite(p.amount) ? round2(Math.abs(p.amount)) : 0,
      kind: (KINDS as string[]).includes(p.kind) ? (p.kind as LineKind) : 'spend',
      category: isCategoryId(p.category) ? p.category : 'other',
      ...(p.method !== 'unknown' && (METHODS as readonly string[]).includes(p.method) ? { method: p.method as PaymentMethod } : {}),
    }))
    .filter((line) => line.amount > 0 && isValidISO(line.date) && line.date <= today);
  if (lines.length === 0) throw new GeminiError('No payments out were found in that statement.');
  return { source: out.source.trim().slice(0, 30), lines };
}

export async function readStatementWithGemini(
  file: File,
  ctx: { today: string; currency: string; password?: string },
  apiKey: string,
): Promise<Statement> {
  const parts = await fileParts(file, ctx.password);
  return askGemini(
    {
      system: SYSTEM,
      input: [
        ...parts,
        { type: 'text', text: `Today is ${formatWeekdayLong(ctx.today)}, ${ctx.today}.\nCurrency: ${ctx.currency}.\nList the payments out.` },
      ],
      schema: JSON_SCHEMA,
      thinking: 'low',
      // A month of a busy account is a long answer.
      slowness: 2,
      read: (json) => {
        const parsed = Result.safeParse(json);
        if (!parsed.success) throw new GeminiError('Gemini returned something Daybook could not read.', true);
        return toStatement(parsed.data, ctx.today);
      },
    },
    apiKey,
  );
}
