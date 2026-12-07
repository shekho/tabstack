import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emphasisRuns, toggleEmphasis } from '../src/lib/markdown.js';

// The text as shown, with <b> and <i> for bold and italic.
function shown(text) {
    return emphasisRuns(text)
        .map(({ start, end, bold, italic }) => {
            let s = text.slice(start, end);
            if (italic) s = `<i>${s}</i>`;
            if (bold) s = `<b>${s}</b>`;
            return s;
        })
        .join('');
}

// Presses Ctrl+B (marker "**") or Ctrl+I ("*") on text with the selection in
// [brackets] or the cursor at |, and returns the result the same way.
function press(before, marker) {
    const caret = before.indexOf('|');
    const start = caret !== -1 ? caret : before.indexOf('[');
    const end = caret !== -1 ? caret : before.indexOf(']') - 1;
    const value = before.replace(/[[\]|]/g, '');
    const edit = toggleEmphasis(value, start, end, marker);
    const after = value.slice(0, edit.from) + edit.text + value.slice(edit.to);
    const { selectionStart: s, selectionEnd: e } = edit;
    return s === e ? `${after.slice(0, s)}|${after.slice(s)}` : `${after.slice(0, s)}[${after.slice(s, e)}]${after.slice(e)}`;
}

const BOLD = '**';
const ITALIC = '*';

test('shows bold and italic', () => {
    assert.equal(shown('plain text'), 'plain text');
    assert.equal(shown('**bold** and *italic*'), '<b>bold</b> and <i>italic</i>');
    assert.equal(shown('__bold__ and _italic_'), '<b>bold</b> and <i>italic</i>');
    assert.equal(shown('***both***'), '<b><i>both</i></b>');
    assert.equal(shown('a **b *c* d** e'), 'a <b>b </b><b><i>c</i></b><b> d</b> e');
    assert.equal(shown('**a***b*'), '<b>a</b><i>b</i>');
    assert.equal(shown('中文**粗体**中文'), '中文<b>粗体</b>中文');
});

test('leaves markers that follow CommonMark rules for plain text as typed', () => {
    assert.equal(shown('snake_case_name'), 'snake_case_name');
    assert.equal(shown('5 * 3 * 2'), '5 * 3 * 2');
    assert.equal(shown('**unclosed'), '**unclosed');
    assert.equal(shown('* list item'), '* list item');
    // Each line is read on its own.
    assert.equal(shown('**two\nlines**'), '**two\nlines**');
});

test('leaves code spans, web addresses, and escaped markers alone', () => {
    assert.equal(shown('`**code**` and **bold**'), '`**code**` and <b>bold</b>');
    assert.equal(shown('https://example.com/_a_/b'), 'https://example.com/_a_/b');
    assert.equal(shown('*see https://example.com/*'), '<i>see https://example.com/</i>');
    assert.equal(shown('\\*not italic\\*'), '*not italic*');
});

test('Ctrl+B and Ctrl+I format the selection, or take formatting off', () => {
    assert.equal(press('[word]', BOLD), '**[word]**');
    assert.equal(press('**[word]**', BOLD), '[word]');
    assert.equal(press('[**word**]', BOLD), '[word]');
    assert.equal(press('[word]', ITALIC), '*[word]*');
    assert.equal(press('*[word]*', ITALIC), '[word]');
    assert.equal(press('_[word]_', ITALIC), '[word]');
    assert.equal(press('**[word]**', ITALIC), '***[word]***');
    assert.equal(press('***[word]***', ITALIC), '**[word]**');
    assert.equal(press('***[word]***', BOLD), '*[word]*');
});

test('leaves out the space a double-click selects after a word', () => {
    assert.equal(press('[word ]next', BOLD), '**[word]** next');
});

test('splits bold text to take bold off part of it', () => {
    assert.equal(press('**a b [c]**', BOLD), '**a b** [c]');
    assert.equal(press('**a [b] c**', BOLD), '**a** [b] **c**');
    assert.equal(press('**[a] b**', BOLD), '[a] **b**');
});

test('joins bold text when bolding across or next to it', () => {
    assert.equal(press('[a **b** c]', BOLD), '**[a b c]**');
    assert.equal(press('**ab**[cd]', BOLD), '**ab[cd]**');
    assert.equal(press('*a [b c] d*', BOLD), '*a **[b c]** d*');
});

test('keeps markers nested when the selection cuts through other formatting', () => {
    const result = press('*a[b* c]d', BOLD);
    assert.equal(result, '***a[b* c]**d');
    assert.equal(shown(result.replace(/[[\]]/g, '')), '<b><i>ab</i></b><b> c</b>d');
    assert.equal(press('***[x]***', ITALIC), '**[x]**');
});

test('formats each line of a selection on its own', () => {
    assert.equal(press('[one\n\ntwo]', BOLD), '**[one**\n\n**two]**');
    assert.equal(press('[**one**\n**two**]', BOLD), '[one\ntwo]');
});

test('keeps list bullets, headings, and quotes out of the formatting', () => {
    assert.equal(press('[- buy milk\n- call Bob]', BOLD), '[- **buy milk**\n- **call Bob]**');
    assert.equal(press('[1. one]', BOLD), '[1. **one]**');
    assert.equal(press('[# Title]', BOLD), '[# **Title]**');
    assert.equal(press('[> quote]', ITALIC), '[> *quote]*');
});

test('with no selection, formats the word around the cursor', () => {
    assert.equal(press('a wo|rd', BOLD), 'a **wo|rd**');
    assert.equal(press('a **wo|rd**', BOLD), 'a wo|rd');
});

test('with no selection between words, starts bold text to type', () => {
    assert.equal(press('x |', BOLD), 'x **|**');
    assert.equal(press('x **|**', BOLD), 'x |');
    assert.equal(press('x **|**', ITALIC), 'x ***|***');
    assert.equal(press('x ***|***', ITALIC), 'x **|**');
});

test('at the edge of bold text, moves the cursor across its markers', () => {
    assert.equal(press('**bold|**', BOLD), '**bold**|');
    assert.equal(press('**bold**|', BOLD), '**bold|**');
    assert.equal(press('**|bold**', BOLD), '|**bold**');
    // A cursor between the two * of a marker is at the edge too.
    assert.equal(press('Call **Bob*|* today', BOLD), 'Call **Bob**| today');
});

test('inside bold text with no selection, ends it so what is typed next is not bold', () => {
    assert.equal(press('**hello| world**', BOLD), '**hello**| **world**');
    assert.equal(press('**Hello,| world**', BOLD), '**Hello**,| **world**');
    assert.equal(press('**plumber|.**', BOLD), '**plumber**|.');
});

test('takes in a letter where Markdown cannot start or end formatting', () => {
    assert.equal(press('e[.]', ITALIC), '*e[.]*');
});

test('leaves text alone when Markdown cannot format it', () => {
    assert.equal(press('a|*', ITALIC), 'a|*');
});
