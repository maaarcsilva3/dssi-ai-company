import { describe, expect, it } from 'vitest';
import { caretAfterMask, formatAmountOnBlur, maskAmount, parseAmount } from './format';
import { splitGross } from './tax';

describe('maskAmount', () => {
  it('groups thousands with commas while typing', () => {
    expect(maskAmount('1234')).toBe('1,234');
    expect(maskAmount('1234567.89')).toBe('1,234,567.89');
  });

  it('accepts commas the user typed or pasted', () => {
    expect(maskAmount('1,234.56')).toBe('1,234.56');
    expect(maskAmount('1,2,3,4')).toBe('1,234');
  });

  it('drops anything that is not a digit or the first dot', () => {
    expect(maskAmount('PHP 12a3.4b5')).toBe('123.45');
    expect(maskAmount('-50')).toBe('50');
    expect(maskAmount('1.2.3')).toBe('1.23');
    expect(maskAmount('abc')).toBe('');
  });

  it('keeps a trailing dot and partial decimals so typing can continue', () => {
    expect(maskAmount('1234.')).toBe('1,234.');
    expect(maskAmount('.')).toBe('0.');
    expect(maskAmount('0.5')).toBe('0.5');
  });

  it('caps decimals and integer digits at what the server stores', () => {
    expect(maskAmount('10.999')).toBe('10.99');
    expect(maskAmount('65.123456', 4)).toBe('65.1234');
    expect(maskAmount('9999999999999')).toBe('999,999,999,999');
  });

  it('strips leading zeros', () => {
    expect(maskAmount('007')).toBe('7');
    expect(maskAmount('00')).toBe('0');
  });
});

describe('parseAmount', () => {
  it('reads masked amounts back as numbers', () => {
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount(maskAmount('1234567.8'))).toBe(1234567.8);
  });

  it('is NaN for blank or junk input', () => {
    expect(parseAmount('')).toBeNaN();
    expect(parseAmount('  ')).toBeNaN();
    expect(parseAmount('abc')).toBeNaN();
  });
});

describe('formatAmountOnBlur', () => {
  it('pads to two decimals', () => {
    expect(formatAmountOnBlur('1,234.5')).toBe('1,234.50');
    expect(formatAmountOnBlur('1234')).toBe('1,234.00');
    expect(formatAmountOnBlur('0.')).toBe('0.00');
  });

  it('keeps extra precision for fields that store it', () => {
    expect(formatAmountOnBlur('65.1234', 4)).toBe('65.1234');
  });

  it('leaves blank input alone', () => {
    expect(formatAmountOnBlur('')).toBe('');
  });
});

describe('caretAfterMask', () => {
  it('stays at the end when typing at the end', () => {
    expect(caretAfterMask('1,2345', 6, '12,345')).toBe(6);
  });

  it('stays after the inserted digit when typing in the middle', () => {
    expect(caretAfterMask('19,234', 2, '19,234')).toBe(2);
    expect(caretAfterMask('15,234', 2, maskAmount('15,234'))).toBe(2);
  });

  it('lands after the dot when the mask adds a leading zero', () => {
    expect(caretAfterMask('.', 1, '0.')).toBe(2);
  });
});

describe('splitGross', () => {
  it('splits a comma-formatted total equally, leftover centavos on the last part', () => {
    expect(splitGross('1,234.00', 3)).toEqual(['411.33', '411.33', '411.34']);
    expect(splitGross('1,000,000.01', 2)).toEqual(['500000.00', '500000.01']);
  });

  it('parts always add back to the total', () => {
    const parts = splitGross('12,345.67', 7);
    const cents = parts.reduce((sum, p) => sum + Math.round(Number(p) * 100), 0);
    expect(cents).toBe(1234567);
  });

  it('gives blank parts when there is no amount yet', () => {
    expect(splitGross('', 2)).toEqual(['', '']);
    expect(splitGross('0', 3)).toEqual(['', '', '']);
  });
});
