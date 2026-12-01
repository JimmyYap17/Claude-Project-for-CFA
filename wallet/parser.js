// Turns a spoken or typed sentence into draft expenses, entirely on the device.
//   "Lunch $12.50, Grab 8 and kopi 1.80 yesterday"
//   → [{amount: 12.5, note: "Lunch", category: "food", ...}, ...]
// No network, no AI: number parsing + a keyword dictionary + what the user has taught it.

export const CATEGORIES = [
  { id: "food", name: "Food & Drinks", emoji: "🍜" },
  { id: "groceries", name: "Groceries", emoji: "🛒" },
  { id: "transport", name: "Transport", emoji: "🚇" },
  { id: "shopping", name: "Shopping", emoji: "🛍️" },
  { id: "bills", name: "Bills & Utilities", emoji: "🧾" },
  { id: "home", name: "Housing", emoji: "🏠" },
  { id: "fun", name: "Entertainment", emoji: "🎬" },
  { id: "health", name: "Health & Fitness", emoji: "💊" },
  { id: "personal", name: "Personal Care", emoji: "💇" },
  { id: "travel", name: "Travel", emoji: "✈️" },
  { id: "education", name: "Education", emoji: "📚" },
  { id: "family", name: "Gifts & Family", emoji: "🎁" },
  { id: "other", name: "Other", emoji: "📦" },
  { id: "income", name: "Income", emoji: "💰" },
];
export const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

// Singapore-flavoured starter dictionary. Longer phrases win over shorter ones,
// so "grabfood" is Food even though "grab" is Transport.
const KEYWORDS = {
  food: "food meal lunch dinner breakfast brunch supper snack snacks coffee kopi teh tea milo bubble tea bbt boba drink drinks juice hawker kopitiam food court coffee shop chicken rice nasi lemak laksa prata roti bak kut teh mee pok char kway teow hokkien mee wanton mee ban mian yong tau foo economic rice cai fan mala hotpot dim sum ramen sushi pizza burger mcdonalds mcdonald's mcd kfc subway starbucks ya kun toast box old chang kee jollibee koi liho gong cha chagee mixue din tai fung foodpanda deliveroo grabfood grab food restaurant cafe bakery bread cake dessert ice cream beer wine bar drinks durian zi char",
  groceries: "groceries grocery supermarket ntuc fairprice fair price cold storage giant sheng siong don don donki donki redmart wet market market prime supermarket",
  transport: "grab gojek go jek taxi cab comfort delgro tada ryde zig mrt bus train ez-link ezlink simplygo transport petrol fuel shell esso caltex spc parking carpark car park erp toll car wash",
  shopping: "shopee lazada amazon taobao qoo10 uniqlo h&m zara cotton on clothes clothing shirt pants dress shoes sneakers bag ikea daiso muji popular mall shopping courts best denki challenger gadget phone case watch",
  bills: "bill bills electricity water sp services sp group utilities phone bill mobile plan singtel starhub m1 circles simba gomo giga internet wifi broadband fibre insurance premium subscription icloud google one",
  home: "rent rental mortgage hdb housing loan town council conservancy property tax condo maintenance furniture aircon servicing plumber cleaner cleaning",
  fun: "movie movies cinema gv golden village shaw cathay netflix spotify disney youtube premium apple music concert show game games steam playstation nintendo karaoke ktv bowling museum zoo sentosa uss",
  health: "doctor clinic gp polyclinic hospital medicine medication pharmacy dental dentist physio physiotherapy gym fitness yoga pilates classpass anytime fitness vitamins supplements optometrist spectacles contact lenses",
  personal: "haircut barber salon hairdresser nails manicure facial spa massage watsons guardian sephora skincare makeup toiletries shampoo",
  travel: "flight flights air ticket airfare hotel airbnb agoda booking.com klook scoot singapore airlines sia jetstar airasia trip holiday travel visa luggage",
  education: "book books course courses tuition class exam exam fee cfa udemy coursera school fees stationery textbook",
  family: "gift gifts present angpao ang pao ang bao hongbao red packet birthday wedding donation charity parents allowance mum mom dad",
  income: "salary paycheck pay day payday got paid bonus refund refunded cashback dividend dividends interest received income freelance reimbursement reimbursed",
};
const DICT = [];
for (const [cat, words] of Object.entries(KEYWORDS)) {
  // phrases are separated by spaces in the strings above; rebuild known multi-word phrases
  for (const w of splitPhrases(words)) DICT.push([w, cat]);
}
DICT.sort((a, b) => b[0].length - a[0].length);

function splitPhrases(s) {
  const multi = [
    "bubble tea", "food court", "coffee shop", "chicken rice", "nasi lemak", "bak kut teh", "mee pok", "char kway teow", "hokkien mee",
    "wanton mee", "ban mian", "yong tau foo", "economic rice", "cai fan", "dim sum", "ya kun", "toast box", "old chang kee", "din tai fung",
    "grab food", "ice cream", "zi char", "gong cha", "fair price", "cold storage", "sheng siong", "don don donki", "wet market",
    "prime supermarket", "go jek", "car park", "car wash", "cotton on", "best denki", "phone case", "sp services", "sp group",
    "phone bill", "mobile plan", "google one", "housing loan", "town council", "property tax", "aircon servicing", "golden village",
    "youtube premium", "apple music", "anytime fitness", "contact lenses", "air ticket", "singapore airlines", "exam fee",
    "school fees", "ang pao", "ang bao", "red packet", "pay day", "got paid",
  ];
  const out = [];
  let rest = " " + s + " ";
  for (const m of multi) {
    const re = new RegExp(" " + escapeRe(m) + " ", "g");
    if (re.test(rest)) { out.push(m); rest = rest.replace(re, " "); }
  }
  return out.concat(rest.trim().split(/\s+/).filter(Boolean));
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function hasPhrase(text, phrase) {
  // whole words only; plurals count too ("coffees", "lunches")
  return new RegExp("(^|[^a-z0-9])" + escapeRe(phrase) + "(?:s|es)?($|[^a-z0-9])").test(text);
}

// ---------- spoken numbers ----------
const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NUM_WORD = new RegExp("\\b(?:" + [...Object.keys(ONES), ...Object.keys(TENS), "hundred", "thousand", "a hundred", "a thousand"].join("|") + ")(?:[\\s-]+(?:and[\\s-]+)?(?:" + [...Object.keys(ONES), ...Object.keys(TENS), "hundred", "thousand"].join("|") + "))*\\b", "g");
function wordsToNumber(s) {
  let total = 0, cur = 0;
  for (const w of s.replace(/^a /, "one ").split(/[\s-]+/)) {
    if (w === "and") continue;
    if (w in ONES) cur += ONES[w];
    else if (w in TENS) cur += TENS[w];
    else if (w === "hundred") cur = (cur || 1) * 100;
    else if (w === "thousand") { total += (cur || 1) * 1000; cur = 0; }
  }
  return total + cur;
}

function normalize(text) {
  let t = " " + text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ") + " ";
  t = t.replace(/(?:7|seven)[\s-]?(?:eleven|11)\b/g, "zzseveneleven");
  t = t.replace(NUM_WORD, (m) => String(wordsToNumber(m)));
  t = t.replace(/(\d),(\d{3})(?!\d)/g, "$1$2");               // 1,200 → 1200
  t = t.replace(/\b(\d+(?:\.\d+)?)\s?k\b/g, (_, n) => String(parseFloat(n) * 1000)); // 3k → 3000
  t = t.replace(/s\$|sgd\s?(?=\d)/g, "$");                    // S$12, SGD12 → $12
  t = t.replace(/\b\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)/g, " ");  // times aren't amounts
  // "12 dollars and 50 cents", "12 dollars 50", "$12 and 50 cents" → $12.50
  t = t.replace(/\$?(\d+)\s?(?:dollars?|bucks?|sgd)?(?:\s(?:and\s)?)(\d{1,2})\s?cents?\b/g, (_, d, c) => "$" + d + "." + c.padStart(2, "0"));
  t = t.replace(/\$?(\d+)\s?(?:dollars?|bucks?)\s(\d{1,2})\b(?!\s?(?:dollars?|bucks?|\.\d))/g, (_, d, c) => "$" + d + "." + c.padStart(2, "0"));
  t = t.replace(/\b(\d{1,2})\s?cents?\b/g, (_, c) => "$0." + c.padStart(2, "0"));
  t = t.replace(/\$?(\d+(?:\.\d+)?)\s?(?:dollars?|bucks?|sgd)\b/g, "$$$1");  // 12 dollars → $12
  return t;
}

// ---------- dates ----------
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DATE_RE = new RegExp("\\b(?:(day before yesterday)|(yesterday|ytd)|(today|just now|this morning|this afternoon|tonight|just)|(?:last |on |this past )?(" + DAYS.join("|") + "))\\b");
function findDate(text, now) {
  const m = text.match(DATE_RE);
  if (!m) return null;
  const d = new Date(now); d.setHours(12, 0, 0, 0);
  if (m[1]) d.setDate(d.getDate() - 2);
  else if (m[2]) d.setDate(d.getDate() - 1);
  else if (m[4]) { const back = (d.getDay() - DAYS.indexOf(m[4]) + 7) % 7; d.setDate(d.getDate() - back); }
  return { date: d, phrase: m[0] };
}

// ---------- categorising ----------
export function categorise(note, learned = {}) {
  const t = " " + note.toLowerCase() + " ";
  // what the user taught it wins, longest phrase first
  const taught = Object.keys(learned).filter((p) => p && hasPhrase(t, p)).sort((a, b) => b.length - a.length)[0];
  if (taught) return { category: learned[taught], sure: true, why: "learned" };
  for (const [w, cat] of DICT) if (hasPhrase(t, w)) return { category: cat, sure: true, why: w };
  if (/7-eleven|zzseveneleven|cheers/.test(t)) return { category: "food", sure: true, why: "7-eleven" };
  return { category: "other", sure: false, why: "" };
}
export function learnKey(note) {
  return cleanNote(note.toLowerCase()).toLowerCase();
}

const FILLER = new Set(("i i've ive spent spend spending paid pay paying bought buy buying got for on at the a an my me was is it its cost costs "
  + "about around like um uh erm and then also plus just so ok okay oh another one each of to with some in total").split(" "));
const UPPER = new Set("ntuc mrt lrt erp hdb kfc gv sia gp bbt ktv uss sp m1 mcd cpf iras ikea".split(" "));
function cleanNote(s) {
  let words = s.replace(/zzseveneleven/g, "7-Eleven").replace(/[^\p{L}\p{N}&'.\- ]/gu, " ").split(/\s+/).filter(Boolean);
  while (words.length && FILLER.has(words[0].toLowerCase())) words.shift();
  while (words.length && FILLER.has(words[words.length - 1].toLowerCase())) words.pop();
  words = words.filter((w) => !/^\.+$/.test(w));
  const out = words.map((w) => UPPER.has(w.toLowerCase()) ? w.toUpperCase() : w).join(" ").replace(/\s*\.$/, "");
  return out ? out[0].toUpperCase() + out.slice(1) : "";
}

// ---------- main ----------
const AMOUNT = /(\$)?(\d+(?:\.\d{1,2})?)(?!\d)/g;

export function parse(text, { learned = {}, now = new Date() } = {}) {
  if (!text || !text.trim()) return [];
  const norm = normalize(text);
  const globalDate = findDate(norm, now);

  // 1. split into clauses at commas, "and", "then", new lines...
  const clauses = norm.split(/[,;\n]|\.\s|\s(?:and|then|plus|also|after that|n)\s/).map((s) => s.trim()).filter(Boolean);

  // 2. each clause can still hold several amounts ("lunch 12 grab 8"): pair words with amounts
  const items = [];
  let orphan = "";
  for (const clause of clauses) {
    const nums = [...clause.matchAll(AMOUNT)];
    const marked = nums.filter((m) => m[1]);
    const use = marked.length ? marked : nums;   // "2 coffees $9" → only $9 is money
    if (!use.length) {
      // no amount: words belong to the previous item ("12 on lunch and coffee")
      if (items.length) items[items.length - 1].text += " and " + clause; else orphan += " " + clause;
      continue;
    }
    const pieces = [];
    let last = 0;
    for (const m of use) { pieces.push({ text: clause.slice(last, m.index) }); pieces.push({ amount: parseFloat(m[2]) }); last = m.index + m[0].length; }
    pieces.push({ text: clause.slice(last) });
    const amountFirst = !pieces[0].text.replace(/[^a-z]/g, "") || /\b(?:spent|spend|paid|pay|cost|got|received)\s*$/.test(pieces[0].text);
    for (let i = 1; i < pieces.length; i += 2) {
      let words = amountFirst ? pieces[i + 1].text : pieces[i - 1].text;
      if (amountFirst && i === 1) words = pieces[0].text + " " + words;
      if (!amountFirst && i === pieces.length - 2) words += " " + pieces[i + 1].text;
      items.push({ amount: pieces[i].amount, text: words });
    }
    if (orphan && items.length) { items[0].text = orphan + " " + items[0].text; orphan = ""; }
  }

  // 3. tidy each item and categorise it
  return items.filter((it) => it.amount > 0 && it.amount < 1e7).map((it) => {
    const own = findDate(it.text, now);
    const when = own || globalDate;
    let txt = it.text;
    if (own) txt = txt.replace(own.phrase, " ");
    else if (globalDate) txt = txt.replace(globalDate.phrase, " ");
    const income = /\b(?:salary|paycheck|payday|pay day|got paid|bonus|refund|refunded|cashback|dividends?|interest|received|income|reimburs\w*|freelance)\b/.test(txt);
    const note = cleanNote(txt) || (income ? "Income" : "");
    const c = income ? { category: "income", sure: true } : categorise(note, learned);
    return {
      amount: Math.round(it.amount * 100) / 100,
      note,
      category: c.category,
      sure: c.sure,
      type: income ? "income" : "expense",
      date: (when ? when.date : new Date(now)).getTime(),
    };
  });
}
