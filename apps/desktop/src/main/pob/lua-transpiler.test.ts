import { describe, expect, it } from 'vitest';
import { transpilePobLua } from './lua-transpiler.js';

describe('transpilePobLua', () => {
  it('desugars compound assignment operators while preserving line count', () => {
    const src = ['local x = 1', 'x += 5', 'tbl.val -= 2', 'arr[i] *= 3', 's ..= "!"'].join('\n');
    const out = transpilePobLua(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out).toMatch(/x = x \+ \(\s*5\)/);
    expect(out).toMatch(/tbl\.val = tbl\.val - \(\s*2\)/);
    expect(out).toMatch(/arr\[i\] = arr\[i\] \* \(\s*3\)/);
    expect(out).toMatch(/s = s \.\. \(\s*"!"\)/);
  });

  it('desugars standalone continue statements inside loops into goto labels', () => {
    const src = [
      'for i = 1, 10 do',
      '  if i == 3 then',
      '    continue',
      '  end',
      '  sum = sum + i',
      'end',
    ].join('\n');
    const out = transpilePobLua(src);
    expect(out).toContain('goto __pob_c1__');
    expect(out).toContain('::__pob_c1__::');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
  });

  it('desugars optional chaining (?.) safely without corrupting strings or comments', () => {
    const src = [
      'local a = obj?.foo?.bar',
      'local b = arr?.[1]',
      'local s = "keep ?. inside string"',
      '-- keep ?. inside comment',
    ].join('\n');
    const out = transpilePobLua(src);
    expect(out).toContain('__pob_opt');
    expect(out).toContain('"keep ?. inside string"');
    expect(out).toContain('-- keep ?. inside comment');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
  });

  it('desugars Pluto arrow lambdas (|a, b| -> expr) into standard Lua functions', () => {
    const src = 'local fn = |a, b| -> a + b\nlocal zero = || -> 42';
    const out = transpilePobLua(src);
    expect(out).toContain('function(a, b) return a + b end');
    expect(out).toContain('function() return 42 end');
    expect(out.split('\n')).toHaveLength(2);
  });
});
