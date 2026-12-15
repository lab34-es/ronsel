import dotenv from 'dotenv';

import * as env from '../../src/helpers/env';

/** What dotenv reads back from a line serialize wrote. */
const roundTrip = (value: string) => dotenv.parse(`KEY=${env.serialize(value)}\n`).KEY;

describe('a value written into a .env file', () => {
  test('is left bare when nothing in it needs quoting', () => {
    expect(env.serialize('super-secret')).toBe('super-secret');
    expect(env.serialize('https://uat.example/api')).toBe('https://uat.example/api');
    expect(env.serialize('')).toBe('');
  });

  test('is quoted when a bare one could not carry it', () => {
    expect(env.serialize('a value with spaces # and a hash')).toBe('"a value with spaces # and a hash"');
    expect(roundTrip('a value with spaces # and a hash')).toBe('a value with spaces # and a hash');
  });

  test('keeps a line break, and reads back as one', () => {
    expect(env.serialize('first line\nsecond line')).toBe('"first line\\nsecond line"');
    expect(roundTrip('first line\nsecond line')).toBe('first line\nsecond line');
  });

  test('is quoted with a character it does not carry', () => {
    expect(env.serialize('say "hi"')).toBe('\'say "hi"\'');
    expect(roundTrip('say "hi"')).toBe('say "hi"');

    expect(env.serialize('say "hi", it\'s me')).toBe('`say "hi", it\'s me`');
    expect(roundTrip('say "hi", it\'s me')).toBe('say "hi", it\'s me');
  });

  test('escapes the double quotes when it carries every kind of quote', () => {
    expect(env.serialize('"a" \'b\' `c`')).toBe('"\\"a\\" \'b\' `c`"');
  });
});
