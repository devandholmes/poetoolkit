/**
 * Lexer-aware transpiler and Lua 5.2 -> LuaJIT/Pluto compatibility prelude enabling
 * unmodified upstream `PathOfBuildingCommunity/PathOfBuilding-PoE2` Lua modules to run
 * inside a zero-native-build WebAssembly Lua 5.2.4 VM.
 *
 * @module
 */

interface LuaToken {
  kind: 'ws' | 'comment' | 'string' | 'ident' | 'number' | 'op';
  text: string;
  hasNewline?: boolean;
}

const COMPOUND_OPS: Record<string, string> = {
  '+=': '+',
  '-=': '-',
  '*=': '*',
  '/=': '/',
  '%=': '%',
  '^=': '^',
  '..=': '..',
};

const STMT_BOUNDARY_KEYWORDS = new Set([
  'end',
  'else',
  'elseif',
  'until',
  'then',
  'do',
  'return',
  'break',
  'goto',
  'local',
  'if',
  'for',
  'while',
  'repeat',
]);

const OPT_STOP_KEYWORDS = new Set([
  'and',
  'or',
  'not',
  'then',
  'do',
  'else',
  'elseif',
  'end',
  'return',
  'local',
  'if',
  'for',
  'while',
  'repeat',
  'until',
  'in',
  'goto',
]);

/**
 * Desugars `PathOfBuilding-PoE2`'s Pluto/LuaJIT extensions (`+=`/`-=`/`..=`, loop `continue`,
 * optional chaining `?.prop` / `?.[expr]`, and arrow lambdas `|a, b| -> expr`) into standard
 * Lua 5.2 while preserving exact line numbers for stack traces.
 *
 * @param src - Raw upstream Lua source file text.
 * @returns Valid Lua 5.2 source text.
 */
export function transpilePobLua(src: string): string {
  let text = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src;
  if (text.startsWith('#@')) {
    const nl = text.indexOf('\n');
    text = nl >= 0 ? `--${text.slice(2, nl)}${text.slice(nl)}` : `--${text.slice(2)}`;
  }

  // Upstream Lua 5.1/LuaJIT libs (e.g. dkjson.lua patched by PoB) write `local _ENV = nil`
  // which LuaJIT ignores but Lua 5.2 enforces strictly, breaking `table.sort` inside them.
  if (/\blocal\s+_ENV\s*=\s*nil\b/.test(text)) {
    text = text.replace(/\blocal\s+_ENV\s*=\s*nil\b/g, 'local _ENV = _G');
  }

  const hasCompound = /(?:\+=|-=|\*=|\/=|%=|\^=|\.\.=)/.test(text);
  const hasContinue = /\bcontinue\b/.test(text);
  const hasOptChain = /\?\./.test(text);
  const hasArrow = /\|[^|\n]*\|\s*->/.test(text);
  if (!hasCompound && !hasContinue && !hasOptChain && !hasArrow) return text;

  const tokens: LuaToken[] = [];
  const n = text.length;
  let i = 0;

  const readLongBracket = (pos: number): number => {
    if (text[pos] !== '[') return -1;
    let eq = 0;
    let p = pos + 1;
    while (p < n && text[p] === '=') {
      eq++;
      p++;
    }
    if (text[p] !== '[') return -1;
    const close = `]${'='.repeat(eq)}]`;
    const endIdx = text.indexOf(close, p + 1);
    return endIdx < 0 ? n : endIdx + close.length;
  };

  while (i < n) {
    const ch = text[i];

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      let j = i + 1;
      while (
        j < n &&
        (text[j] === ' ' ||
          text[j] === '\t' ||
          text[j] === '\r' ||
          text[j] === '\n' ||
          text[j] === '\f' ||
          text[j] === '\v')
      ) {
        j++;
      }
      const slice = text.slice(i, j);
      tokens.push({ kind: 'ws', text: slice, hasNewline: slice.includes('\n') });
      i = j;
      continue;
    }

    if (ch === '-' && text[i + 1] === '-') {
      const longEnd = readLongBracket(i + 2);
      if (longEnd >= 0) {
        const slice = text.slice(i, longEnd);
        tokens.push({ kind: 'comment', text: slice, hasNewline: slice.includes('\n') });
        i = longEnd;
      } else {
        const nl = text.indexOf('\n', i + 2);
        const end = nl < 0 ? n : nl;
        tokens.push({ kind: 'comment', text: text.slice(i, end), hasNewline: false });
        i = end;
      }
      continue;
    }

    if (ch === '[') {
      const longEnd = readLongBracket(i);
      if (longEnd >= 0) {
        tokens.push({ kind: 'string', text: text.slice(i, longEnd) });
        i = longEnd;
        continue;
      }
    }

    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\') j += 2;
        else if (text[j] === ch) {
          j++;
          break;
        } else j++;
      }
      tokens.push({ kind: 'string', text: text.slice(i, j) });
      i = j;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(text[j])) j++;
      tokens.push({ kind: 'ident', text: text.slice(i, j) });
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(text[j])) {
        if (
          (text[j] === 'e' || text[j] === 'E' || text[j] === 'p' || text[j] === 'P') &&
          (text[j + 1] === '+' || text[j + 1] === '-')
        ) {
          j += 2;
        } else {
          j++;
        }
      }
      tokens.push({ kind: 'number', text: text.slice(i, j) });
      i = j;
      continue;
    }

    const three = text.slice(i, i + 3);
    if (three === '..=' || three === '...') {
      tokens.push({ kind: 'op', text: three });
      i += 3;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '%=' ||
      two === '^=' ||
      two === '==' ||
      two === '~=' ||
      two === '<=' ||
      two === '>=' ||
      two === '..' ||
      two === '::' ||
      two === '?.' ||
      two === '->'
    ) {
      tokens.push({ kind: 'op', text: two });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'op', text: ch });
    i++;
  }

  const isTrivia = (tok: LuaToken) => tok.kind === 'ws' || tok.kind === 'comment';
  const prevSigIdx = (idx: number): number => {
    for (let k = idx - 1; k >= 0; k--) if (!isTrivia(tokens[k])) return k;
    return -1;
  };
  const nextSigIdx = (idx: number): number => {
    for (let k = idx + 1; k < tokens.length; k++) if (!isTrivia(tokens[k])) return k;
    return -1;
  };

  // Pass 1: Desugar standalone loop `continue` -> `goto __pob_c<id>__`
  if (hasContinue) {
    const stack: Array<{ kind: 'loop' | 'repeat' | 'block'; id?: number; used?: boolean; expectDo?: boolean }> = [];
    let loopCounter = 0;
    const labelInsertBefore = new Map<number, string>();

    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      if (tok.kind !== 'ident') continue;
      const prevIdx = prevSigIdx(idx);
      const prev = prevIdx >= 0 ? tokens[prevIdx] : null;
      const nextIdx = nextSigIdx(idx);
      const next = nextIdx >= 0 ? tokens[nextIdx] : null;

      if (prev && (prev.text === '.' || prev.text === ':' || prev.text === '::' || prev.text === 'goto')) {
        continue;
      }

      if (tok.text === 'for' || tok.text === 'while') {
        loopCounter++;
        stack.push({ kind: 'loop', id: loopCounter, used: false, expectDo: true });
      } else if (tok.text === 'repeat') {
        loopCounter++;
        stack.push({ kind: 'repeat', id: loopCounter, used: false });
      } else if (tok.text === 'do') {
        const top = stack[stack.length - 1];
        if (top && top.kind === 'loop' && top.expectDo) {
          top.expectDo = false;
        } else {
          stack.push({ kind: 'block' });
        }
      } else if (tok.text === 'if' || tok.text === 'function') {
        stack.push({ kind: 'block' });
      } else if (tok.text === 'end') {
        const top = stack.pop();
        if (top && top.kind === 'loop' && top.used) {
          labelInsertBefore.set(idx, ` ::__pob_c${top.id}__:: `);
        }
      } else if (tok.text === 'until') {
        const top = stack.pop();
        if (top && top.kind === 'repeat' && top.used) {
          labelInsertBefore.set(idx, ` ::__pob_c${top.id}__:: `);
        }
      } else if (tok.text === 'continue') {
        const isIdentUse =
          next &&
          (next.text === '=' ||
            next.text === '(' ||
            next.text === '.' ||
            next.text === '[' ||
            next.text === ':' ||
            next.text === ',' ||
            next.text === ')' ||
            next.text === ']' ||
            next.text === '}' ||
            next.text === '::');
        if (!isIdentUse) {
          for (let s = stack.length - 1; s >= 0; s--) {
            if (stack[s].kind === 'loop' || stack[s].kind === 'repeat') {
              stack[s].used = true;
              tok.text = `goto __pob_c${stack[s].id}__`;
              break;
            }
          }
        }
      }
    }

    for (const [idx, label] of labelInsertBefore.entries()) {
      tokens[idx].text = label + tokens[idx].text;
    }
  }

  // Pass 2: Desugar compound assignment `<lhs> <op>= <rhs>` -> `<lhs> = <lhs> <op> (<rhs>)`
  if (hasCompound) {
    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      if (tok.kind !== 'op' || !COMPOUND_OPS[tok.text]) continue;
      const binOp = COMPOUND_OPS[tok.text];

      const lhsEnd = prevSigIdx(idx);
      let lhsStart = lhsEnd;
      let bracketDepth = 0;
      let k = lhsEnd;
      while (k >= 0) {
        const t = tokens[k];
        if (isTrivia(t)) {
          if (bracketDepth === 0 && t.hasNewline) break;
          k--;
          continue;
        }
        if (t.text === ']' || t.text === ')') {
          bracketDepth++;
          lhsStart = k;
          k--;
          continue;
        }
        if (t.text === '[' || t.text === '(') {
          if (bracketDepth > 0) {
            bracketDepth--;
            lhsStart = k;
            k--;
            continue;
          }
          break;
        }
        if (bracketDepth > 0) {
          lhsStart = k;
          k--;
          continue;
        }
        if (t.text === '.' || t.text === ':') {
          lhsStart = k;
          k--;
          continue;
        }
        if (t.kind === 'ident' && !STMT_BOUNDARY_KEYWORDS.has(t.text)) {
          lhsStart = k;
          const pk = prevSigIdx(k);
          if (pk >= 0 && (tokens[pk].text === '.' || tokens[pk].text === ':')) {
            k--;
            continue;
          }
          break;
        }
        break;
      }

      const lhsText = tokens
        .slice(lhsStart, lhsEnd + 1)
        .map((t) => t.text)
        .join('')
        .trim();

      const rhsStart = nextSigIdx(idx);
      let rhsEnd = rhsStart;
      let depth = 0;
      for (let m = rhsStart; m < tokens.length; m++) {
        const t = tokens[m];
        if (t.kind === 'ws') {
          if (depth === 0 && t.hasNewline) break;
          continue;
        }
        if (t.kind === 'comment') {
          if (depth === 0) break;
          continue;
        }
        if (t.text === '(' || t.text === '[' || t.text === '{') {
          depth++;
          rhsEnd = m;
          continue;
        }
        if (t.text === ')' || t.text === ']' || t.text === '}') {
          if (depth > 0) {
            depth--;
            rhsEnd = m;
            continue;
          }
          break;
        }
        if (depth === 0) {
          if (t.text === ';') break;
          if (t.kind === 'ident' && STMT_BOUNDARY_KEYWORDS.has(t.text)) {
            const p = prevSigIdx(m);
            if (!(p >= 0 && (tokens[p].text === '.' || tokens[p].text === ':'))) {
              break;
            }
          }
        }
        rhsEnd = m;
      }

      tok.text = `= ${lhsText} ${binOp} (`;
      tokens[rhsEnd].text = `${tokens[rhsEnd].text})`;
    }
  }

  // Pass 3: Desugar optional chaining `lhs?.prop` / `lhs?.[expr]` -> `__pob_optget(lhs, ...)`
  if (hasOptChain) {
    for (let idx = 0; idx < tokens.length; idx++) {
      if (tokens[idx].kind !== 'op' || tokens[idx].text !== '?.') continue;

      const lhsEnd = prevSigIdx(idx);
      let lhsStart = lhsEnd;
      let bDepth = 0;
      let k = lhsEnd;
      while (k >= 0) {
        const t = tokens[k];
        if (isTrivia(t)) {
          if (bDepth === 0 && t.hasNewline) break;
          k--;
          continue;
        }
        if (t.text === ']' || t.text === ')') {
          bDepth++;
          lhsStart = k;
          k--;
          continue;
        }
        if (t.text === '[' || t.text === '(') {
          if (bDepth > 0) {
            bDepth--;
            lhsStart = k;
            k--;
            continue;
          }
          break;
        }
        if (bDepth > 0) {
          lhsStart = k;
          k--;
          continue;
        }
        if (t.text === '.' || t.text === ':') {
          lhsStart = k;
          k--;
          continue;
        }
        if (t.kind === 'ident' && !OPT_STOP_KEYWORDS.has(t.text)) {
          lhsStart = k;
          const pk = prevSigIdx(k);
          if (pk >= 0 && (tokens[pk].text === '.' || tokens[pk].text === ':')) {
            k--;
            continue;
          }
          break;
        }
        break;
      }

      const keys: string[] = [];
      let cur = idx;
      let chainEnd = idx;
      while (cur >= 0 && cur < tokens.length) {
        const t = tokens[cur];
        if (t.kind === 'op' && (t.text === '?.' || t.text === '.')) {
          const nxt = nextSigIdx(cur);
          if (nxt < 0) break;
          if (tokens[nxt].kind === 'ident') {
            keys.push(JSON.stringify(tokens[nxt].text));
            chainEnd = nxt;
            cur = nextSigIdx(nxt);
            continue;
          }
          if (tokens[nxt].text === '[') {
            let d = 1;
            let m = nxt + 1;
            while (m < tokens.length && d > 0) {
              if (tokens[m].text === '[') d++;
              else if (tokens[m].text === ']') d--;
              if (d > 0) m++;
            }
            const inner = tokens
              .slice(nxt + 1, m)
              .map((x) => x.text)
              .join('');
            keys.push(inner);
            chainEnd = m;
            cur = nextSigIdx(m);
            continue;
          }
          break;
        }
        if (t.text === '[') {
          let d = 1;
          let m = cur + 1;
          while (m < tokens.length && d > 0) {
            if (tokens[m].text === '[') d++;
            else if (tokens[m].text === ']') d--;
            if (d > 0) m++;
          }
          const inner = tokens
            .slice(cur + 1, m)
            .map((x) => x.text)
            .join('');
          keys.push(inner);
          chainEnd = m;
          cur = nextSigIdx(m);
          continue;
        }
        break;
      }

      if (keys.length > 0 && lhsStart >= 0 && lhsEnd >= lhsStart) {
        const lhsSrc = tokens
          .slice(lhsStart, lhsEnd + 1)
          .map((t) => t.text)
          .join('');
        tokens[lhsStart].text = `__pob_optget(${lhsSrc}, ${keys.join(', ')})`;
        for (let clearIdx = lhsStart + 1; clearIdx <= chainEnd; clearIdx++) {
          const nlCount = (tokens[clearIdx].text.match(/\n/g) || []).length;
          tokens[clearIdx].text = '\n'.repeat(nlCount);
        }
      }
    }
  }

  // Pass 4: Desugar Pluto arrow lambdas `|a, b| -> expr` -> `function(a, b) return expr end`
  if (hasArrow) {
    for (let idx = 0; idx < tokens.length; idx++) {
      if (tokens[idx].kind !== 'op' || tokens[idx].text !== '->') continue;
      const closePipe = prevSigIdx(idx);
      if (closePipe < 0 || tokens[closePipe].text !== '|') continue;
      let openPipe = -1;
      for (let k = closePipe - 1; k >= 0; k--) {
        if (tokens[k].text === '|') {
          openPipe = k;
          break;
        }
        if (tokens[k].kind === 'ws' && tokens[k].hasNewline) break;
      }
      if (openPipe < 0) continue;

      const paramsText = tokens
        .slice(openPipe + 1, closePipe)
        .map((t) => t.text)
        .join('');
      const bodyStart = nextSigIdx(idx);
      let bodyEnd = bodyStart;
      let depth = 0;
      for (let m = bodyStart; m < tokens.length; m++) {
        const t = tokens[m];
        if (t.kind === 'ws') {
          if (depth === 0 && t.hasNewline) break;
          continue;
        }
        if (t.kind === 'comment') {
          if (depth === 0) break;
          continue;
        }
        if (t.text === '(' || t.text === '[' || t.text === '{') {
          depth++;
          bodyEnd = m;
          continue;
        }
        if (t.text === ')' || t.text === ']' || t.text === '}') {
          if (depth > 0) {
            depth--;
            bodyEnd = m;
            continue;
          }
          break;
        }
        if (depth === 0 && (t.text === ',' || t.text === ';')) break;
        bodyEnd = m;
      }
      const bodyText = tokens
        .slice(bodyStart, bodyEnd + 1)
        .map((t) => t.text)
        .join('');
      tokens[openPipe].text = `function(${paramsText}) return ${bodyText} end`;
      for (let c = openPipe + 1; c <= bodyEnd; c++) {
        const nlCount = (tokens[c].text.match(/\n/g) || []).length;
        tokens[c].text = '\n'.repeat(nlCount);
      }
    }
  }

  return tokens.map((t) => t.text).join('');
}

/**
 * Pure Lua 5.2 compatibility prelude + headless SimpleGraphic host bindings loaded
 * into the WASM Lua VM before executing upstream `Launch.lua`.
 */
export const POB_LUA_COMPAT_PRELUDE = String.raw`
function __pob_optget(obj, ...)
  local cur = obj
  local n = select("#", ...)
  for i = 1, n do
    if type(cur) ~= "table" then return nil end
    cur = cur[select(i, ...)]
  end
  return cur
end

unpack = unpack or table.unpack
loadstring = loadstring or load
math.pow = math.pow or function(a, b) return a ^ b end
math.atan2 = math.atan2 or math.atan
math.log10 = math.log10 or function(x) return math.log(x) / math.log(10) end
table.getn = table.getn or function(t) return #t end

do
  local raw_format = string.format
  string.format = function(fmt, ...)
    local ok, res = pcall(raw_format, fmt, ...)
    if ok then return res end
    local args = { ... }
    local n = select("#", ...)
    for i = 1, n do
      local v = args[i]
      if type(v) == "number" then
        if v ~= v or v == math.huge or v == -math.huge then
          args[i] = 0
        elseif v > 2147483647 then
          args[i] = 2147483647
        elseif v < -2147483648 then
          args[i] = -2147483648
        end
      end
    end
    local ok2, res2 = pcall(raw_format, fmt, unpack(args, 1, n))
    if ok2 then return res2 end
    return tostring(fmt)
  end
end

if not setfenv then
  function setfenv(fn, env)
    local i = 1
    while true do
      local name = debug.getupvalue(fn, i)
      if name == "_ENV" then
        debug.upvaluejoin(fn, i, function() return env end, 1)
        break
      elseif not name then
        break
      end
      i = i + 1
    end
    return fn
  end
  function getfenv(fn)
    if type(fn) == "number" then
      local info = debug.getinfo(fn + 1, "f")
      fn = info and info.func
    end
    if type(fn) == "function" then
      local i = 1
      while true do
        local name, val = debug.getupvalue(fn, i)
        if name == "_ENV" then return val end
        if not name then break end
        i = i + 1
      end
    end
    return _G
  end
end

local function tobit(x)
  x = bit32.band(x or 0, 0xFFFFFFFF)
  if x >= 0x80000000 then return x - 0x100000000 end
  return x
end
bit = {
  tobit = tobit,
  bnot = function(x) return tobit(bit32.bnot(x)) end,
  band = function(...) return tobit(bit32.band(...)) end,
  bor = function(...) return tobit(bit32.bor(...)) end,
  bxor = function(...) return tobit(bit32.bxor(...)) end,
  lshift = function(x, n) return tobit(bit32.lshift(x, n % 32)) end,
  rshift = function(x, n) return tobit(bit32.rshift(x, n % 32)) end,
  arshift = function(x, n) return tobit(bit32.arshift(x, n % 32)) end,
  rol = function(x, n) return tobit(bit32.lrotate(x, n % 32)) end,
  ror = function(x, n) return tobit(bit32.rrotate(x, n % 32)) end,
  bswap = function(x)
    local a = bit32.band(x, 0xFF)
    local b = bit32.band(bit32.rshift(x, 8), 0xFF)
    local c = bit32.band(bit32.rshift(x, 16), 0xFF)
    local d = bit32.band(bit32.rshift(x, 24), 0xFF)
    return tobit(bit32.bor(bit32.lshift(a, 24), bit32.lshift(b, 16), bit32.lshift(c, 8), d))
  end,
  tohex = function(x, n)
    local len = n or 8
    local upper = len < 0
    len = math.abs(len)
    local fmt = upper and ("%0" .. len .. "X") or ("%0" .. len .. "x")
    local s = string.format(fmt, bit32.band(x, 0xFFFFFFFF))
    if #s > len then s = s:sub(#s - len + 1) end
    return s
  end,
}
package.preload["bit"] = function() return bit end

jit = {
  version = "Lua 5.2.4 WASM",
  version_num = 20100,
  os = "Windows",
  arch = "x64",
  status = function() return false end,
  on = function() end,
  off = function() end,
  opt = { start = function() end },
}
package.preload["jit"] = function() return jit end
package.preload["lcurl.safe"] = function() return nil end

local utf8_mod = {
  len = function(s) return #s end,
  sub = string.sub,
  lower = string.lower,
  upper = string.upper,
  reverse = string.reverse,
  byte = string.byte,
  char = string.char,
  find = string.find,
  match = string.match,
  gmatch = string.gmatch,
  gsub = string.gsub,
  next = function(s, i, step)
    local idx = (i or 0) + (step or 1)
    if idx < 1 or idx > #s then return nil end
    return idx
  end,
  codes = function(s)
    local i = 0
    return function()
      i = i + 1
      if i <= #s then return i, string.byte(s, i) end
    end
  end,
}
package.preload["lua-utf8"] = function() return utf8_mod end

local b64chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local b64dec = {}
for i = 1, #b64chars do b64dec[b64chars:sub(i, i)] = i - 1 end
local function rawToB64(data)
  local out = {}
  for i = 1, #data, 3 do
    local a, b, c = data:byte(i, i + 2)
    local n = a * 65536 + (b or 0) * 256 + (c or 0)
    out[#out + 1] = b64chars:sub(math.floor(n / 262144) % 64 + 1, math.floor(n / 262144) % 64 + 1)
    out[#out + 1] = b64chars:sub(math.floor(n / 4096) % 64 + 1, math.floor(n / 4096) % 64 + 1)
    out[#out + 1] = b and b64chars:sub(math.floor(n / 64) % 64 + 1, math.floor(n / 64) % 64 + 1) or "="
    out[#out + 1] = c and b64chars:sub(n % 64 + 1, n % 64 + 1) or "="
  end
  return table.concat(out)
end
local function b64ToRaw(data)
  if type(data) ~= "string" then return "" end
  -- Guard WASM linear memory against pathological Base64 amplification.
  if #data > 8 * 1024 * 1024 then error("Inflate/Base64 payload exceeds 8 MB WASM safety limit") end
  data = data:gsub("[^A-Za-z0-9+/=]", "")
  local out = {}
  local chunk = {}
  for i = 1, #data, 4 do
    local c1, c2, c3, c4 = data:sub(i, i), data:sub(i + 1, i + 1), data:sub(i + 2, i + 2), data:sub(i + 3, i + 3)
    local n = (b64dec[c1] or 0) * 262144 + (b64dec[c2] or 0) * 4096 + (b64dec[c3] or 0) * 64 + (b64dec[c4] or 0)
    chunk[#chunk + 1] = string.char(math.floor(n / 65536) % 256)
    if c3 ~= "=" then chunk[#chunk + 1] = string.char(math.floor(n / 256) % 256) end
    if c4 ~= "=" then chunk[#chunk + 1] = string.char(n % 256) end
    if #chunk >= 2048 then
      out[#out + 1] = table.concat(chunk)
      chunk = {}
    end
  end
  if #chunk > 0 then out[#out + 1] = table.concat(chunk) end
  return table.concat(out)
end
function Deflate(raw) return raw and b64ToRaw(__host_deflateB64(rawToB64(raw))) or "" end
function Inflate(raw) return raw and b64ToRaw(__host_inflateB64(rawToB64(raw))) or "" end

local function makeMemFile(content)
  local pos = 1
  local closed = false
  return {
    read = function(self, fmt)
      if closed then return nil end
      if not fmt or fmt == "*l" or fmt == "l" then
        if pos > #content then return nil end
        local nl = content:find("\n", pos, true)
        local line
        if nl then
          line = content:sub(pos, nl - 1):gsub("\r$", "")
          pos = nl + 1
        else
          line = content:sub(pos)
          pos = #content + 1
        end
        return line
      elseif fmt == "*a" or fmt == "a" then
        local rest = content:sub(pos)
        pos = #content + 1
        return rest
      elseif type(fmt) == "number" then
        if pos > #content then return nil end
        local chunk = content:sub(pos, pos + fmt - 1)
        pos = pos + #chunk
        return chunk
      end
      return nil
    end,
    lines = function(self) return function() return self:read("*l") end end,
    write = function() return true end,
    flush = function() return true end,
    close = function() closed = true return true end,
  }
end

io = io or {}
io.open = function(filepath, mode)
  mode = mode or "r"
  if mode:sub(1, 1) == "w" or mode:sub(1, 1) == "a" then return makeMemFile("") end
  local data = __host_readFile(filepath)
  if not data then return nil, tostring(filepath) .. ": No such file or directory" end
  return makeMemFile(data)
end
io.read = function() return "" end

function loadfile(filepath, mode, env)
  local data = __host_readLua(filepath)
  if not data then return nil, tostring(filepath) .. ": No such file or directory" end
  if env then return load(data, "@" .. tostring(filepath), mode or "t", env) end
  return load(data, "@" .. tostring(filepath), mode or "t")
end

function dofile(filepath)
  local fn, err = loadfile(filepath)
  if not fn then error(err) end
  return fn()
end

table.insert(package.searchers, 2, function(modname)
  local pathBase = modname:gsub("%.", "/")
  local tries = {
    pathBase .. ".lua",
    pathBase .. "/init.lua",
    "runtime/lua/" .. pathBase .. ".lua",
    "runtime/lua/" .. pathBase .. "/init.lua",
  }
  for _, p in ipairs(tries) do
    local data = __host_readLua(p)
    if data then
      local fn, err = load(data, "@" .. p)
      if not fn then error("Error loading module '" .. modname .. "' from " .. p .. ": " .. tostring(err)) end
      return fn
    end
  end
  return "\n\tno host file for module '" .. modname .. "'"
end)

function SetMainObject(obj) __mainObject__ = obj end
function GetTime() return math.floor((os.clock() or 0) * 1000) end
coroutine = {
  create = function(fn) return { _fn = fn, _status = "suspended" } end,
  resume = function(co, ...)
    if type(co) ~= "table" or co._status == "dead" then
      return false, "cannot resume dead coroutine"
    end
    co._status = "running"
    local res = { pcall(co._fn, ...) }
    co._status = "dead"
    return unpack(res)
  end,
  status = function(co) return (type(co) == "table" and co._status) or "dead" end,
  running = function() return nil end,
  yield = function() end,
  wrap = function(fn) return function(...) return fn(...) end end,
}

function GetScriptPath() return "." end
function GetRuntimePath() return "." end
function GetUserPath() return "." end
function MakeDir() end
function RemoveDir() end
function SetWindowTitle() end
function ConClear() end
function ConExecute() end
function ConPrintf(fmt, ...)
  if __host_debug then
    local ok, msg = pcall(string.format, tostring(fmt), ...)
    __host_log(ok and msg or tostring(fmt))
  end
end
function ConPrintTable() end
function RenderInit() end
function GetScreenSize() return 1920, 1080 end
function GetScreenScale() return 1.0 end
function GetVirtualScreenSize() return 1920, 1080 end
function SetClearColor() end
function SetDrawLayer() end
function SetViewport() end
function SetDrawColor() end
function DrawImage() end
function DrawImageQuad() end
function DrawString() end
function DrawStringWidth() return 10 end
function DrawStringCursorIndex() return 1 end
function StripEscapes(text) return tostring(text or ""):gsub("%^%d", ""):gsub("%^x%x%x%x%x%x%x", "") end
function GetAsyncCount() return 0 end
function NewImageHandle()
  return {
    Load = function() end,
    Unload = function() end,
    IsValid = function() return false end,
    IsLoading = function() return false end,
    SetLoadingPriority = function() end,
    ImageSize = function() return 1, 1 end,
  }
end
function NewFileSearch(pattern, dirsOnly)
  local entries = __host_listGlob(pattern) or {}
  local filtered = {}
  for _, e in ipairs(entries) do
    if (dirsOnly and e.isDir) or (not dirsOnly and not e.isDir) then
      filtered[#filtered + 1] = e
    end
  end
  if #filtered == 0 then return nil end
  local idx = 1
  return {
    NextFile = function() idx = idx + 1 return idx <= #filtered end,
    GetFileName = function() return filtered[idx] and filtered[idx].name or "" end,
    GetFileSize = function() return 0 end,
    GetFileModifiedTime = function() return 0 end,
  }
end
function IsKeyDown() return false end
function GetCursorPos() return 0, 0 end
function SetCursorPos() end
function ShowCursor() end
function Copy() end
function Paste() return "" end
function TakeScreenshot() end
function SpawnProcess() end
function OpenURL() end
function Restart() end
function Exit() end
function LaunchSubScript() return 0 end
function AbortSubScript() end
function IsSubScriptRunning() return false end
function LoadModule(fileName, ...)
  if not fileName:match("%.lua$") then fileName = fileName .. ".lua" end
  local func, err = loadfile(fileName)
  if func then return func(...) else error("LoadModule() error loading '"..fileName.."': "..tostring(err)) end
end
function PLoadModule(fileName, ...)
  if not fileName:match("%.lua$") then fileName = fileName .. ".lua" end
  local func, err = loadfile(fileName)
  if func then return PCall(func, ...) else return "PLoadModule() error loading '"..fileName.."': "..tostring(err) end
end
function PCall(func, ...)
  local ret = { pcall(func, ...) }
  if ret[1] then
    table.remove(ret, 1)
    return nil, unpack(ret)
  else
    return ret[2]
  end
end
os = os or {}
os.getenv = function() return nil end
os.remove = function() return true end
os.execute = function() error("os.execute disabled in sandbox") end
`;

/**
 * Lua RPC bridge functions loaded after `Launch.lua` initializes, serializing calculation
 * outputs and upstream `PassiveTree.lua` resolved graph geometry as JSON.
 */
export const POB_LUA_BRIDGE_SCRIPT = String.raw`
local function jsonEscapeStr(s)
  return '"' .. s:gsub('[\\"\0-\31]', function(c)
    if c == '\\' then return '\\\\'
    elseif c == '"' then return '\\"'
    elseif c == '\n' then return '\\n'
    elseif c == '\r' then return '\\r'
    elseif c == '\t' then return '\\t'
    elseif c == '\b' then return '\\b'
    elseif c == '\f' then return '\\f'
    else return string.format('\\u%04x', c:byte()) end
  end) .. '"'
end

local function jsonEncode(val)
  local t = type(val)
  if val == nil then return "null"
  elseif t == "boolean" then return val and "true" or "false"
  elseif t == "number" then
    if val ~= val or val == math.huge or val == -math.huge then return "0" end
    return tostring(val)
  elseif t == "string" then
    return jsonEscapeStr(val)
  elseif t == "table" then
    local mt = getmetatable(val)
    local forceObj = mt and mt.__poetoolkit_json_object == true
    local n = #val
    local isArr = not forceObj
    if isArr then
      if n == 0 then
        for _ in pairs(val) do isArr = false; break end
      else
        local cnt = 0
        for k in pairs(val) do
          cnt = cnt + 1
          if type(k) ~= "number" or k < 1 or k > n or math.floor(k) ~= k then
            isArr = false
            break
          end
        end
        if cnt ~= n then isArr = false end
      end
    end
    local parts = {}
    if isArr then
      for i = 1, n do parts[i] = jsonEncode(val[i]) end
      return "[" .. table.concat(parts, ",") .. "]"
    else
      local idx = 1
      for k, v in pairs(val) do
        if type(k) == "string" and v ~= nil then
          parts[idx] = jsonEscapeStr(k) .. ":" .. jsonEncode(v)
          idx = idx + 1
        end
      end
      return "{" .. table.concat(parts, ",") .. "}"
    end
  end
  return "null"
end

local function safeNum(v, fallback)
  if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then
    return fallback or 0
  end
  return v
end

local function extractSummary(runtimeVer, durationMs)
  local build = __mainObject__.main.modes["BUILD"]
  local out = (build and build.calcsTab and build.calcsTab.mainOutput) or {}
  local activeSkillName = "Default Attack"
  if build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.mainSkill then
    local ms = build.calcsTab.mainEnv.player.mainSkill
    activeSkillName = (ms.activeEffect and ms.activeEffect.grantedEffect and ms.activeEffect.grantedEffect.name)
      or activeSkillName
  end

  local reqStr = safeNum(out.ReqStr)
  local reqDex = safeNum(out.ReqDex)
  local reqInt = safeNum(out.ReqInt)
  local str = safeNum(out.Str)
  local dex = safeNum(out.Dex)
  local intel = safeNum(out.Int)
  local spirit = safeNum(out.Spirit)
  local spiritReserved = safeNum(out.SpiritReserved)
  local spiritUnreserved = safeNum(out.SpiritUnreserved, spirit - spiritReserved)

  local unmet = {}
  if reqStr > str then unmet[#unmet + 1] = string.format("Needs +%d Str", math.ceil(reqStr - str)) end
  if reqDex > dex then unmet[#unmet + 1] = string.format("Needs +%d Dex", math.ceil(reqDex - dex)) end
  if reqInt > intel then unmet[#unmet + 1] = string.format("Needs +%d Int", math.ceil(reqInt - intel)) end
  if spiritUnreserved < 0 then
    unmet[#unmet + 1] = string.format("Spirit over-reserved by %d", math.ceil(-spiritUnreserved))
  end

  local totalDps = safeNum(out.TotalDPS)
  local dotDps = safeNum(out.TotalDotDPS) + safeNum(out.BleedDPS) + safeNum(out.IgniteDPS) + safeNum(out.PoisonDPS)
  local combinedDps = safeNum(out.CombinedDPS, totalDps + dotDps)
  if combinedDps == 0 and totalDps > 0 then combinedDps = totalDps end
  local fullDps = safeNum(out.FullDPS, combinedDps)
  if fullDps == 0 then fullDps = combinedDps end

  local skillBreakdown = {}
  local mainSkillRef = build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.mainSkill
  if build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.activeSkillList then
    for _, sk in ipairs(build.calcsTab.mainEnv.player.activeSkillList) do
      local skName = sk.activeEffect and sk.activeEffect.grantedEffect and sk.activeEffect.grantedEffect.name
      if skName and sk.skillData then
        local isMain = (sk == mainSkillRef)
        local skOut = isMain and out or (type(sk.output) == "table" and sk.output or nil)
        local skHit = skOut and safeNum(skOut.TotalDPS) or 0
        local skDot = skOut and (safeNum(skOut.TotalDotDPS) + safeNum(skOut.BleedDPS) + safeNum(skOut.IgniteDPS) + safeNum(skOut.PoisonDPS)) or 0
        local skCombined = skOut and safeNum(skOut.CombinedDPS, skHit + skDot) or 0
        if skCombined == 0 and skHit > 0 then skCombined = skHit end
        skillBreakdown[#skillBreakdown + 1] = {
          name = skName,
          dps = isMain and combinedDps or skCombined,
          hitDps = isMain and totalDps or skHit,
          dotDps = isMain and dotDps or skDot,
          averageHit = skOut and safeNum(skOut.AverageDamage) or 0,
          speed = skOut and safeNum(skOut.Speed) or 0,
        }
        if #skillBreakdown >= 8 then break end
      end
    end
  end

  local treeVer = (build and build.spec and build.spec.treeVersion) or latestTreeVersion or "1_0"

  return {
    totalDps = totalDps,
    combinedDps = combinedDps,
    fullDps = fullDps,
    hitDps = totalDps,
    dotDps = dotDps,
    averageHit = safeNum(out.AverageDamage),
    critChance = safeNum(out.CritChance),
    critMultiplier = safeNum(out.CritMultiplier, 1) * 100,
    speed = safeNum(out.Speed),
    hitChance = safeNum(out.HitChance, 100),
    activeSkillName = activeSkillName,
    skillBreakdown = skillBreakdown,
    ehp = safeNum(out.TotalEHP),
    life = safeNum(out.Life),
    lifeUnreserved = safeNum(out.LifeUnreserved, safeNum(out.Life)),
    energyShield = safeNum(out.EnergyShield),
    mana = safeNum(out.Mana),
    manaUnreserved = safeNum(out.ManaUnreserved, safeNum(out.Mana)),
    armour = safeNum(out.Armour),
    evasion = safeNum(out.Evasion),
    blockChance = safeNum(out.BlockChance),
    fireRes = safeNum(out.FireResist),
    coldRes = safeNum(out.ColdResist),
    lightningRes = safeNum(out.LightningResist),
    chaosRes = safeNum(out.ChaosResist),
    fireResOvercap = safeNum(out.FireResistOverCap),
    coldResOvercap = safeNum(out.ColdResistOverCap),
    lightningResOvercap = safeNum(out.LightningResistOverCap),
    chaosResOvercap = safeNum(out.ChaosResistOverCap),
    spirit = spirit,
    spiritReserved = spiritReserved,
    spiritUnreserved = spiritUnreserved,
    str = str,
    dex = dex,
    int = intel,
    reqStr = reqStr,
    reqDex = reqDex,
    reqInt = reqInt,
    unmetRequirements = unmet,
    runtimeVersion = runtimeVer or tostring(__mainObject__.versionNumber or "unknown"),
    treeVersion = tostring(treeVer),
    calculatedAtMs = 0,
    durationMs = durationMs or 0,
    warnings = {},
  }
end

function __poetoolkit_boot()
  dofile("Launch.lua")
  __mainObject__.devMode = true
  __mainObject__:OnInit()
  -- Skip desktop GUI Unique/Rare browser template preloading (~7s saved on cold boot)
  if __mainObject__.main and __mainObject__.main.onFrameFuncs then
    __mainObject__.main.onFrameFuncs["LoadItems"] = nil
  end
  __mainObject__:OnFrame()
  if __mainObject__.promptMsg then
    error("PoB boot error: " .. tostring(__mainObject__.promptMsg))
  end
  return jsonEncode({
    version = tostring(__mainObject__.versionNumber or "unknown"),
    treeVersion = tostring(latestTreeVersion or "1_0"),
  })
end

function __poetoolkit_calculate(xmlText, runtimeVer)
  local t0 = GetTime()
  __mainObject__.promptMsg = nil
  __mainObject__.main:SetMode("BUILD", false, "PoEToolkit", xmlText)
  __mainObject__:OnFrame()
  if __mainObject__.promptMsg then
    local err = tostring(__mainObject__.promptMsg)
    __mainObject__.promptMsg = nil
    error("PoB build load error: " .. err)
  end
  local elapsed = math.max(0, GetTime() - t0)
  return jsonEncode(extractSummary(runtimeVer, elapsed))
end

function __poetoolkit_export_tree(requestedVersion, runtimeVer)
  local ver = (requestedVersion and requestedVersion ~= "" and treeVersions and treeVersions[requestedVersion])
    and requestedVersion
    or (latestTreeVersion or "1_0")
  local tree = __mainObject__.main:LoadTree(ver)
  if not tree then
    error("Failed to load passive tree version: " .. tostring(ver))
  end

  local nodesOut = {}
  local nodeIndex = {}
  local decorationsOut = {}
  local minX, maxX, minY, maxY = 1e9, -1e9, 1e9, -1e9

  -- Mastery artwork placeholders (isOnlyImage): drawn, never allocatable, never in the graph.
  local function isDecoration(n)
    return type(n) == "table" and (n.type == "OnlyImage" or n.isOnlyImage == true)
  end

  local function sizeOf(t)
    if type(t) == "table" and type(t.width) == "number" and type(t.height) == "number" then
      return { w = t.width, h = t.height }
    end
    return nil
  end

  -- Diagnostics for the artwork drift report: every boolean is* flag upstream sets on nodes.
  local nodeFlags = {}
  for _, node in pairs(tree.nodes) do
    if type(node) == "table" then
      for k, v in pairs(node) do
        if v == true and type(k) == "string" and k:match("^is%u") then
          nodeFlags[k] = (nodeFlags[k] or 0) + 1
        end
      end
    end
  end

  for id, node in pairs(tree.nodes) do
    if type(id) == "number" and isDecoration(node) and type(node.x) == "number" and type(node.y) == "number" then
      decorationsOut[#decorationsOut + 1] = {
        id = id,
        x = math.floor(node.x * 10 + 0.5) / 10,
        y = math.floor(node.y * 10 + 0.5) / 10,
        image = type(node.activeEffectImage) == "string" and node.activeEffectImage or nil,
        icon = type(node.icon) == "string" and node.icon or nil,
        size = sizeOf(node.targetSize),
      }
    elseif type(id) == "number" and type(node) == "table" and type(node.x) == "number" and type(node.y) == "number" then
      local kind = "normal"
      if node.type == "Keystone" or node.isKeystone then
        kind = "keystone"
      elseif node.type == "Notable" or node.isNotable then
        kind = "notable"
      elseif node.type == "Mastery" or node.isMastery then
        kind = "mastery"
      elseif node.type == "Socket" or node.isJewelSocket then
        kind = "socket"
      elseif node.type == "ClassStart" or node.classStartIndex ~= nil then
        kind = "class-start"
      elseif node.isAscendancyStart then
        kind = "ascendancy-start"
      elseif node.isAttribute or (node.dn and tostring(node.dn):lower() == "attribute") then
        kind = "attribute"
      elseif node.ascendancyName and node.ascendancyName ~= "" then
        kind = "ascendancy"
      end

      local stats = {}
      if type(node.sd) == "table" then
        for _, line in ipairs(node.sd) do
          stats[#stats + 1] = tostring(line)
        end
      end

      local neighbors = {}
      local seenNb = {}
      if type(node.linkedId) == "table" then
        for _, nbId in ipairs(node.linkedId) do
          if type(nbId) == "number" and not seenNb[nbId] and not isDecoration(tree.nodes[nbId]) then
            seenNb[nbId] = true
            neighbors[#neighbors + 1] = nbId
          end
        end
      elseif type(node.linked) == "table" then
        for _, nb in ipairs(node.linked) do
          if type(nb) == "table" and type(nb.id) == "number" and not seenNb[nb.id] and not isDecoration(nb) then
            seenNb[nb.id] = true
            neighbors[#neighbors + 1] = nb.id
          end
        end
      end

      if node.x < minX then minX = node.x end
      if node.x > maxX then maxX = node.x end
      if node.y < minY then minY = node.y end
      if node.y > maxY then maxY = node.y end

      local entry = {
        id = id,
        stringId = (type(node.stringId) == "string" and node.stringId ~= "") and node.stringId or nil,
        name = tostring(node.dn or node.name or ("Node " .. tostring(id))),
        kind = kind,
        x = math.floor(node.x * 10 + 0.5) / 10,
        y = math.floor(node.y * 10 + 0.5) / 10,
        group = type(node.g) == "number" and node.g or (type(node.group) == "table" and node.group.id or 0),
        orbit = type(node.o) == "number" and node.o or (type(node.orbit) == "number" and node.orbit or 0),
        orbitIndex = type(node.oidx) == "number" and node.oidx or (type(node.orbitIndex) == "number" and node.orbitIndex or 0),
        stats = stats,
        neighbors = neighbors,
        ascendancyName = (node.ascendancyName and node.ascendancyName ~= "") and tostring(node.ascendancyName) or nil,
        classStartIndex = type(node.classStartIndex) == "number" and node.classStartIndex or nil,
        isAttributeChoice = (kind == "attribute") or nil,
        -- Artwork: sprite keys resolved against art.sheets, sizes in tree units (PoB targetSize).
        icon = type(node.icon) == "string" and node.icon or nil,
        iconSize = sizeOf(node.targetSize),
        frame = (type(node.overlay) == "table" and type(node.overlay.alloc) == "string") and {
          alloc = node.overlay.alloc,
          path = type(node.overlay.path) == "string" and node.overlay.path or node.overlay.alloc,
          unalloc = type(node.overlay.unalloc) == "string" and node.overlay.unalloc or node.overlay.alloc,
        } or nil,
        frameSize = type(node.targetSize) == "table" and sizeOf(node.targetSize.overlay) or nil,
      }
      nodesOut[#nodesOut + 1] = entry
      nodeIndex[id] = node
    end
  end

  local edgesOut = {}
  local seenEdge = {}
  for _, nA in ipairs(nodesOut) do
    local rawA = nodeIndex[nA.id]
    for _, nbId in ipairs(nA.neighbors) do
      local a, b = nA.id, nbId
      if a > b then a, b = b, a end
      local edgeKey = tostring(a) .. ":" .. tostring(b)
      if not seenEdge[edgeKey] and nodeIndex[nbId] then
        seenEdge[edgeKey] = true
        local rawB = nodeIndex[nbId]
        -- Mirror upstream PassiveTree.lua: never emit visual bridges between the main tree
        -- center (class-start) and ascendancy islands at the outer edge, or across ascendancies.
        local ascA = (rawA.ascendancyName and rawA.ascendancyName ~= "") and tostring(rawA.ascendancyName) or ""
        local ascB = (rawB.ascendancyName and rawB.ascendancyName ~= "") and tostring(rawB.ascendancyName) or ""
        local crossAscendancy = ascA ~= ascB
        if not crossAscendancy then
          local sameGroupOrbit =
            rawA.g and rawB.g and rawA.g == rawB.g and
            rawA.o and rawB.o and rawA.o == rawB.o and rawA.o > 0 and
            tree.groups and tree.groups[rawA.g] and tree.orbitRadii and tree.orbitRadii[rawA.o + 1]
          if sameGroupOrbit then
            local grp = tree.groups[rawA.g]
            local radius = tree.orbitRadii[rawA.o + 1]
            local angA = math.atan2(rawA.y - grp.y, rawA.x - grp.x)
            local angB = math.atan2(rawB.y - grp.y, rawB.x - grp.x)
            local diff = angB - angA
            while diff > math.pi do diff = diff - 2 * math.pi end
            while diff < -math.pi do diff = diff + 2 * math.pi end
            edgesOut[#edgesOut + 1] = {
              from = a,
              to = b,
              isOrbitArc = true,
              cx = math.floor(grp.x * 10 + 0.5) / 10,
              cy = math.floor(grp.y * 10 + 0.5) / 10,
              radius = radius,
              startAngle = math.floor(angA * 10000 + 0.5) / 10000,
              endAngle = math.floor(angB * 10000 + 0.5) / 10000,
              counterclockwise = diff < 0,
            }
          else
            edgesOut[#edgesOut + 1] = {
              from = a,
              to = b,
              isOrbitArc = false,
            }
          end
        end
      end
    end
  end

  local classesOut = {}
  if type(tree.classes) == "table" then
    for classId, cls in pairs(tree.classes) do
      if type(classId) == "number" and type(cls) == "table" then
        local ascs = {}
        if type(cls.classes) == "table" then
          for ascId, asc in pairs(cls.classes) do
            if type(ascId) == "number" and ascId > 0 and type(asc) == "table" then
              ascs[#ascs + 1] = {
                id = ascId,
                name = tostring(asc.name or ("Ascendancy " .. tostring(ascId))),
                internalId = (type(asc.internalId) == "string" and asc.internalId ~= "") and asc.internalId or nil,
                startNodeId = type(asc.startNodeId) == "number" and asc.startNodeId or nil,
              }
            end
          end
        end
        table.sort(ascs, function(x, y) return x.id < y.id end)
        classesOut[#classesOut + 1] = {
          id = classId,
          name = tostring(cls.name or ("Class " .. tostring(classId))),
          startNodeId = type(cls.startNodeId) == "number" and cls.startNodeId or 0,
          ascendancies = ascs,
        }
      end
    end
  end
  table.sort(classesOut, function(x, y) return x.id < y.id end)

  -- Artwork manifest: upstream spriteCoords (sheet file -> key -> rect), frame sets per node type,
  -- ascendancy portrait placements, and decoration placements. Sheets live next to tree.lua.
  local jsonObjMt = { __poetoolkit_json_object = true }
  local sheetsOut = setmetatable({}, jsonObjMt)
  local sheetCount = 0
  if type(tree.spriteCoords) == "table" then
    for sheet, entries in pairs(tree.spriteCoords) do
      if type(sheet) == "string" and type(entries) == "table" then
        local rects = setmetatable({}, jsonObjMt)
        for key, r in pairs(entries) do
          if type(key) == "string" and type(r) == "table" and type(r.w) == "number" then
            rects[key] = { x = r.x, y = r.y, w = r.w, h = r.h }
          end
        end
        sheetsOut[sheet] = rects
        sheetCount = sheetCount + 1
      end
    end
  end
  local legacyDdsSheets = 0
  if type(tree.ddsCoords) == "table" then
    for _ in pairs(tree.ddsCoords) do legacyDdsSheets = legacyDdsSheets + 1 end
  end
  local overlaysOut = setmetatable({}, jsonObjMt)
  if type(tree.nodeOverlay) == "table" then
    for typ, o in pairs(tree.nodeOverlay) do
      if type(typ) == "string" and type(o) == "table" and type(o.alloc) == "string" then
        overlaysOut[typ] = { alloc = o.alloc, path = o.path or o.alloc, unalloc = o.unalloc or o.alloc }
      end
    end
  end
  setmetatable(nodeFlags, jsonObjMt)
  local ascBackgroundsOut = {}
  if type(tree.ascendNameMap) == "table" then
    for name, data in pairs(tree.ascendNameMap) do
      local asc = type(data) == "table" and data.ascendClass or nil
      local bg = type(asc) == "table" and asc.background or nil
      if type(name) == "string" and type(bg) == "table" and type(bg.image) == "string" then
        ascBackgroundsOut[#ascBackgroundsOut + 1] = {
          name = name,
          image = bg.image,
          x = bg.x or 0,
          y = bg.y or 0,
          width = bg.width or 0,
          height = bg.height or 0,
          replace = type(asc.replace) == "string" and asc.replace or nil,
          replaceBy = type(asc.replaceBy) == "string" and asc.replaceBy or nil,
        }
      end
    end
  end
  table.sort(ascBackgroundsOut, function(a, b) return a.name < b.name end)
  table.sort(decorationsOut, function(a, b) return a.id < b.id end)

  return jsonEncode({
    version = tostring(ver),
    runtimeVersion = runtimeVer or tostring(__mainObject__.versionNumber or "unknown"),
    bounds = { minX = minX, maxX = maxX, minY = minY, maxY = maxY },
    nodes = nodesOut,
    edges = edgesOut,
    classes = classesOut,
    art = {
      sheets = sheetCount > 0 and sheetsOut or nil,
      legacyDdsSheets = legacyDdsSheets,
      nodeOverlays = overlaysOut,
      ascendancyBackgrounds = ascBackgroundsOut,
      decorations = decorationsOut,
    },
    diagnostics = {
      nodeFlags = nodeFlags,
    },
  })
end

function __poetoolkit_export_planner_catalog(runtimeVer)
  local jsonObjMt = { __poetoolkit_json_object = true }
  local d = _G.data
  if type(d) ~= "table" then
    return jsonEncode({
      runtimeVersion = runtimeVer or "unknown",
      gems = {},
      uniques = {},
      inventorySlots = setmetatable({}, jsonObjMt),
    })
  end

  local gemsOut = {}
  local seenGameId = {}
  if type(d.gems) == "table" then
    for gemId, g in pairs(d.gems) do
      if type(gemId) == "string" and type(g) == "table" and type(g.gameId) == "string" and g.gameId ~= "" then
        local gKey = g.gameId:lower()
        if not seenGameId[gKey] then
          seenGameId[gKey] = true
          local tags = type(g.tags) == "table" and g.tags or {}
          gemsOut[#gemsOut + 1] = {
            gemId = gemId,
            gameId = g.gameId,
            name = tostring(g.name or g.baseTypeName or gemId),
            variantId = (type(g.variantId) == "string" and g.variantId ~= "") and g.variantId or nil,
            grantedEffectId = (type(g.grantedEffectId) == "string" and g.grantedEffectId ~= "") and g.grantedEffectId or nil,
            baseTypeName = (type(g.baseTypeName) == "string" and g.baseTypeName ~= "") and g.baseTypeName or nil,
            isSupport = tags.support == true,
            isMeta = tags.meta == true,
          }
        end
      end
    end
  end
  table.sort(gemsOut, function(a, b) return a.gameId < b.gameId end)

  local uniquesOut = {}
  local seenUnique = {}
  if type(d.uniques) == "table" then
    for _, list in pairs(d.uniques) do
      if type(list) == "table" then
        for _, raw in ipairs(list) do
          if type(raw) == "string" then
            local cleaned = raw:gsub("\r\n", "\n"):gsub("^%s+", ""):gsub("%s+$", "")
            local nl1 = cleaned:find("\n", 1, true)
            if nl1 then
              local uName = cleaned:sub(1, nl1 - 1):gsub("^%s+", ""):gsub("%s+$", "")
              local rest = cleaned:sub(nl1 + 1)
              local nl2 = rest:find("\n", 1, true)
              local baseType = (nl2 and rest:sub(1, nl2 - 1) or rest):gsub("^%s+", ""):gsub("%s+$", "")
              local key = uName:lower()
              if uName ~= "" and not seenUnique[key] then
                seenUnique[key] = true
                uniquesOut[#uniquesOut + 1] = {
                  name = uName,
                  baseType = baseType,
                  rawText = "Rarity: Unique\n" .. cleaned,
                }
              end
            end
          end
        end
      end
    end
  end
  table.sort(uniquesOut, function(a, b) return a.name < b.name end)

  local slotsOut = setmetatable({}, jsonObjMt)
  if type(d.buildFileInventorySlotMap) == "table" then
    for pobSlot, info in pairs(d.buildFileInventorySlotMap) do
      if type(pobSlot) == "string" and type(info) == "table" and type(info.id) == "string" then
        slotsOut[pobSlot] = {
          inventoryId = info.id,
          slotX = type(info.slot_x) == "number" and info.slot_x or 0,
          slotY = type(info.slot_y) == "number" and info.slot_y or 0,
        }
      end
    end
  end

  return jsonEncode({
    runtimeVersion = runtimeVer or tostring(__mainObject__ and __mainObject__.versionNumber or "unknown"),
    gems = gemsOut,
    uniques = uniquesOut,
    inventorySlots = slotsOut,
  })
end
`;
