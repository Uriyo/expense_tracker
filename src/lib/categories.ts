import type { CategoryId } from './types';

export interface Category {
  id: CategoryId;
  name: string;
  /** Words a person might use for the category itself, e.g. in "how much on bills?". */
  aliases: string[];
  /** Words in an expense that point to this category. */
  keywords: string[];
}

/**
 * Order matters twice: it is the display order, and on a keyword tie the earlier
 * category wins. Each category keeps one colour everywhere (see --cat-* in CSS).
 */
export const CATEGORIES: Category[] = [
  {
    id: 'food',
    name: 'Food & drinks',
    aliases: ['food', 'food and drinks', 'eating out', 'dining', 'restaurants', 'drinks'],
    keywords: [
      'lunch', 'dinner', 'breakfast', 'brunch', 'snack', 'coffee', 'chai', 'tea', 'cafe', 'restaurant',
      'pizza', 'burger', 'biryani', 'dosa', 'idli', 'vada', 'samosa', 'momos', 'maggi', 'sandwich',
      'ice cream', 'dessert', 'sweets', 'mithai', 'juice', 'beer', 'drinks', 'bar', 'pub', 'wine',
      'whisky', 'cocktail', 'swiggy', 'zomato', 'eatsure', 'dominos', "domino's", 'mcdonalds',
      "mcdonald's", 'kfc', 'starbucks', 'ccd', 'subway', 'haldiram', 'canteen', 'mess', 'tiffin',
      'dhaba', 'food', 'meal', 'thali', 'paratha', 'shawarma', 'noodles', 'pasta', 'cake', 'bakery',
      'chocolate', 'takeaway', 'takeout', 'pani puri', 'golgappa', 'chaat', 'lassi', 'milkshake',
      'smoothie', 'kebab', 'curry', 'sushi', 'ramen', 'taco', 'fries', 'pastry', 'donut', 'waffle',
      'eating out', 'ate out', 'cold drink', 'soda', 'vada pav', 'pav bhaji', 'chole', 'roll',
    ],
  },
  {
    id: 'groceries',
    name: 'Groceries',
    aliases: ['groceries', 'grocery', 'kirana', 'ration'],
    keywords: [
      'grocery', 'groceries', 'vegetable', 'veggies', 'sabzi', 'sabji', 'fruit', 'milk', 'bread',
      'eggs', 'kirana', 'bigbasket', 'big basket', 'blinkit', 'zepto', 'instamart', 'dmart', 'd-mart',
      'supermarket', 'reliance fresh', 'atta', 'rice', 'dal', 'cooking oil', 'ration', 'provisions',
      'curd', 'paneer', 'chicken', 'mutton', 'fish', 'meat', 'walmart', 'costco', 'tesco', 'aldi',
      'lidl', 'ghee', 'sugar', 'masala', 'onion', 'tomato', 'potato', 'butter', 'cheese',
      'detergent', 'toiletries', 'soap', 'shampoo', 'toothpaste',
    ],
  },
  {
    id: 'transport',
    name: 'Transport',
    aliases: ['transport', 'commute', 'travel to work', 'cabs', 'fuel'],
    keywords: [
      'uber', 'ola', 'rapido', 'auto', 'rickshaw', 'cab', 'taxi', 'metro', 'bus', 'train', 'petrol',
      'diesel', 'fuel', 'cng', 'parking', 'toll', 'fastag', 'bike service', 'car service', 'car wash',
      'puncture', 'tyre', 'namma yatri', 'indrive', 'lyft', 'fare', 'commute', 'ev charging',
      'gas station', 'scooter', 'bike taxi', 'local train', 'ferry', 'tram', 'yulu', 'bounce',
    ],
  },
  {
    id: 'shopping',
    name: 'Shopping',
    aliases: ['shopping', 'clothes', 'gadgets'],
    keywords: [
      'amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'nykaa', 'clothes', 'shirt', 'tshirt',
      't-shirt', 'jeans', 'trousers', 'shoes', 'sneakers', 'sandals', 'dress', 'kurta', 'saree',
      'jacket', 'hoodie', 'watch', 'bag', 'backpack', 'phone', 'mobile', 'laptop', 'tablet',
      'headphones', 'earphones', 'earbuds', 'charger', 'cable', 'electronics', 'furniture', 'ikea',
      'decathlon', 'croma', 'mall', 'shopping', 'gift', 'toy', 'book', 'stationery', 'zara', 'h&m',
      'uniqlo', 'cosmetics', 'makeup', 'perfume', 'sunglasses', 'jewellery', 'jewelry', 'wallet',
      'belt', 'mattress', 'bedsheet', 'curtains', 'utensils', 'appliance', 'keyboard', 'mouse',
      'monitor', 'speaker', 'power bank', 'phone case', 'cover',
    ],
  },
  {
    id: 'home',
    name: 'Home & bills',
    aliases: ['home', 'bills', 'home and bills', 'rent', 'utilities', 'house'],
    keywords: [
      'rent', 'electricity', 'electric bill', 'bijli', 'water bill', 'gas cylinder', 'cylinder',
      'lpg', 'wifi', 'wi-fi', 'internet', 'broadband', 'recharge', 'mobile bill', 'phone bill',
      'postpaid', 'prepaid', 'jio', 'airtel', 'bsnl', 'dth', 'maintenance', 'society', 'maid',
      'cook', 'cleaning', 'laundry', 'dry clean', 'dry cleaning', 'dhobi', 'plumber', 'electrician',
      'carpenter', 'repair', 'emi', 'loan', 'insurance', 'bill', 'urban company', 'pest control',
      'water can', 'water tanker', 'newspaper', 'deposit', 'property tax', 'ironing', 'press wala',
    ],
  },
  {
    id: 'health',
    name: 'Health & care',
    aliases: ['health', 'health and care', 'medical', 'fitness', 'personal care'],
    keywords: [
      'medicine', 'medical', 'pharmacy', 'chemist', 'doctor', 'hospital', 'clinic', 'dentist',
      'checkup', 'check-up', 'lab test', 'blood test', 'apollo', '1mg', 'pharmeasy', 'netmeds',
      'gym', 'cult', 'cultfit', 'yoga', 'physio', 'physiotherapy', 'therapy', 'vitamins', 'protein',
      'supplement', 'haircut', 'salon', 'barber', 'spa', 'massage', 'grooming', 'skincare',
      'tablets', 'consultation', 'vaccine', 'x-ray', 'scan', 'spectacles', 'glasses', 'lenses',
      'parlour', 'parlor', 'facial', 'trimmer', 'sunscreen',
    ],
  },
  {
    id: 'fun',
    name: 'Entertainment',
    aliases: ['entertainment', 'fun', 'movies', 'subscriptions'],
    keywords: [
      'movie', 'cinema', 'pvr', 'inox', 'bookmyshow', 'netflix', 'prime video', 'hotstar',
      'spotify', 'youtube premium', 'subscription', 'game', 'gaming', 'steam', 'playstation', 'xbox',
      'concert', 'party', 'club', 'bowling', 'arcade', 'event', 'ticket', 'outing', 'date night',
      'hobby', 'museum', 'zoo', 'amusement park', 'standup', 'stand-up', 'comedy show', 'gig',
      'karaoke', 'escape room', 'go karting', 'turf', 'cricket', 'football', 'badminton', 'match',
      'jiocinema', 'sonyliv', 'zee5', 'apple music', 'audible', 'kindle',
    ],
  },
  {
    id: 'travel',
    name: 'Travel',
    aliases: ['travel', 'trips', 'trip', 'vacation', 'holiday'],
    keywords: [
      'flight', 'hotel', 'hostel', 'airbnb', 'oyo', 'makemytrip', 'goibibo', 'irctc', 'train ticket',
      'bus ticket', 'flight ticket', 'trip', 'vacation', 'holiday', 'visa', 'passport', 'luggage',
      'resort', 'homestay', 'cleartrip', 'indigo', 'air india', 'vistara', 'akasa', 'redbus',
      'booking.com', 'tour', 'trek', 'sightseeing', 'travel insurance', 'airport', 'tatkal',
      'sleeper', 'boarding', 'lounge', 'forex',
    ],
  },
  {
    id: 'other',
    name: 'Other',
    aliases: ['other', 'misc', 'miscellaneous'],
    keywords: [],
  },
];

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function categoryName(id: CategoryId): string {
  return BY_ID.get(id)?.name ?? 'Other';
}

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && BY_ID.has(value as CategoryId);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole-word match that also accepts a plural: "movie" matches "movies". */
function phraseRe(phrase: string): RegExp {
  return new RegExp(`(?<![a-z0-9])${escapeRe(phrase)}(?:e?s)?(?![a-z0-9])`, 'i');
}

const KEYWORD_INDEX: { id: CategoryId; phrase: string; re: RegExp }[] = CATEGORIES.flatMap((c) =>
  c.keywords.map((phrase) => ({ id: c.id, phrase, re: phraseRe(phrase) })),
);

const ALIAS_INDEX: { id: CategoryId; phrase: string; re: RegExp }[] = CATEGORIES.flatMap((c) =>
  [c.name.toLowerCase(), ...c.aliases].map((phrase) => ({ id: c.id, phrase, re: phraseRe(phrase) })),
);

/**
 * The longest matching phrase wins ("train ticket" beats "train"). On a tie the
 * phrase later in the text wins, because the thing bought usually comes last
 * ("watch movie", "chicken biryani").
 */
function longestMatch(
  text: string,
  index: { id: CategoryId; phrase: string; re: RegExp }[],
): CategoryId | null {
  let best: { id: CategoryId; length: number; at: number } | null = null;
  for (const entry of index) {
    if (best && entry.phrase.length < best.length) continue;
    const match = entry.re.exec(text);
    if (!match) continue;
    if (!best || entry.phrase.length > best.length || match.index > best.at) {
      best = { id: entry.id, length: entry.phrase.length, at: match.index };
    }
  }
  return best?.id ?? null;
}

export function learnedKey(note: string): string {
  return note.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Category for an expense note. What the user taught us beats the keyword list. */
export function classify(text: string, learned: Record<string, CategoryId> = {}): CategoryId {
  const key = learnedKey(text);
  if (learned[key]) return learned[key];

  let bestLearned: { id: CategoryId; length: number } | null = null;
  for (const [phrase, id] of Object.entries(learned)) {
    if (phrase.length < 3 || (bestLearned && phrase.length <= bestLearned.length)) continue;
    if (phraseRe(phrase).test(key)) bestLearned = { id, length: phrase.length };
  }
  if (bestLearned) return bestLearned.id;

  return longestMatch(key, KEYWORD_INDEX) ?? 'other';
}

/** A category the user named directly ("food", "bills"), or null. */
export function categoryFromName(text: string): CategoryId | null {
  return longestMatch(text.toLowerCase(), ALIAS_INDEX);
}
