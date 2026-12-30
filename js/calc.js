// Safe math expression evaluator (recursive-descent parser, zero eval / Function)
// plus lightweight developer & everyday unit/timestamp/color converters.

const CONSTANTS = {
    pi: Math.PI,
    e: Math.E,
};

const FUNCTIONS = {
    sqrt: Math.sqrt,
    abs: Math.abs,
    round: Math.round,
    floor: Math.floor,
    ceil: Math.ceil,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    log: Math.log10,
    ln: Math.log,
};

function tokenize(input) {
    const tokens = [];
    let i = 0;
    while (i < input.length) {
        const ch = input[i];
        if (/\s/.test(ch)) {
            i++;
            continue;
        }
        if (ch === ',') {
            // Allow thousands separators inside numbers like 1,000
            i++;
            continue;
        }
        if (/[0-9.]/.test(ch)) {
            let numStr = '';
            let seenDot = false;
            while (i < input.length && (/[0-9]/.test(input[i]) || input[i] === '.' || input[i] === '_')) {
                if (input[i] === '_') {
                    i++;
                    continue;
                }
                if (input[i] === '.') {
                    if (seenDot) throw new Error('Invalid number');
                    seenDot = true;
                }
                numStr += input[i++];
            }
            if (numStr === '.') throw new Error('Invalid number');
            const val = Number(numStr);
            if (!Number.isFinite(val)) throw new Error('Invalid number');
            tokens.push({ type: 'number', value: val });
            continue;
        }
        if (/[a-zA-Z]/.test(ch)) {
            let ident = '';
            while (i < input.length && /[a-zA-Z]/.test(input[i])) {
                ident += input[i++].toLowerCase();
            }
            tokens.push({ type: 'ident', value: ident });
            continue;
        }
        if ('+-*/%^()'.includes(ch)) {
            tokens.push({ type: 'op', value: ch });
            i++;
            continue;
        }
        throw new Error(`Unexpected character: ${ch}`);
    }
    return tokens;
}

/**
 * Evaluates a mathematical expression safely without eval() or new Function().
 * Grammar:
 *   expr   := term (('+' | '-') term)*
 *   term   := unary (('*' | '/' | '%') unary)*
 *   unary  := ('+' | '-') unary | power
 *   power  := primary ('^' unary)?
 *   primary:= NUMBER | CONST | FUNC '(' expr ')' | '(' expr ')'
 */
export function evaluateMath(expression) {
    const tokens = tokenize(expression);
    if (tokens.length === 0) throw new Error('Empty expression');

    let pos = 0;
    const peek = () => tokens[pos] || null;
    const consume = () => tokens[pos++];

    function parseExpr() {
        let left = parseTerm();
        while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
            const op = consume().value;
            const right = parseTerm();
            left = op === '+' ? left + right : left - right;
        }
        return left;
    }

    function parseTerm() {
        let left = parseUnary();
        while (peek()?.type === 'op' && ['*', '/', '%'].includes(peek().value)) {
            const op = consume().value;
            const right = parseUnary();
            if (op === '*') left *= right;
            else if (op === '/') {
                if (right === 0) throw new Error('Division by zero');
                left /= right;
            } else {
                if (right === 0) throw new Error('Modulo by zero');
                left %= right;
            }
        }
        return left;
    }

    function parseUnary() {
        if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
            const op = consume().value;
            const val = parseUnary();
            return op === '-' ? -val : val;
        }
        return parsePower();
    }

    function parsePower() {
        const base = parsePrimary();
        if (peek()?.type === 'op' && peek().value === '^') {
            consume();
            const exp = parseUnary();
            return Math.pow(base, exp);
        }
        return base;
    }

    function parsePrimary() {
        const tok = peek();
        if (!tok) throw new Error('Unexpected end of expression');

        if (tok.type === 'number') {
            consume();
            return tok.value;
        }

        if (tok.type === 'ident') {
            consume();
            if (Object.hasOwn(CONSTANTS, tok.value)) {
                return CONSTANTS[tok.value];
            }
            if (Object.hasOwn(FUNCTIONS, tok.value)) {
                const next = consume();
                if (!next || next.type !== 'op' || next.value !== '(') {
                    throw new Error(`Expected '(' after ${tok.value}`);
                }
                const arg = parseExpr();
                const close = consume();
                if (!close || close.type !== 'op' || close.value !== ')') {
                    throw new Error(`Expected ')' after argument to ${tok.value}`);
                }
                return FUNCTIONS[tok.value](arg);
            }
            throw new Error(`Unknown identifier: ${tok.value}`);
        }

        if (tok.type === 'op' && tok.value === '(') {
            consume();
            const val = parseExpr();
            const close = consume();
            if (!close || close.type !== 'op' || close.value !== ')') {
                throw new Error('Unmatched parenthesis');
            }
            return val;
        }

        throw new Error(`Unexpected token: ${tok.value}`);
    }

    const result = parseExpr();
    if (pos < tokens.length) {
        throw new Error('Unexpected trailing input');
    }
    if (!Number.isFinite(result)) {
        throw new Error('Result is not finite');
    }
    return roundFloat(result);
}

function roundFloat(num) {
    // Eliminate floating-point noise like 0.1 + 0.2 = 0.30000000000000004
    const rounded = Number(num.toPrecision(12));
    return Object.is(rounded, -0) ? 0 : rounded;
}

const LENGTH_TO_METERS = {
    mm: 0.001, cm: 0.01, m: 1, km: 1000,
    in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344,
};

const WEIGHT_TO_GRAMS = {
    mg: 0.001, g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237, lbs: 453.59237,
};

const DATA_TO_BYTES = {
    b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12,
    kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4,
};

const TIME_TO_SECONDS = {
    ms: 0.001, s: 1, sec: 1, secs: 1,
    m: 60, min: 60, mins: 60,
    h: 3600, hr: 3600, hrs: 3600,
    d: 86400, day: 86400, days: 86400,
    w: 604800, wk: 604800,
};

const CSS_TO_PX = {
    px: 1, rem: 16, em: 16, pt: 4 / 3,
};

function convertUnit(value, fromRaw, toRaw) {
    const from = fromRaw.toLowerCase();
    const to = toRaw.toLowerCase();

    // Temperature
    if (['c', 'f', 'k'].includes(from) && ['c', 'f', 'k'].includes(to)) {
        let c = value;
        if (from === 'f') c = (value - 32) * (5 / 9);
        else if (from === 'k') c = value - 273.15;
        let out = c;
        if (to === 'f') out = c * (9 / 5) + 32;
        else if (to === 'k') out = c + 273.15;
        return { value: roundFloat(out), unit: `°${to.toUpperCase()}`.replace('°K', 'K') };
    }

    const tables = [
        [LENGTH_TO_METERS, false],
        [WEIGHT_TO_GRAMS, false],
        [DATA_TO_BYTES, true],
        [TIME_TO_SECONDS, false],
        [CSS_TO_PX, false],
    ];

    for (const [table, upper] of tables) {
        if (Object.hasOwn(table, from) && Object.hasOwn(table, to)) {
            const out = (value * table[from]) / table[to];
            return { value: roundFloat(out), unit: upper ? to.toUpperCase() : to };
        }
    }
    return null;
}

function tryColorConvert(expr) {
    const hexMatch = expr.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
        let hex = hexMatch[1];
        if (hex.length === 3) {
            hex = hex.split('').map((c) => c + c).join('');
        }
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const formatted = `rgb(${r}, ${g}, ${b})`;
        return { display: formatted, copyValue: formatted, color: `#${hex.toLowerCase()}`, label: 'Color' };
    }
    const rgbMatch = expr.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i);
    if (rgbMatch) {
        const [r, g, b] = [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
        if ([r, g, b].every((n) => n >= 0 && n <= 255)) {
            const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
            return { display: hex, copyValue: hex, color: hex, label: 'Color' };
        }
    }
    return null;
}

function tryTimestampConvert(expr) {
    if (expr.toLowerCase() === 'now') {
        const ms = Date.now();
        const sec = Math.floor(ms / 1000);
        return { display: `${sec} (${new Date(ms).toISOString()})`, copyValue: String(sec), label: 'Unix Timestamp' };
    }
    if (/^\d{10}$/.test(expr)) {
        const ms = Number(expr) * 1000;
        const iso = new Date(ms).toISOString();
        return { display: iso, copyValue: iso, label: 'Unix Timestamp (s)' };
    }
    if (/^\d{13}$/.test(expr)) {
        const ms = Number(expr);
        const iso = new Date(ms).toISOString();
        return { display: iso, copyValue: iso, label: 'Unix Timestamp (ms)' };
    }
    return null;
}

function tryDurationSumConvert(expr) {
    // e.g. "2h 30m in min" or "1h 15m to s"
    const match = expr.match(/^((?:\d+(?:\.\d+)?\s*[a-z]+\s*)+)\s+(?:to|in)\s+([a-z]+)$/i);
    if (!match) return null;
    const toUnit = match[2].toLowerCase();
    if (!Object.hasOwn(TIME_TO_SECONDS, toUnit)) return null;
    const partRegex = /(\d+(?:\.\d+)?)\s*([a-z]+)/gi;
    let totalSec = 0;
    let count = 0;
    let m;
    while ((m = partRegex.exec(match[1])) !== null) {
        const u = m[2].toLowerCase();
        if (!Object.hasOwn(TIME_TO_SECONDS, u)) return null;
        totalSec += Number(m[1]) * TIME_TO_SECONDS[u];
        count++;
    }
    if (count < 2) return null;
    const val = roundFloat(totalSec / TIME_TO_SECONDS[toUnit]);
    return { display: `${val} ${toUnit}`, copyValue: String(val), label: 'Duration Conversion' };
}

function tryUnitConvert(expr) {
    const duration = tryDurationSumConvert(expr);
    if (duration) return duration;

    const match = expr.match(/^(-?\d+(?:\.\d+)?)\s*°?([a-z]+)\s+(?:to|in)\s+°?([a-z]+)$/i);
    if (!match) return null;
    const val = Number(match[1]);
    const converted = convertUnit(val, match[2], match[3]);
    if (!converted) return null;
    const text = `${converted.value} ${converted.unit}`;
    return { display: text, copyValue: text, label: 'Conversion' };
}

/**
 * Evaluates a `=` command input: math, unit conversion, timestamp, or color.
 * Returns { ok, label, display, copyValue, color? }.
 */
export function evaluateExpression(rawInput) {
    const expr = (rawInput || '').trim();
    if (!expr) {
        return { ok: false, label: 'Calculator', display: 'Try = 128 * 4, = 24px to rem, = #0a84ff, or = now', copyValue: '' };
    }

    const color = tryColorConvert(expr);
    if (color) return { ok: true, ...color };

    const ts = tryTimestampConvert(expr);
    if (ts) return { ok: true, ...ts };

    const conv = tryUnitConvert(expr);
    if (conv) return { ok: true, ...conv };

    try {
        const value = evaluateMath(expr);
        const copyValue = String(value);
        return { ok: true, label: 'Calculation', display: copyValue, copyValue };
    } catch (err) {
        return { ok: false, label: 'Calculator', display: err.message || 'Invalid expression', copyValue: '' };
    }
}
