import { categoryFromName, classify } from './categories';
import {
  addDays,
  addMonths,
  endOfMonth,
  formatMonthYear,
  formatShort,
  fromISO,
  makeISO,
  periodOf,
  shiftPeriod,
  startOfMonth,
  weekday,
} from './dates';
import type { CategoryId, PaymentMethod, PeriodType, WeekStart } from './types';

export interface ParsedExpense {
  amount: number;
  note: string;
  category: CategoryId;
  date: string;
  method?: PaymentMethod;
}

export interface Query {
  type: 'total' | 'biggest' | 'report';
  from: string;
  to: string;
  /** How the range reads in a sentence: "this week", "in November 2026". */
  label: string;
  category?: CategoryId;
  /** Free-text filter on notes, e.g. "swiggy". */
  search?: string;
  reportType?: PeriodType;
}

export type Parsed =
  | { kind: 'expenses'; items: ParsedExpense[] }
  | { kind: 'query'; query: Query }
  | { kind: 'income' }
  | { kind: 'undo' }
  | { kind: 'help' }
  | { kind: 'unknown' };

export interface ParseContext {
  today: string;
  weekStart: WeekStart;
  learned?: Record<string, CategoryId>;
  /** Skip the question and income checks and treat the text as an expense. */
  forceExpense?: boolean;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const SMALL: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const SCALES: Record<string, number> = {
  thousand: 1_000, lakh: 100_000, lakhs: 100_000, lac: 100_000, lacs: 100_000,
  crore: 10_000_000, crores: 10_000_000,
};

function isNumberWord(word: string): boolean {
  return word in SMALL || word === 'hundred' || word in SCALES;
}

/** Value of a run of number words. Handles the spoken shorthand "two fifty" = 250. */
function runValue(words: string[]): number {
  let total = 0;
  let current = 0;
  let lastWasUnit = false;
  for (const w of words) {
    if (w in SMALL) {
      const v = SMALL[w];
      if (v >= 10 && lastWasUnit && current >= 1 && current <= 9) current = current * 100 + v;
      else current += v;
      lastWasUnit = v < 10;
    } else if (w === 'hundred') {
      current = (current || 1) * 100;
      lastWasUnit = false;
    } else {
      total += (current || 1) * SCALES[w];
      current = 0;
      lastWasUnit = false;
    }
  }
  return total + current;
}

/** "two hundred and fifty" -> "250". Lone words under ten stay words ("one coffee"). */
function wordsToDigits(text: string): string {
  const tokens = text.split(/(\s+|-|[,;!?])/);
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (!isNumberWord(tokens[i].toLowerCase())) {
      out.push(tokens[i]);
      i++;
      continue;
    }
    const words: string[] = [];
    let j = i;
    let end = i;
    while (j < tokens.length) {
      const tok = tokens[j].toLowerCase();
      if (isNumberWord(tok)) {
        words.push(tok);
        end = j;
        j++;
      } else if (/^(\s+|-)$/.test(tok) || tok === '') {
        j++;
      } else if (tok === 'and' && words.length > 0 && isNumberWord(peekWord(tokens, j + 1))) {
        const prev = words[words.length - 1];
        if (prev === 'hundred' || prev in SCALES) j++;
        else break;
      } else {
        break;
      }
    }
    const value = runValue(words);
    // "lakh" on its own is a multiplier for the digits before it ("2 lakh"), handled later.
    const hasCount = words.some((w) => w in SMALL);
    if (hasCount && value >= 10) out.push(String(value));
    else out.push(tokens.slice(i, end + 1).join(''));
    i = end + 1;
  }
  return out.join('');
}

function peekWord(tokens: string[], from: number): string {
  for (let k = from; k < tokens.length; k++) {
    if (!/^(\s+|-)?$/.test(tokens[k])) return tokens[k].toLowerCase();
  }
  return '';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Makes every amount a plain run of digits: 1,20,000 / 2k / 1.5 lakh / "two fifty". */
export function normalizeNumbers(input: string): string {
  let t = input.replace(/\b\d{1,3}(?:,\d{2,3})*,\d{3}\b/g, (m) => m.replace(/,/g, ''));
  t = wordsToDigits(t);
  t = t.replace(/\ban?\s+(hundred|thousand|lakh|lac|crore)\b/gi, '1 $1');
  t = t.replace(
    /(\d+(?:\.\d+)?)\s*(k|hundred|thousand|lakhs?|lacs?|crores?|cr)\b/gi,
    (_m, n: string, unit: string) => {
      const u = unit.toLowerCase();
      const mult =
        u === 'hundred' ? 100 : u === 'k' || u === 'thousand' ? 1_000 : u.startsWith('l') ? 100_000 : 10_000_000;
      return String(round2(parseFloat(n) * mult));
    },
  );
  return t;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MONTH_NAMES = [
  'jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?',
  'aug(?:ust)?', 'sep(?:t(?:ember)?)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?',
];
const MONTH = `(${MONTH_NAMES.join('|')})`;
const DAYS_FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAYS_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function monthIndex(name: string): number {
  return MONTH_NAMES.findIndex((m) => new RegExp(`^${m}$`, 'i').test(name)) + 1;
}

/** A day and month with no year means the most recent one that is not in the future. */
function resolveDayMonth(day: number, month1: number, year: number | null, today: string): string | null {
  const thisYear = fromISO(today).getFullYear();
  if (year !== null) {
    const y = year < 100 ? 2000 + year : year;
    return makeISO(y, month1, day);
  }
  const candidate = makeISO(thisYear, month1, day);
  if (!candidate) return null;
  return candidate > today ? makeISO(thisYear - 1, month1, day) : candidate;
}

const DATE_MARK = (i: number) => ` \u0000d${i}\u0000 `;
const DATE_MARK_RE = /\u0000d(\d+)\u0000/;
const DATE_MARK_RE_G = /\u0000d\d+\u0000/g;

/**
 * Replaces every date phrase with a marker and returns the dates found. Markers
 * survive the later split on commas, so "Dec 3, 2026" stays one date.
 */
function extractDates(text: string, today: string): { text: string; dates: string[] } {
  const dates: string[] = [];
  const mark = (iso: string | null, original: string): string => {
    if (!iso) return original;
    dates.push(iso);
    return DATE_MARK(dates.length - 1);
  };
  let t = text;

  // A four-digit number after a date is only its year if it is a plausible one;
  // otherwise it is left in the text, where it is probably the amount.
  const thisYear = fromISO(today).getFullYear();
  const dayMonth = (m: string, d: string, mon: string, y: string | undefined): string => {
    const year = y ? Number(y) : null;
    if (year !== null && (year > thisYear || year < thisYear - 5)) {
      const iso = resolveDayMonth(Number(d), monthIndex(mon), null, today);
      return iso ? `${mark(iso, m)} ${y}` : m;
    }
    return mark(resolveDayMonth(Number(d), monthIndex(mon), year, today), m);
  };

  // 3 Dec, 3rd of December 2026
  t = t.replace(
    new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b\\.?(?:,?\\s+(\\d{4})\\b)?`, 'gi'),
    (m, d: string, mon: string, y: string | undefined, offset: number, whole: string) => {
      // "chai 10 may be more" is not the 10th of May
      if (mon.toLowerCase() === 'may' && /^\s+be\b/i.test(whole.slice(offset + m.length))) return m;
      return dayMonth(m, d, mon, y);
    },
  );
  // Dec 3, December 3rd 2026
  t = t.replace(
    new RegExp(`\\b(?:on\\s+)?${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi'),
    (m, mon: string, d: string, y: string | undefined) => dayMonth(m, d, mon, y),
  );
  // 03/12 or 03/12/2026, day first
  t = t.replace(
    /\b(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/g,
    (m, a: string, b: string, y?: string) => {
      if (m.trim() === '24/7') return m;
      let day = Number(a);
      let month = Number(b);
      if (month > 12 && day <= 12) [day, month] = [month, day];
      return mark(resolveDayMonth(day, month, y ? Number(y) : null, today), m);
    },
  );

  t = t.replace(/\b(?:the\s+)?day\s+before\s+yesterday\b|\bparso\b/gi, (m) => mark(addDays(today, -2), m));
  t = t.replace(
    /\b(?:yesterday|yday|yest|last\s+night|kal)\b(?:\s+(?:morning|afternoon|evening|night))?/gi,
    (m) => mark(addDays(today, -1), m),
  );
  t = t.replace(
    /\b(?:today|tonight|this\s+(?:morning|afternoon|evening)|just\s+now|right\s+now|aaj)\b/gi,
    (m) => mark(today, m),
  );
  t = t.replace(/\b(\d{1,3})\s+days?\s+(?:ago|back|before)\b/gi, (m, n: string) => mark(addDays(today, -Number(n)), m));
  t = t.replace(/\b(?:a|one|1)\s+week\s+(?:ago|back)\b|\b(?:last|previous)\s+week\b/gi, (m) => mark(addDays(today, -7), m));

  const dow = weekday(today);
  const weekdayDate = (index: number, prefix: string | undefined): string => {
    const back = (dow - index + 7) % 7;
    if (back === 0) return prefix?.toLowerCase() === 'last' ? addDays(today, -7) : today;
    return addDays(today, -back);
  };
  t = t.replace(
    new RegExp(`\\b(?:(on|last|this|past)\\s+)?(${DAYS_FULL.join('|')})\\b`, 'gi'),
    (m, prefix: string | undefined, day: string) => mark(weekdayDate(DAYS_FULL.indexOf(day.toLowerCase()), prefix), m),
  );
  t = t.replace(
    new RegExp(`\\b(on|last)\\s+(${DAYS_SHORT.join('|')})(?:s|sday|nesday|rs|rsday|urday)?\\b`, 'gi'),
    (m, prefix: string, day: string) => mark(weekdayDate(DAYS_SHORT.indexOf(day.toLowerCase()), prefix), m),
  );
  // "on the 3rd" - a day of this month, or last month if that day is still ahead
  t = t.replace(/\bon\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/gi, (m, d: string) => {
    const base = fromISO(today);
    const day = Number(d);
    const thisMonth = makeISO(base.getFullYear(), base.getMonth() + 1, day);
    if (thisMonth && thisMonth <= today) return mark(thisMonth, m);
    const prev = fromISO(addMonths(today, -1));
    return mark(makeISO(prev.getFullYear(), prev.getMonth() + 1, day), m);
  });

  return { text: t, dates };
}

// ---------------------------------------------------------------------------
// Payment method
// ---------------------------------------------------------------------------

const METHOD_PATTERNS: [RegExp, PaymentMethod][] = [
  [/\b(?:(?:via|by|using|with|through|thru|on|in|from)\s+)?(?:my\s+)?(?:google\s*pay|g\s?pay|phone\s?pe|paytm|bhim|upi)\b/i, 'upi'],
  [/\b(?:(?:via|by|using|with|through|thru|on|in|from)\s+)?(?:my\s+)?(?:credit|debit)\s+card\b/i, 'card'],
  [/\b(?:via|by|using|with|through|thru|on)\s+(?:my\s+)?card\b/i, 'card'],
  [/\b(?:(?:via|by|using|with|through|thru|in)\s+)?cash\b(?!\s*back)/i, 'cash'],
  [/\b(?:(?:via|by|using|with|through|thru)\s+)?(?:net\s?banking|bank\s+transfer|neft|imps|rtgs)\b/i, 'bank'],
  [/\b(?:(?:via|by|using|with|through|thru|from)\s+)?(?:my\s+)?(?:amazon\s+pay|wallet)\b/i, 'wallet'],
];

function extractMethod(text: string): { text: string; method?: PaymentMethod } {
  for (const [re, method] of METHOD_PATTERNS) {
    if (re.test(text)) return { text: text.replace(re, ' '), method };
  }
  return { text };
}

// ---------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------

const CUR_PRE = '(?:₹|rs\\.?|inr|\\$|usd|€|eur|£|gbp|aed|sgd)';
const CUR_POST = '(?:\\/-|rs\\.?|rupees?|rupaye|rupay|bucks|inr|₹|dollars?|usd|\\$|€|euros?|£|pounds?|quid|aed|dirhams?)';
// A bare number must not be glued to a word ("v2", "covid-19").
const AMOUNT_RE = new RegExp(
  `(?:(?<![a-z])(${CUR_PRE})\\s*|(?<![\\w.])(?<![a-z]-))(\\d+(?:\\.\\d{1,2})?)(?![\\d.]*\\d)(\\s*${CUR_POST}(?![a-z]))?`,
  'gi',
);
/** A number followed by one of these is a quantity, a time or an ordinal, not money. */
const UNIT_AFTER = /^\s*-?\s*(?:%|(?:kgs?|kilos?|g|gm|gms|grams?|ltrs?|litres?|liters?|ml|kms?|pcs?|pieces?|people|persons?|pax|guys|friends|days?|nights?|hours?|hrs?|mins?|minutes?|months?|weeks?|years?|yrs?|x|times|items?|plates?|cups?|glasses|bottles?|packets?|packs?|dozen|tickets?|seats?|gb|mb|tb|percent|st|nd|rd|th|am|pm|bhk)\b)/i;
const TRIGGER_BEFORE = /(?:\bfor|\bpaid|\bspent|\bcost|\bcosts|\bworth|\btotal|\bbill|@|=|:)\s*$/i;

interface Candidate {
  value: number;
  start: number;
  end: number;
  hasCurrency: boolean;
  triggered: boolean;
  /** A small bare number followed by a word: "2 coffees". */
  quantityLike: boolean;
  /** A bare 2000-2099, which is more often a year than a price. */
  yearLike: boolean;
}

function findCandidates(text: string): Candidate[] {
  const out: Candidate[] = [];
  AMOUNT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = AMOUNT_RE.exec(text))) {
    const value = parseFloat(m[2]);
    const hasCurrency = Boolean(m[1] || m[3]);
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (!(value > 0) || m[2].replace('.', '').length > 9) continue;
    if (!hasCurrency) {
      if (UNIT_AFTER.test(after)) continue;
      if (/^[a-z]/i.test(after)) continue; // glued to letters: "4g", "2bhk"
      if (/(?:(?:^|[\s\d])[x×*]|#)\s*$/i.test(before)) continue; // "x2", "#4"
    }
    const quantityLike = !hasCurrency && value < 10 && Number.isInteger(value) && /^\s+[a-z]/i.test(after);
    out.push({
      value,
      start: m.index,
      end: m.index + m[0].length,
      hasCurrency,
      triggered: TRIGGER_BEFORE.test(before),
      quantityLike,
      yearLike: !hasCurrency && Number.isInteger(value) && value >= 2000 && value <= 2099,
    });
  }
  return out;
}

function best(cands: Candidate[]): Candidate {
  return [...cands].sort((a, b) => {
    if (a.hasCurrency !== b.hasCurrency) return a.hasCurrency ? -1 : 1;
    if (a.yearLike !== b.yearLike) return a.yearLike ? 1 : -1;
    if (a.triggered !== b.triggered) return a.triggered ? -1 : 1;
    return b.value - a.value;
  })[0];
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

const LEADING = /^(?:i|we|i've|have|just|also|then|and|spent|spend|paid|pay|payed|bought|buy|got|had|ordered|purchased|took|gave|did|was|for|on|at|to|in|a|an|the|my|some|of|worth|cost|costs|total|around|about|approx|approximately|nearly|almost|only)\b[\s,.:;-]*/i;
const TRAILING = /[\s,.:;-]*\b(?:for|on|at|to|in|of|via|by|using|with|from|and|was|is|were|cost|costs|costed|worth|around|about|approx|only|paid|spent|total|the)$/i;
const EDGE_JUNK_START = /^[\s,;:.\-–—=@+&()/]+/;
const EDGE_JUNK_END = /[\s,;:.\-–—=@+&()/]+$/;

export function cleanNote(raw: string): string {
  let t = raw
    .replace(DATE_MARK_RE_G, ' ')
    .replace(/[₹$€£]/g, ' ')
    .replace(/\/-/g, ' ')
    .replace(/\b(?:rs\.?|rupees?|inr|bucks)(?![a-z])/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let prev = '';
  while (prev !== t) {
    prev = t;
    t = t.replace(EDGE_JUNK_START, '').replace(EDGE_JUNK_END, '');
    t = t.replace(LEADING, '').replace(TRAILING, '');
  }
  if (t.length > 60) t = `${t.slice(0, 57).trimEnd()}…`;
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

interface Segment {
  text: string;
  date?: string;
  method?: PaymentMethod;
  cands: Candidate[];
}

function prepareSegment(raw: string, dates: string[]): Segment {
  let text = raw;
  let date: string | undefined;
  const dm = DATE_MARK_RE.exec(text);
  if (dm) date = dates[Number(dm[1])];
  text = text.replace(DATE_MARK_RE_G, ' ');
  const withMethod = extractMethod(text);
  return { text: withMethod.text, date, method: withMethod.method, cands: findCandidates(withMethod.text) };
}

const DELIMITER = /(\s*(?:,|;|\n|&|\+|\band\b|\bplus\b|\bthen\b|\balso\b)\s*)/i;

interface Draft {
  amount: number;
  noteSource: string;
  date?: string;
  method?: PaymentMethod;
}

/** One segment may hold several expenses with nothing between them: "coffee 150 auto 80". */
function draftsFromSegment(seg: Segment): Draft[] {
  const real = seg.cands.filter((c) => !c.quantityLike);
  if (real.length === 0) return [];
  const base = { date: seg.date, method: seg.method };

  if (real.length >= 2) {
    const ordered = [...real].sort((a, b) => a.start - b.start);
    const pieces: string[] = [seg.text.slice(0, ordered[0].start)];
    for (let i = 0; i < ordered.length; i++) {
      const until = i + 1 < ordered.length ? ordered[i + 1].start : seg.text.length;
      pieces.push(seg.text.slice(ordered[i].end, until));
    }
    // pieces[0] is before the first amount; pieces[i + 1] follows amount i.
    const itemFirst = cleanNote(pieces[0]) !== '';
    const notes = ordered.map((_c, i) => (itemFirst ? pieces[i] : pieces[i + 1]));
    if (itemFirst) notes[notes.length - 1] += ` ${pieces[pieces.length - 1]}`;
    if (notes.every((n) => cleanNote(n) !== '')) {
      return ordered.map((c, i) => ({ amount: c.value, noteSource: notes[i], ...base }));
    }
  }

  const chosen = best(real);
  const noteSource = `${seg.text.slice(0, chosen.start)} ${seg.text.slice(chosen.end)}`;
  return [{ amount: chosen.value, noteSource, ...base }];
}

function parseExpenses(text: string, ctx: ParseContext): ParsedExpense[] {
  let t = normalizeNumbers(text);
  // Clock times are never amounts.
  t = t.replace(/\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, ' ').replace(/\b(?:at\s+)?\d{1,2}:\d{2}\b/g, ' ');
  const { text: marked, dates } = extractDates(t, ctx.today);

  const parts = marked.split(DELIMITER);
  // parts alternates text, delimiter, text, ... Group text with no amount into a neighbour.
  const groups: string[] = [];
  let pending = '';
  for (let i = 0; i < parts.length; i += 2) {
    const piece = parts[i];
    const joiner = i > 0 ? parts[i - 1] : '';
    const hasAmount = findCandidates(extractMethod(piece.replace(DATE_MARK_RE_G, ' ')).text).some((c) => !c.quantityLike);
    if (hasAmount) {
      groups.push(pending ? pending + joiner + piece : piece);
      pending = '';
    } else if (pending) {
      pending += joiner + piece;
    } else if (groups.length > 0 && cleanNote(piece) !== '' && !startsNewItem(parts, i)) {
      groups[groups.length - 1] += joiner + piece;
    } else {
      pending = piece;
    }
  }
  if (pending && groups.length > 0) groups[groups.length - 1] += ` ${pending}`;

  const segments = (groups.length > 0 ? groups : [marked]).map((g) => prepareSegment(g, dates));
  let drafts = segments.flatMap(draftsFromSegment);

  // A message with one lone small number ("5 chai") still means an amount.
  if (drafts.length === 0) {
    const whole = prepareSegment(marked, dates);
    if (whole.cands.length === 1) {
      const c = whole.cands[0];
      drafts = [{
        amount: c.value,
        noteSource: `${whole.text.slice(0, c.start)} ${whole.text.slice(c.end)}`,
        date: whole.date,
        method: whole.method,
      }];
    }
  }

  // A date or payment method said once applies to everything in the message.
  const distinctDates = [...new Set(dates)];
  const sharedDate = distinctDates.length === 1 ? distinctDates[0] : undefined;
  const methods = [...new Set(segments.map((s) => s.method).filter(Boolean))];
  const sharedMethod = methods.length === 1 ? methods[0] : undefined;

  return drafts.map((d) => {
    const note = cleanNote(d.noteSource);
    const date = d.date ?? sharedDate ?? ctx.today;
    return {
      amount: round2(d.amount),
      note: note || 'Expense',
      category: classify(note, ctx.learned),
      date: date > ctx.today ? ctx.today : date,
      method: d.method ?? sharedMethod,
    };
  });
}

/** True when the piece at `index` is followed by a piece that carries an amount. */
function startsNewItem(parts: string[], index: number): boolean {
  for (let i = index + 2; i < parts.length; i += 2) {
    const next = parts[i].replace(DATE_MARK_RE_G, ' ');
    if (findCandidates(next).some((c) => !c.quantityLike)) return true;
    if (cleanNote(next) !== '') return false;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

interface Range {
  from: string;
  to: string;
  label: string;
  reportType?: PeriodType;
  /** The text with the range phrase removed. */
  rest: string;
}

function findRange(lower: string, ctx: ParseContext): Range | null {
  const { today, weekStart } = ctx;
  const week = periodOf('week', today, weekStart);
  const month = periodOf('month', today, weekStart);
  const tests: [RegExp, (m: RegExpExecArray) => Omit<Range, 'rest'> | null][] = [
    [/\b(?:the\s+)?day\s+before\s+yesterday\b/, () => ({ from: addDays(today, -2), to: addDays(today, -2), label: 'the day before yesterday' })],
    [/\byesterday\b/, () => ({ from: addDays(today, -1), to: addDays(today, -1), label: 'yesterday' })],
    [/\b(?:today|so far today|aaj)\b/, () => ({ from: today, to: today, label: 'today' })],
    [/\b(?:last|past|previous)\s+(\d{1,3})\s+days?\b/, (m) => ({ from: addDays(today, -(Number(m[1]) - 1)), to: today, label: `in the last ${m[1]} days` })],
    [/\b(?:last|previous|past)\s+week\b/, () => { const p = shiftPeriod(week, -1); return { from: p.start, to: p.end, label: 'last week', reportType: 'week' as const }; }],
    [/\b(?:this|current|the)\s+week\b|\bweekly\b|\bweek\b/, () => ({ from: week.start, to: week.end, label: 'this week', reportType: 'week' as const })],
    [/\b(?:last|previous|past)\s+month\b/, () => { const p = shiftPeriod(month, -1); return { from: p.start, to: p.end, label: 'last month', reportType: 'month' as const }; }],
    [/\b(?:this|current|the)\s+month\b|\bmonthly\b|\bmonth\b/, () => ({ from: month.start, to: month.end, label: 'this month', reportType: 'month' as const })],
    [/\b(?:this|current)\s+year\b/, () => ({ from: `${today.slice(0, 4)}-01-01`, to: today, label: 'this year' })],
    [new RegExp(`\\b(?:in\\s+|for\\s+|during\\s+)?${MONTH}\\b(?:\\s+(\\d{4}))?`), (m) => {
      if (m[1] === 'may' && !/\b(?:in|for|during)\s+may\b/.test(lower)) return null;
      const year = m[2] ? Number(m[2]) : fromISO(today).getFullYear();
      let start = makeISO(year, monthIndex(m[1]), 1);
      if (!start) return null;
      if (!m[2] && start > today) start = makeISO(year - 1, monthIndex(m[1]), 1)!;
      return { from: startOfMonth(start), to: endOfMonth(start), label: `in ${formatMonthYear(start)}`, reportType: 'month' as const };
    }],
  ];
  for (const [re, build] of tests) {
    const m = re.exec(lower);
    if (!m) continue;
    const range = build(m);
    if (range) return { ...range, rest: lower.replace(re, ' ') };
  }
  return null;
}

const QUERY_FILLER = /\b(?:how|much|many|did|do|does|have|has|i|we|i've|spend|spent|spending|expenses?|what|what's|whats|is|are|was|were|my|the|total|show|me|list|tell|give|on|for|at|in|of|from|so|far|all|money|amount|kitna|kharcha|and|a|an|to|go|went|where|biggest|largest|highest|costliest|most|expensive|top|report|summary|recap|breakdown|please|pls|this|that|it|up|till|now|overall|altogether)\b/g;

/** A single named day in a question: "on monday", "on 3 dec". */
function findDay(lower: string, ctx: ParseContext): Range | null {
  const { text, dates } = extractDates(lower, ctx.today);
  if (dates.length === 0) return null;
  const day = dates[0];
  return { from: day, to: day, label: `on ${formatShort(day)}`, rest: text.replace(DATE_MARK_RE_G, ' ') };
}

function parseQuery(lower: string, ctx: ParseContext): Query {
  const range = findRange(lower, ctx) ?? findDay(lower, ctx);
  const month = periodOf('month', ctx.today, ctx.weekStart);

  if (REPORT_RE.test(lower)) {
    const reportType: PeriodType = range?.reportType ?? 'week';
    const period = periodOf(reportType, range?.from ?? ctx.today, ctx.weekStart);
    const label = range?.label ?? 'this week';
    return { type: 'report', from: period.start, to: period.end, label, reportType };
  }

  const from = range?.from ?? month.start;
  const to = range?.to ?? month.end;
  const label = range?.label ?? 'this month';
  const rest = range?.rest ?? lower;

  const type = /\b(?:biggest|largest|highest|costliest|most expensive|top)\b/.test(lower) ? 'biggest' : 'total';
  const subject = rest.replace(/[?!.,]/g, ' ').replace(QUERY_FILLER, ' ').replace(/\s+/g, ' ').trim();
  const category = subject ? categoryFromName(subject) : null;
  if (category) return { type, from, to, label, category };
  if (subject) return { type, from, to, label, search: subject };
  return { type, from, to, label };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const UNDO_RE = /^(?:undo|oops|scratch that|(?:delete|remove|cancel)\s+(?:the\s+|my\s+)?(?:last|previous)(?:\s+(?:one|entry|expense|entries|expenses))?)\b/;
const HELP_RE = /^(?:help|\?+$|what can (?:you|i) (?:do|say|ask)|how (?:do|does) (?:i|this|it) (?:work|use))/;
const QUESTION_RE = /\?\s*$|^(?:how much|how many|what|what's|whats|kitna|where did)\b|\bhow much\b/;
/** These open a question only when the message carries no amount ("show tickets 500" is an expense). */
const SOFT_QUESTION_RE = /^(?:show|list|total|tell me|give me)\b/;
const REPORT_RE = /\b(?:report|summary|recap|breakdown)\b/;
const INCOME_RE = /\b(?:salary|stipend|received|credited|got paid|refund(?:ed)?|cashback|reimburse(?:d|ment)?|income|earned|bonus|pocket money)\b/;
const SPEND_VERB_RE = /\b(?:paid|spent|gave|bought|sent|pay)\b/;

export function parseMessage(text: string, ctx: ParseContext): Parsed {
  const raw = text.trim();
  if (!raw) return { kind: 'unknown' };
  const lower = raw.toLowerCase();

  if (!ctx.forceExpense) {
    if (UNDO_RE.test(lower)) return { kind: 'undo' };
    if (HELP_RE.test(lower)) return { kind: 'help' };

    const cands = findCandidates(normalizeNumbers(lower));
    const hasMarkedAmount = cands.some((c) => c.hasCurrency);
    const hasNoAmount = cands.every((c) => c.quantityLike);
    if (QUESTION_RE.test(lower) && !hasMarkedAmount) return { kind: 'query', query: parseQuery(lower, ctx) };
    if ((SOFT_QUESTION_RE.test(lower) || REPORT_RE.test(lower)) && hasNoAmount) {
      return { kind: 'query', query: parseQuery(lower, ctx) };
    }
  }

  const items = parseExpenses(raw, ctx);

  if (!ctx.forceExpense) {
    if (items.length > 0 && INCOME_RE.test(lower) && !SPEND_VERB_RE.test(lower)) return { kind: 'income' };
    // "this week", "last month" on their own are a question about the total.
    if (items.length === 0 && findRange(lower, ctx)) return { kind: 'query', query: parseQuery(lower, ctx) };
  }

  return items.length > 0 ? { kind: 'expenses', items } : { kind: 'unknown' };
}
