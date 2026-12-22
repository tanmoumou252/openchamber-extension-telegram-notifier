#!/usr/bin/env node
/**
 * Locale contract checks. Run with `npm test`.
 *
 * These exist because a hand-maintained translation table rots quietly: a
 * missing key falls back to English without an error, and a mistyped key is
 * simply never read. The suite turns both into a failure.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOCALES,
  LOCALE_NAMES,
  RTL,
  fmt,
  isRtl,
  resolveLocale,
  stringsFor,
} from '../build/i18n.mjs';

const KEYS = Object.keys(stringsFor('en'));

test('every advertised locale has a name', () => {
  for (const locale of LOCALES) {
    assert.ok(LOCALE_NAMES[locale], `LOCALE_NAMES is missing ${locale}`);
  }
  assert.equal(Object.keys(LOCALE_NAMES).length, LOCALES.length);
});

test('no locale falls back to English for a key it claims to translate', () => {
  const english = stringsFor('en');
  for (const locale of LOCALES) {
    if (locale === 'en') continue;
    const table = stringsFor(locale);
    // A partial translation is allowed by design, but the build must have
    // merged English underneath it, so no value may be empty.
    for (const key of KEYS) {
      assert.equal(typeof table[key], 'string', `${locale}.${key} is not a string`);
      assert.ok(table[key].length > 0, `${locale}.${key} is empty`);
      assert.equal(table[key], table[key].trim(), `${locale}.${key} has stray whitespace`);
    }
    for (const key of ['evFinished', 'evFailed', 'evPermission', 'evQuestion', 'evRelay']) {
      assert.notEqual(table[key], english[key], `${locale}.${key} ships untranslated events`);
    }
  }
});

test('placeholders survive translation', () => {
  for (const locale of LOCALES) {
    const table = stringsFor(locale);
    for (const key of KEYS) {
      const source = englishPlaceholders(key);
      const found = placeholders(table[key]);
      assert.deepEqual(
        found.sort(),
        source.sort(),
        `${locale}.${key} placeholders are ${found.join(',') || 'none'}, expected ${source.join(',') || 'none'}`,
      );
    }
  }
});

function englishPlaceholders(key) {
  return placeholders(stringsFor('en')[key]);
}

function placeholders(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
}

test('language tags resolve onto a supported locale', () => {
  assert.equal(resolveLocale('en'), 'en');
  assert.equal(resolveLocale('en-US'), 'en');
  assert.equal(resolveLocale('zh'), 'zh-CN');
  assert.equal(resolveLocale('zh_CN'), 'zh-CN');
  assert.equal(resolveLocale('zh-TW'), 'zh-TW');
  assert.equal(resolveLocale('zh-Hant'), 'zh-TW');
  assert.equal(resolveLocale('zh-Hans'), 'zh-CN');
  assert.equal(resolveLocale('zh-Hans-TW'), 'zh-CN', 'explicit Hans wins over region');
  assert.equal(resolveLocale('zh-Hant-CN'), 'zh-TW', 'explicit Hant wins over region');
  assert.equal(resolveLocale('zh-HK'), 'zh-TW');
  // Region/script matching must respect subtag boundaries: an extension
  // subtag must not be scanned for stray 'mo'/'tw' substrings.
  assert.equal(resolveLocale('zh-CN-u-co-emoji'), 'zh-CN', 'an extension subtag must not flip the region');
  assert.equal(resolveLocale('zh-TW-u-nu-latn'), 'zh-TW', 'a real region still resolves through extensions');
  assert.equal(resolveLocale('zh-u-nu-hant'), 'zh-CN', 'a singleton subtag stops script and region matching');
  assert.equal(resolveLocale('pt'), 'pt-BR');
  assert.equal(resolveLocale('pt-PT'), 'pt-BR');
  assert.equal(resolveLocale('de-AT'), 'de');
  assert.equal(resolveLocale('xx'), 'en');
  assert.equal(resolveLocale(''), 'en');
  assert.equal(resolveLocale(null), 'en');
  assert.equal(resolveLocale(undefined), 'en');
  assert.equal(resolveLocale('a'.repeat(200)), 'en');
  assert.equal(resolveLocale('mo'), 'en', 'an alias to an unsupported locale must fall back');
  assert.equal(resolveLocale('iw'), 'he', 'the legacy Hebrew alias stays');
  assert.equal(resolveLocale('constructor'), 'en', 'prototype keys must not resolve');
  assert.equal(resolveLocale('toString'), 'en');
  assert.equal(resolveLocale('__proto__'), 'en');
});

test('stringsFor never hands out undefined', () => {
  for (const tag of ['mo', 'constructor', 'toString', '__proto__', 'ro', 'xx-YY']) {
    const table = stringsFor(tag);
    assert.ok(table !== null && typeof table === 'object', `stringsFor('${tag}') is not a table`);
    assert.equal(typeof table.evFinished, 'string');
  }
});

test('interpolation replaces known keys only', () => {
  assert.equal(fmt('Chat {chatId}', { chatId: '42' }), 'Chat 42');
  assert.equal(fmt('no vars', {}), 'no vars');
  assert.equal(fmt('keeps {unknown} here', { chatId: '42' }), 'keeps {unknown} here');
});

test('right-to-left covers exactly the declared locales', () => {
  assert.equal(isRtl('ar'), true);
  assert.equal(isRtl('he'), true);
  assert.equal(isRtl('iw'), true, 'the legacy Hebrew tag must still resolve');
  assert.equal(isRtl('zh-CN'), false);
  assert.equal(isRtl('en'), false);
  for (const locale of RTL) assert.ok(LOCALES.includes(locale), `${locale} is not advertised`);
});

const EVENT_KEYS = ['evFinished', 'evFailed', 'evPermission', 'evQuestion', 'evRelay'];

test('the five pushed event kinds are all distinct', () => {
  for (const locale of LOCALES) {
    const table = stringsFor(locale);
    const events = EVENT_KEYS.map((key) => table[key]);
    for (const label of events) {
      assert.equal(typeof label, 'string', `${locale} is missing an event label`);
      assert.ok(label.length > 0, `${locale} has an empty event label`);
    }
    assert.equal(new Set(events).size, 5, `${locale} collapsed two event labels`);
  }
});
