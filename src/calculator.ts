import type { Attachment } from './attachments';

type Rational = { numerator: bigint; denominator: bigint };
type Filter = { column: string; value: string };
type TablePlan = { csv: string; value: string; multiplier?: string; where?: Filter[]; add?: string };
const zero = { numerator: 0n, denominator: 1n };
const expressionChars = /^[\d.\s()+*/%×÷−-]+$/;

function rational(numerator: bigint, denominator: bigint): Rational {
  if (!denominator) throw new Error('Division by zero is undefined.');
  if (denominator < 0n) return rational(-numerator, -denominator);
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

function add(a: Rational, b: Rational) {
  return rational(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
}

function multiply(a: Rational, b: Rational) {
  return rational(a.numerator * b.numerator, a.denominator * b.denominator);
}

function decimal(value: string) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || value.length > 32) throw new Error('Expected a decimal number.');
  const places = (value.split('.')[1] ?? '').length;
  return rational(BigInt(value.replace('.', '')), 10n ** BigInt(places));
}

function normalize(expression: string) {
  return expression.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-')
    .replace(/%\s+of\s+/gi, '% * ')
    .replace(/\b\d{1,3}(?:,\d{3})+\b/g, (number) => number.replaceAll(',', ''));
}

function evaluate(expression: string): Rational {
  const normalized = normalize(expression);
  if (/[\d.]\s+[\d.]/.test(normalized)) throw new Error('Use an operator between numbers.');
  const input = normalized.replace(/\s+/g, '');
  if (!input || input.length > 240 || !expressionChars.test(input)) throw new Error('Use numbers, parentheses, and +, −, ×, ÷, or %.');
  let index = 0;

  function value(): Rational {
    const sign = input[index];
    if (sign === '+' || sign === '-') {
      index++;
      const next = value();
      return sign === '-' ? { ...next, numerator: -next.numerator } : next;
    }
    let result: Rational;
    if (input[index] === '(') {
      index++;
      result = sum();
      if (input[index++] !== ')') throw new Error('Close each parenthesis in the expression.');
    } else {
      const token = input.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)/)?.[0];
      if (!token) throw new Error('Expected a number or opening parenthesis.');
      index += token.length;
      result = decimal(token);
    }
    if (input[index] === '%') {
      index++;
      result = rational(result.numerator, result.denominator * 100n);
    }
    return result;
  }

  function product() {
    let result = value();
    while (input[index] === '*' || input[index] === '/') {
      const operator = input[index++];
      const next = value();
      result = multiply(result, operator === '/' ? rational(next.denominator, next.numerator) : next);
    }
    return result;
  }

  function sum() {
    let result = product();
    while (input[index] === '+' || input[index] === '-') {
      const operator = input[index++];
      const next = product();
      result = add(result, operator === '-' ? { ...next, numerator: -next.numerator } : next);
    }
    return result;
  }

  const result = sum();
  if (index !== input.length) throw new Error('Use an operator between numbers and parentheses.');
  return result;
}

function format({ numerator, denominator }: Rational): string {
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const whole = magnitude / denominator;
  let remainder = magnitude % denominator;
  let fraction = '';
  for (let i = 0; remainder && i < 12; i++) {
    remainder *= 10n;
    fraction += String(remainder / denominator);
    remainder %= denominator;
  }
  const approximation = `${negative ? '-' : ''}${whole}${fraction ? '.' + fraction : ''}`;
  return remainder ? `${numerator}/${denominator} (≈ ${approximation})` : approximation;
}

export function calculate(expression: string) { return format(evaluate(expression)); }

export function directExpression(text: string) {
  const expression = text.trim().replace(/^(?:what(?: is|'s)|calculate|compute|evaluate)\s+/i, '').replace(/[?=]\s*$/, '').trim();
  const normalized = normalize(expression);
  if (normalized.length <= 240 && expressionChars.test(normalized) && /[+*/%-]/.test(normalized) && /\d/.test(normalized)) return expression;
}

const countWords = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const unitPriceSentence = /^(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+[\p{L}][\p{L}\s'-]{0,38}?\s+(?:cost|at)\s+\$?(\d+(?:\.\d+)?)(?:\s+dollars)?\s+each\b/iu;

export function unitPriceExpression(text: string) {
  // Match the whole request so an extra term never gets silently dropped.
  const wording = text.trim().replace(/\s+/g, ' ');
  const initial = wording.match(unitPriceSentence);
  if (!initial) return;
  const [, count, price] = initial;
  const units = /^\d+$/.test(count) ? count : String(countWords.indexOf(count.toLowerCase()) + 1);
  let total = `${units} * ${price}`;
  let rest = wording.slice(initial[0].length).replace(/^[\s.,]+/, '');
  const fee = rest.match(/^add\s+(?:a\s+)?\$?(\d+(?:\.\d+)?)(?:\s+dollar)?\s+(?:[\p{L}-]+\s+){0,4}fee\b/iu);
  if (fee) {
    total += ` + ${fee[1]}`;
    rest = rest.slice(fee[0].length).replace(/^[\s.,]+/, '');
  }
  const discount = rest.match(/^(?:then\s+)?(?:take|subtract)\s+(\d+(?:\.\d+)?)%\s+off\s+(?:the\s+)?(?:resulting\s+)?total\b/i);
  if (discount) {
    total = `(${total}) * (1 - ${discount[1]}%)`;
    rest = rest.slice(discount[0].length).replace(/^[\s.,]+/, '');
  }
  if ((!rest && (fee || discount)) || /^(?:calculate|compute|what(?: is|'s))\s+(?:the\s+)?(?:exact\s+)?total(?:\s+without rounding)?[?.]?$/i.test(rest)) return total;
}

export function wantsCalculation(text: string, hasCsv: boolean) {
  if (/^(?:write|create|implement|debug|refactor|explain)\b/i.test(text) || /\b(?:write|create|implement) (?:a |an )?(?:function|program|script|calculator)\b/i.test(text)) return false;
  const arithmetic = /\b(?:calculat\w*|compute|sum|average|subtotal|reimbursement|total|combined|altogether|arithmetic|discount|per cent|percent|what is .* times|split .* between)\b/i.test(text) ||
    (hasCsv && /\b(?:spen[dt]|cost|paid|earned|sold)\b/i.test(text));
  const question = /\bhow (?:many|much|far|long|old|fast)\b|\b(?:remaining|left over|apart)\b/i.test(text);
  const numbers = text.match(/\d+(?:\.\d+)?/g)?.length ?? 0;
  return (arithmetic && (hasCsv || numbers > 0)) || (question && (hasCsv || numbers >= 2));
}

export function isCsv({ name }: Pick<Attachment, 'name'>) { return /\.csv$/i.test(name); }

function readCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closedQuote = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++; }
      else if (quoted) { quoted = false; closedQuote = true; }
      else if (!closedQuote && !cell.trim()) { quoted = true; cell = ''; }
      else throw new Error('A CSV field contains an unmatched quote.');
    } else if (quoted) cell += character;
    else if (character === ',') { row.push(cell.trim()); cell = ''; closedQuote = false; }
    else if (character === '\r' || character === '\n') {
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
      closedQuote = false;
      if (character === '\r' && text[index + 1] === '\n') index++;
    } else if (!closedQuote) cell += character;
    else if (!/\s/.test(character)) throw new Error('A quoted CSV field has extra characters after its closing quote.');
  }
  if (quoted) throw new Error('A CSV field contains an unmatched quote.');
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

const cellNumber = /^[$€£]?\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const plainName = (value: string) => value.toLowerCase().replace(/_/g, ' ').trim();
// True when the text names the value as whole words, so "Food" matches "on food?" but not "seafood".
export function names(text: string, value: string) {
  const wanted = plainName(value);
  if (!wanted) return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:[^\\p{L}\\p{N}]|$)`, 'iu').test(plainName(text));
}

// Builds a CSV total from what the question names: the categories it mentions become filters and the
// one numeric column it means becomes the value. Returns nothing when that choice is not clear.
export function inferTablePlan(text: string, file: Attachment): TablePlan | undefined {
  if (file.clipped) return;
  let table: string[][];
  try { table = readCsv(file.text); } catch { return; }
  const [header, ...rows] = table;
  if (!header?.length || !rows.length || rows.some((row) => row.length !== header.length)) return;
  const isNumeric = (index: number) => rows.every((row) => cellNumber.test(row[index].replace(/(\d),(?=\d{3}\b)/g, '$1')));
  const idLike = (name: string) => /^(?:id|#|no|order|order_id|.+_id|year|month|day|date|zip|phone)$/i.test(name.trim());
  const numeric = header.map((_, index) => index).filter((index) => isNumeric(index) && !idLike(header[index]));
  const where: Filter[] = [];
  header.forEach((column, index) => {
    if (isNumeric(index)) return;
    for (const value of new Set(rows.map((row) => row[index]))) if (value && names(text, value)) where.push({ column, value });
  });
  // "Total for seafood" with no seafood rows must not silently become the total of every row.
  if (!where.length && /\b(?:on|for)\s+(?!(?:the\s+)?(?:whole|entire|all|everything|this|that|it|file|csv|table|month|year|period|rows?)\b)(?:the\s+)?\p{L}/iu.test(text)) return;
  const named = numeric.filter((index) => names(text, header[index]));
  const value = named.length === 1 ? named[0] : !named.length && numeric.length === 1 ? numeric[0] : -1;
  if (value < 0) return;
  return { csv: file.name, value: header[value], where };
}

function display(value: string) { return value.replace(/[\\`*_[\]<>]/g, '\\$&'); }

export function calculationAnswer(expression: string) {
  try {
    return `\`${expression.trim()}\` = **${calculate(expression)}**\n\nCalculated locally.`;
  } catch (error) {
    return error instanceof Error ? error.message : 'This expression could not be calculated.';
  }
}

export function tableAnswer(file: Attachment, plan: TablePlan) {
  if (file.clipped) throw new Error('The CSV was clipped. Attach a smaller CSV containing all rows needed for the total.');
  const [header, ...rows] = readCsv(file.text);
  if (!header?.length || !rows.length || rows.some((row) => row.length !== header.length)) throw new Error('The CSV needs a header and complete rows.');
  const columns = header.map((column) => column.toLowerCase());
  if (new Set(columns).size !== columns.length) throw new Error('Use unique CSV column names.');
  const indexFor = (name: string) => {
    const index = columns.indexOf(name.trim().toLowerCase());
    if (index < 0) throw new Error(`The CSV does not contain the column ${name}.`);
    return index;
  };
  const primary = indexFor(plan.value);
  const multiplier = plan.multiplier ? indexFor(plan.multiplier) : -1;
  const filters = (plan.where ?? []).map(({ column, value }) => ({ index: indexFor(column), value }));
  const byColumn = new Map<number, string[]>();
  for (const { index, value } of filters) byColumn.set(index, [...(byColumn.get(index) ?? []), value.trim().toLowerCase()]);
  // Values for the same column are alternatives ("Transport and Rent"); different columns must all match.
  const matching = rows.filter((row) => [...byColumn].every(([index, values]) => values.includes(row[index].toLowerCase())));
  const csvNumber = (cell: string) => decimal(normalize(cell.replace(/^[$€£]\s*/, '')));
  const subtotal = matching.reduce((total, row) => {
    const value = csvNumber(row[primary]);
    return add(total, multiplier < 0 ? value : multiply(value, csvNumber(row[multiplier])));
  }, zero);
  const adjustment = plan.add ? evaluate(plan.add) : zero;
  const total = format(add(subtotal, adjustment));
  const id = columns.findIndex((column) => /^(?:id|order|order_id)$/.test(column));
  const selected = id >= 0 && matching.length ? ` (${matching.slice(0, 12).map((row) => display(row[id])).join(', ')}${matching.length > 12 ? ', …' : ''})` : '';
  const conditions = filters.map(({ index, value }) => `${display(header[index])} = ${display(value)}`).join(', ');
  return `**${total}**\n\nCalculated locally from ${display(file.name)}. ${matching.length} matching ${matching.length === 1 ? 'row' : 'rows'}${selected}.${conditions ? ` Filters: ${conditions}.` : ''}\n\nSubtotal: ${format(subtotal)}.${plan.add ? ` Adjustment: ${format(adjustment)}.` : ''}`;
}

export function readCalculationPlan(output: string): { expression: string } | TablePlan | undefined {
  const json = output.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const value = JSON.parse(json);
    if (typeof value?.expression === 'string' && value.expression.length <= 240 && expressionChars.test(normalize(value.expression))) return { expression: value.expression };
    if (typeof value?.csv !== 'string' || value.csv.length > 160 || typeof value.value !== 'string' || value.value.length > 80) return;
    if (value.multiplier !== undefined && (typeof value.multiplier !== 'string' || value.multiplier.length > 80)) return;
    if (value.add !== undefined && (typeof value.add !== 'string' || value.add.length > 64 || !expressionChars.test(normalize(value.add)))) return;
    if (value.where !== undefined && (!Array.isArray(value.where) || value.where.length > 8 || !value.where.every((filter: Filter | null) =>
      filter && typeof filter.column === 'string' && filter.column.length <= 80 && typeof filter.value === 'string' && filter.value.length <= 160))) return;
    return { csv: value.csv, value: value.value, multiplier: value.multiplier, where: value.where, add: value.add };
  } catch { return; }
}

export function explicitTablePlan(text: string) {
  const statement = text.trim().replace(/[?.]$/, '');
  const match = statement.match(/^(?:calculate\s+)?sum\(([\w-]+)(?:\s*\*\s*([\w-]+))?\)\s+from\s+([^\r\n]+?\.csv)(?:\s+where\s+(.+?))?(?:\s+plus\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+)))?$/i);
  if (!match) return;
  const [, value, multiplier, csv, conditions, adjustment] = match;
  const where: Filter[] = [];
  for (const condition of conditions?.split(/\s+and\s+/i) ?? []) {
    const equal = condition.match(/^([\w-]+)\s*=\s*([^=]+)$/);
    if (!equal || /\bplus\b/i.test(equal[2])) return;
    where.push({ column: equal[1], value: equal[2].trim() });
  }
  return { csv, value, multiplier, where, add: adjustment };
}
