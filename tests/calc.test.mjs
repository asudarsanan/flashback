import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMath, evaluateExpression } from '../js/calc.js';

describe('evaluateMath (safe recursive-descent parser)', () => {
    it('evaluates basic arithmetic and operator precedence', () => {
        assert.equal(evaluateMath('2 + 3 * 4'), 14);
        assert.equal(evaluateMath('(2 + 3) * 4'), 20);
        assert.equal(evaluateMath('10 - 3 - 2'), 5);
        assert.equal(evaluateMath('128 / 4'), 32);
        assert.equal(evaluateMath('10 % 3'), 1);
        assert.equal(evaluateMath('2 ^ 8'), 256);
    });

    it('handles unary signs, right-associative power, decimals, and commas', () => {
        assert.equal(evaluateMath('-5 + 12'), 7);
        assert.equal(evaluateMath('--5'), 5);
        assert.equal(evaluateMath('2 ^ 3 ^ 2'), 512);
        assert.equal(evaluateMath('0.1 + 0.2'), 0.3);
        assert.equal(evaluateMath('1,000 + 250'), 1250);
    });

    it('supports math constants and functions', () => {
        assert.equal(evaluateMath('sqrt(144)'), 12);
        assert.equal(evaluateMath('abs(-9.5)'), 9.5);
        assert.equal(evaluateMath('round(3.6)'), 4);
        assert.equal(evaluateMath('floor(3.9)'), 3);
        assert.equal(evaluateMath('ceil(3.1)'), 4);
        assert.equal(evaluateMath('log(1000)'), 3);
        assert.ok(Math.abs(evaluateMath('pi * 2') - Math.PI * 2) < 1e-9);
    });

    it('rejects invalid expressions and division by zero', () => {
        assert.throws(() => evaluateMath('1 / 0'), /Division by zero/);
        assert.throws(() => evaluateMath('1 % 0'), /Modulo by zero/);
        assert.throws(() => evaluateMath('(1 + 2'), /parenthesis/);
        assert.throws(() => evaluateMath('alert(1)'), /Unknown identifier/);
        assert.throws(() => evaluateMath('globalThis.process'), /Invalid number|Unexpected character|Unknown identifier/);
        assert.throws(() => evaluateMath('1; 2'), /Unexpected character/);
        assert.throws(() => evaluateMath(''), /Empty/);
    });
});

describe('evaluateExpression (converters & utilities)', () => {
    it('converts CSS, length, weight, data, temperature, and time units', () => {
        assert.equal(evaluateExpression('24px to rem').display, '1.5 rem');
        assert.equal(evaluateExpression('2rem in px').display, '32 px');
        assert.equal(evaluateExpression('100f to c').display, '37.7777777778 °C');
        assert.equal(evaluateExpression('0c to f').display, '32 °F');
        assert.equal(evaluateExpression('2.5 gb to mb').display, '2500 MB');
        assert.equal(evaluateExpression('1024 mib to gib').display, '1 GIB');
        assert.equal(evaluateExpression('2h 30m in min').display, '150 min');
        assert.equal(evaluateExpression('1h 15m to s').display, '4500 s');
    });

    it('converts hex and rgb colors with swatch metadata', () => {
        const hex = evaluateExpression('#0a84ff');
        assert.equal(hex.ok, true);
        assert.equal(hex.display, 'rgb(10, 132, 255)');
        assert.equal(hex.color, '#0a84ff');

        const shortHex = evaluateExpression('#fff');
        assert.equal(shortHex.display, 'rgb(255, 255, 255)');

        const rgb = evaluateExpression('rgb(10, 132, 255)');
        assert.equal(rgb.ok, true);
        assert.equal(rgb.display, '#0a84ff');
    });

    it('converts Unix timestamps and "now"', () => {
        const sec = evaluateExpression('1700000000');
        assert.equal(sec.ok, true);
        assert.equal(sec.display, '2023-11-14T22:13:20.000Z');

        const ms = evaluateExpression('1700000000000');
        assert.equal(ms.display, '2023-11-14T22:13:20.000Z');

        const now = evaluateExpression('now');
        assert.equal(now.ok, true);
        assert.match(now.copyValue, /^\d{10}$/);
    });

    it('returns helpful error state on empty or bad input', () => {
        assert.equal(evaluateExpression('').ok, false);
        assert.equal(evaluateExpression('=??').ok, false);
    });
});
