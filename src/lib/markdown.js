// Bold and italic in notes and task titles. Text keeps them the way Todoist
// does, as Markdown: **bold** or __bold__, *italic* or _italic_. Which markers
// pair up follows CommonMark, reading each line on its own. Code spans, web
// addresses, and backslash-escaped characters are left alone, and so is all
// other Markdown. No browser APIs, so test/markdown.test.js runs this in Node.

const MARKER = 1; // a * or _ that makes text bold or italic
const ESCAPE = 2; // the backslash of an escaped character

const ESCAPABLE = /[!-/:-@[-`{-~]/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const WHITESPACE = /[\p{Zs}\t\n\f\r]/u;
const URL = /(?:https?:\/\/|www\.)[^\s<]*/iy;

const isSpace = (c) => !c || WHITESPACE.test(c);
const isPunctuation = (c) => !!c && PUNCTUATION.test(c);

// The whole character (not half a surrogate pair) before or after index i.
function charBefore(s, i) {
    const pair = s.slice(Math.max(0, i - 2), i);
    return /^[\ud800-\udbff][\udc00-\udfff]$/.test(pair) ? pair : s.slice(Math.max(0, i - 1), i);
}
const charAfter = (s, i) => (i < s.length ? String.fromCodePoint(s.codePointAt(i)) : '');

// Whether markers between these characters can start (left) or end (right) bold or italic.
function flanking(before, after) {
    return {
        left: !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before)),
        right: !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after)),
    };
}

function runLength(s, i, char) {
    let n = 0;
    while (s[i + n] === char) n++;
    return n;
}

// Where a code span starting at i ends, or just past its backticks if nothing closes it.
function codeSpanEnd(line, i) {
    const n = runLength(line, i, '`');
    for (let j = line.indexOf('`', i + n); j !== -1; ) {
        const m = runLength(line, j, '`');
        if (m === n) return j + m;
        j = line.indexOf('`', j + m);
    }
    return i + n;
}

// The length of a web address starting at i, which Todoist shows as a link.
function urlLength(line, i) {
    if (i > 0 && !/[\s*_~(]/.test(line[i - 1])) return 0;
    URL.lastIndex = i;
    let url = URL.exec(line)?.[0] ?? '';
    // As on GitHub, punctuation at the end and a ) that closes nothing aren't part of it.
    for (;;) {
        if (/[?!.,:*_~]$/.test(url)) url = url.slice(0, -1);
        else if (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
        else return url.length;
    }
}

// CommonMark's rule of 3: **foo* doesn't make an italic "*foo".
const ruleOf3 = (opener, closer) =>
    (opener.canClose || closer.canOpen) &&
    (opener.length + closer.length) % 3 === 0 &&
    (opener.length % 3 !== 0 || closer.length % 3 !== 0);

/*
    Finds the bold and italic spans in one line that starts at offset in the
    text, as {strong, char, use, from, to}: the text [from, to) is bold (strong)
    or italic, between `use` marker characters on each side. Sets marks for
    markers and escapes.
*/
function parseLine(line, offset, marks, spans) {
    const delims = [];
    for (let i = 0; i < line.length; ) {
        const c = line[i];
        if (c === '\\' && ESCAPABLE.test(line[i + 1] ?? '')) {
            marks[offset + i] = ESCAPE;
            i += 2;
        } else if (c === '`') {
            i = codeSpanEnd(line, i);
        } else if (c === '*' || c === '_') {
            const n = runLength(line, i, c);
            const before = charBefore(line, i);
            const after = charAfter(line, i + n);
            const { left, right } = flanking(before, after);
            delims.push({
                char: c,
                start: i,
                length: n,
                count: n,
                // Markers used up closing spans (from the left) and opening them (from the right).
                usedLeft: 0,
                usedRight: 0,
                active: true,
                // An _ inside a word, as in snake_case, is just an underscore.
                canOpen: c === '*' ? left : left && (!right || isPunctuation(before)),
                canClose: c === '*' ? right : right && (!left || isPunctuation(after)),
            });
            i += n;
        } else {
            i += urlLength(line, i) || 1;
        }
    }

    // CommonMark's "process emphasis", with the same lower bounds on the search for openers.
    const bottoms = new Map();
    for (let ci = 0; ci < delims.length; ci++) {
        const closer = delims[ci];
        if (!closer.active || !closer.canClose) continue;
        while (closer.count > 0) {
            const key = `${closer.char}${closer.canOpen}${closer.length % 3}`;
            const bottom = bottoms.get(key) ?? -1;
            let oi = ci - 1;
            for (; oi > bottom; oi--) {
                const o = delims[oi];
                if (o.active && o.char === closer.char && o.canOpen && !ruleOf3(o, closer)) break;
            }
            if (oi <= bottom) {
                bottoms.set(key, ci - 1);
                if (!closer.canOpen) closer.active = false;
                break;
            }
            const opener = delims[oi];
            const use = opener.count >= 2 && closer.count >= 2 ? 2 : 1;
            // Each side gives up the markers next to the text between them.
            const from = opener.start + opener.length - opener.usedRight;
            const to = closer.start + closer.usedLeft;
            opener.usedRight += use;
            closer.usedLeft += use;
            opener.count -= use;
            closer.count -= use;
            marks.fill(MARKER, offset + from - use, offset + from);
            marks.fill(MARKER, offset + to, offset + to + use);
            spans.push({ strong: use === 2, char: closer.char, use, from: offset + from, to: offset + to });
            for (let k = oi + 1; k < ci; k++) delims[k].active = false;
            if (opener.count === 0) opener.active = false;
        }
        if (closer.count === 0) closer.active = false;
    }
}

function parse(text) {
    const marks = new Uint8Array(text.length);
    const spans = [];
    let offset = 0;
    for (const line of text.split('\n')) {
        parseLine(line, offset, marks, spans);
        offset += line.length + 1;
    }
    return { marks, spans };
}

/*
    How to show text formatted: its visible characters in runs of the same
    style, as {start, end, bold, italic} with [start, end) offsets into text.
    Markers and the backslashes of escaped characters aren't in any run.
*/
export function emphasisRuns(text) {
    const { marks, spans } = parse(text);
    const bold = new Int32Array(text.length + 1);
    const italic = new Int32Array(text.length + 1);
    for (const span of spans) {
        const depth = span.strong ? bold : italic;
        depth[span.from]++;
        depth[span.to]--;
    }
    const runs = [];
    for (let i = 0, b = 0, it = 0; i < text.length; i++) {
        b += bold[i];
        it += italic[i];
        if (marks[i]) continue;
        const last = runs.at(-1);
        if (last?.end === i && last.bold === (b > 0) && last.italic === (it > 0)) last.end++;
        else runs.push({ start: i, end: i + 1, bold: b > 0, italic: it > 0 });
    }
    return runs;
}

// ---- Ctrl+B and Ctrl+I ------------------------------------------------------

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/*
    What Ctrl+B (marker "**") or Ctrl+I (marker "*") does to the selection
    [start, end) of value, as in a word processor:
    - Selected text becomes bold, or plain again if it's all bold already.
    - With no selection, so does the word around the cursor. Elsewhere, what's
      typed next becomes bold (or plain again): markers go in around the
      cursor, or at the edge of bold text, the cursor moves across them.
    Returns the change, as value.slice(from, to) becoming text, and the
    selection after it. Markdown can't put markers everywhere (not between
    punctuation and a letter, as in "*(a)*b"), so formatting may take in a
    letter more, and where nothing works, nothing changes.
*/
export function toggleEmphasis(value, start, end, marker) {
    const parsed = parse(value);
    const strong = marker.length === 2;
    const shown = shownText(value);
    // Markers with _ don't run into * markers next to them.
    for (const char of '*_') {
        const ctx = { value, strong, marker: char.repeat(marker.length), ...parsed };
        ctx.mine = ctx.spans.filter((span) => span.strong === strong);
        const [a, b] = trim(ctx, start, end);
        const { on, ...edit } = a < b ? toggleRange(ctx, a, b, a, b) : toggleAtCaret(ctx, start === end ? start : a);
        if (works(value, shown, edit, strong, on)) return edit;
    }
    return { from: start, to: start, text: '', selectionStart: start, selectionEnd: end };
}

// The characters text shows: the count of * and _, and the others with their formatting.
function shownText(text, skip = -1) {
    let letters = '';
    let markers = 0;
    const styles = [];
    for (const { start, end, bold, italic } of emphasisRuns(text)) {
        for (let i = start; i < end; i++) {
            if (i === skip) continue;
            if (text[i] === '*' || text[i] === '_') {
                markers++;
            } else {
                letters += text[i];
                styles.push({ at: i, bold, italic });
            }
        }
    }
    return { letters, markers, styles };
}

/*
    Whether an edit only changes formatting, and leaves the selection bold if
    `on`, or not bold. For a cursor, that's what's typed next, starting with a
    letter or a space. Markers shown as typed, like an empty pair, may start
    formatting, but no marker may start showing.
*/
function works(value, shown, edit, strong, on) {
    const after = value.slice(0, edit.from) + edit.text + value.slice(edit.to);
    const { selectionStart: s, selectionEnd: e } = edit;
    if (s < e) return formattedAs(after, shown, s, e, -1, strong, on);
    return ['a', ' '].some((c) => formattedAs(after.slice(0, s) + c + after.slice(s), shown, s, s + 1, s, strong, on));
}

function formattedAs(text, shown, s, e, typed, strong, on) {
    const now = shownText(text, typed);
    if (now.letters !== shown.letters || now.markers > shown.markers) return false;
    const [style, other] = strong ? ['bold', 'italic'] : ['italic', 'bold'];
    // Italic stays as it was. Bold is `on` in the selection, and elsewhere may only become `on`,
    // where formatting next to the selection is taken in.
    for (const [k, is] of now.styles.entries()) {
        const was = shown.styles[k];
        if (is[other] !== was[other]) return false;
        const selected = is.at >= s && is.at < e && !isSpace(text[is.at]);
        if (selected ? is[style] !== on && !inBlockPrefix(text, is.at) : is[style] !== was[style] && is[style] !== on) return false;
    }
    if (text[typed] === 'a') return emphasisRuns(text).some((run) => run.start <= typed && typed < run.end && run[style] === on);
    return true;
}

function inBlockPrefix(text, i) {
    const lineStart = i > 0 ? text.lastIndexOf('\n', i - 1) + 1 : 0;
    return i < lineStart + BLOCK_PREFIX.exec(text.slice(lineStart))[0].length;
}

// Leaves out spaces and markers at the ends, as double-clicking a word also selects the space after it.
function trim({ value, marks }, a, b) {
    const edge = (i) => marks[i] === MARKER || isSpace(value[i]);
    while (a < b && edge(a)) a++;
    while (b > a && edge(b - 1)) b--;
    return [a, b];
}

const visibleIn = ({ marks }, a, b) => marks.subarray(a, b).some((m) => !m);
const outerFrom = (span) => span.from - span.use;
const outerTo = (span) => span.to + span.use;
// Whether a span and [a, b) share any characters, markers included.
const overlaps = (span, a, b) => outerFrom(span) < b && a < outerTo(span);

// The innermost bold (or italic) span around [a, b).
function containing({ mine }, a, b) {
    let found = null;
    for (const span of mine) if (span.from <= a && b <= span.to && (!found || span.from > found.from)) found = span;
    return found;
}

// The spans inside span, which splitting it mustn't cut through.
const nestedIn = ({ spans }, span) => spans.filter((other) => other !== span && span.from <= outerFrom(other) && outerTo(other) <= span.to);

// Widens [a, b) to take in, markers and all, every span that `take` picks, so markers stay nested.
function widen(spans, a, b, take) {
    for (let changed = true; changed; ) {
        changed = false;
        for (const span of spans) {
            if ((a <= outerFrom(span) && outerTo(span) <= b) || !take(span, a, b)) continue;
            a = Math.min(a, outerFrom(span));
            b = Math.max(b, outerTo(span));
            changed = true;
        }
    }
    return [a, b];
}

// Changes to make: characters to delete, and markers to insert before an index (ending ones first).
const newEdits = () => ({ deletes: new Set(), closes: new Map(), opens: new Map() });
function deleteRange(edits, a, b) {
    for (let i = a; i < b; i++) edits.deletes.add(i);
}

// A list bullet or number, heading, or quote marker that starts a line. Formatting goes after it.
const BLOCK_PREFIX = /^(?:[ \t]*(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]+|>[ \t]?))*/;

// Formats [a, b) line by line, since bold can't run across lines. keepStart and keepEnd are selected after.
function toggleRange(ctx, a, b, keepStart, keepEnd) {
    const { value } = ctx;
    const parts = [];
    for (let lineStart = a > 0 ? value.lastIndexOf('\n', a - 1) + 1 : 0; lineStart < b; ) {
        const newline = value.indexOf('\n', lineStart);
        const lineEnd = newline === -1 ? value.length : newline;
        const textStart = lineStart + BLOCK_PREFIX.exec(value.slice(lineStart, lineEnd))[0].length;
        const [s, e] = trim(ctx, Math.max(a, textStart), Math.min(b, lineEnd));
        if (s < e) parts.push([s, e]);
        lineStart = lineEnd + 1;
    }
    // Only list bullets and the like: nothing to format.
    if (!parts.length) return { from: keepStart, to: keepStart, text: '', selectionStart: keepStart, selectionEnd: keepEnd, on: false };
    const edits = newEdits();
    const unformat = parts.every(([s, e]) => containing(ctx, s, e));
    for (const [s, e] of parts) {
        if (unformat) removeFormat(ctx, s, e, edits);
        else addFormat(ctx, s, e, edits);
    }
    return { ...rebuild(value, edits, keepStart, keepEnd), on: !unformat };
}

function addFormat(ctx, s, e, edits) {
    if (containing(ctx, s, e)) return;
    const { value, marks } = ctx;
    // Bold text right next to the selection joins it, and formatting it cuts through is taken in whole.
    const take = (span, a, b) =>
        (span.strong === ctx.strong && (outerTo(span) === a || outerFrom(span) === b)) ||
        (overlaps(span, a, b) && !(span.from <= a && b <= span.to));
    for (let moved = true; moved; ) {
        [s, e] = widen(ctx.spans, s, e, take);
        // Markdown can't start bold at punctuation right after a letter, as in "a**.**", or end it
        // at punctuation right before one: take in that letter.
        const [s0, e0] = [s, e];
        if (!flanking(charBefore(value, s), charAfter(value, s)).left && marks[s - 1] !== MARKER) s -= charBefore(value, s).length;
        if (!flanking(charBefore(value, e), charAfter(value, e)).right && marks[e] !== MARKER) e += charAfter(value, e).length;
        moved = s !== s0 || e !== e0;
    }
    // One pair of markers replaces those of bold text inside.
    for (const span of ctx.mine) {
        if (s > outerFrom(span) || outerTo(span) > e) continue;
        deleteRange(edits, outerFrom(span), span.from);
        deleteRange(edits, span.to, outerTo(span));
    }
    edits.opens.set(s, ctx.marker);
    edits.closes.set(e, ctx.marker);
}

function removeFormat(ctx, s, e, edits) {
    const span = containing(ctx, s, e);
    [s, e] = widen(nestedIn(ctx, span), s, e, overlaps);
    splitSpan(ctx, span, s, e, edits);
}

/*
    Leaves [s, e) of span plain: ends the span before it and starts it again
    after, or drops its markers where nothing's left. Text will be typed at
    caret, if given, so markers there can't count on what's next to them.
*/
function splitSpan(ctx, span, s, e, edits, caret = -1) {
    const { value, marks } = ctx;
    const ends = (i) => flanking(charBefore(value, i), i === caret ? 'a' : charAfter(value, i)).right;
    const starts = (i) => flanking(i === caret ? 'a' : charBefore(value, i), charAfter(value, i)).left;
    // The ending marker goes after the last word before s, and the starting one before the first word after e.
    let close = s;
    while (close > span.from && marks[close - 1] !== MARKER && !ends(close)) close -= charBefore(value, close).length;
    let open = e;
    while (open < span.to && marks[open] !== MARKER && !starts(open)) open += charAfter(value, open).length;
    const marker = span.char.repeat(span.use);
    if (visibleIn(ctx, span.from, close)) edits.closes.set(close, marker);
    else deleteRange(edits, outerFrom(span), span.from);
    if (visibleIn(ctx, open, span.to)) edits.opens.set(open, marker);
    else deleteRange(edits, span.to, outerTo(span));
}

/*
    Turns edits into one change, and maps the selection [keepStart, keepEnd)
    through it. A selection starts after markers inserted where it starts and
    ends before ones where it ends; a cursor goes after markers that end
    formatting and before ones that start it.
*/
function rebuild(value, { deletes, closes, opens }, keepStart, keepEnd) {
    const from = Math.min(keepStart, ...deletes, ...closes.keys(), ...opens.keys());
    const to = Math.max(keepEnd, ...[...deletes].map((i) => i + 1), ...closes.keys(), ...opens.keys());
    let text = '';
    let selectionStart = keepStart;
    let selectionEnd = keepEnd;
    for (let i = from; i <= to; i++) {
        if (i === keepEnd) selectionEnd = from + text.length;
        text += closes.get(i) ?? '';
        if (i === keepStart && keepStart === keepEnd) selectionStart = selectionEnd = from + text.length;
        text += opens.get(i) ?? '';
        if (i === keepStart && keepStart < keepEnd) selectionStart = from + text.length;
        if (i < to && !deletes.has(i)) text += value[i];
    }
    return { from, to, text, selectionStart, selectionEnd };
}

function toggleAtCaret(ctx, at) {
    const { value, marks, mine, marker } = ctx;
    // A cursor between a span's markers, as in "**a*|*", is at the edge of its text.
    for (const span of ctx.spans) {
        if (outerFrom(span) < at && at < span.from) at = span.from;
        else if (span.to < at && at < outerTo(span)) at = span.to;
    }
    const word = wordAt(value, at);
    if (word) {
        const [a, b] = trim(ctx, ...word);
        if (a < b) return toggleRange(ctx, a, b, at, at);
    }
    const moveTo = (i, on) => ({ from: at, to: at, text: '', selectionStart: i, selectionEnd: i, on });
    for (const span of mine) {
        // At the end of bold text, step out past its markers; at its start, out the other way.
        if (span.from < at && at <= span.to && !visibleIn(ctx, at, span.to)) return moveTo(outerTo(span), false);
        if (span.from <= at && at < span.to && !visibleIn(ctx, span.from, at)) return moveTo(outerFrom(span), false);
        // Just outside its markers, step back in.
        if (at === outerTo(span)) return moveTo(span.to, true);
        if (at === outerFrom(span)) return moveTo(span.from, true);
    }
    // Between markers with nothing in them yet, as after pressing the key twice: take them out.
    const char = value[at - 1];
    if ((char === '*' || char === '_') && value[at] === char && !marks[at - 1] && !marks[at]) {
        let before = 0;
        while (value[at - 1 - before] === char) before++;
        const pair = Math.min(before, runLength(value, at, char));
        if (ctx.strong ? pair >= 2 : pair % 2 === 1) {
            const size = marker.length;
            return { from: at - size, to: at + size, text: '', selectionStart: at - size, selectionEnd: at - size, on: false };
        }
    }
    // Inside bold text: end it before the cursor and start it again after.
    const span = containing(ctx, at, at);
    if (span) {
        const [s, e] = widen(nestedIn(ctx, span), at, at, overlaps);
        const edits = newEdits();
        splitSpan(ctx, span, s, e, edits, at);
        return { ...rebuild(value, edits, at, at), on: false };
    }
    const size = marker.length;
    return { from: at, to: at, text: marker + marker, selectionStart: at + size, selectionEnd: at + size, on: true };
}

// The word the cursor is inside of (not at the start or end of), as [start, end).
function wordAt(value, at) {
    if (at <= 0 || at >= value.length) return null;
    const segment = wordSegmenter.segment(value).containing(at);
    return segment?.isWordLike && segment.index < at ? [segment.index, segment.index + segment.segment.length] : null;
}
