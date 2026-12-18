#!/usr/bin/env node
/**
 * Extracts the public TypeScript API of PoEToolkit into a JSON model for the Sphinx site.
 *
 * TypeDoc (configured by `typedoc.json` + `tsconfig.docs.json`) parses the TSDoc comments of
 * every entry point; this script flattens its reflection model into `docs/_build/api.json`,
 * which `docs/_ext/tsapi.py` renders as Sphinx JavaScript-domain objects. It also introspects the
 * built `@poetoolkit/core` at runtime to tabulate Zod configuration schemas (types, defaults,
 * constraints) and the plugin error-code catalog.
 *
 * Documentation gate: the script exits with status 1 when a public export, method, or contract
 * property has no TSDoc summary (see `isContractFile`). Pass `--allow-undocumented` to only warn.
 *
 * Usage: node scripts/docs/extract-api.mjs [--out docs/_build/api.json] [--allow-undocumented]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Minimatch } from 'minimatch';
import * as td from 'typedoc';

// TypeDoc 0.28.x invokes Minimatch.prototype.matchOne(childPath, row, partial), which minimatch 11
// removed when replacing its internal matcher. Shim it onto Minimatch.prototype.match(..., partial)
// while package.json overrides minimatch to >=11.0.8 to resolve GHSA-g3hv-75wg-m249 / GHSA-c859-jr93-m5j4.
if (typeof Minimatch.prototype.matchOne !== 'function') {
  Minimatch.prototype.matchOne = function matchOneShim(fileParts, _patternRow, partial) {
    const candidate = Array.isArray(fileParts) ? fileParts.join('/') : String(fileParts);
    return this.match(candidate, Boolean(partial));
  };
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const OUT = path.resolve(ROOT, outArg >= 0 ? args[outArg + 1] : 'docs/_build/api.json');
const ALLOW_UNDOCUMENTED = args.includes('--allow-undocumented');

const K = td.ReflectionKind;

const PACKAGES = [
  ['packages/core/', '@poetoolkit/core'],
  ['packages/native-os/', '@poetoolkit/native-os'],
  ['apps/desktop/', '@poetoolkit/desktop'],
];

/** Files whose interface/class *properties* must all be documented (the plugin contracts). */
const CONTRACT_FILES = [
  'packages/core/src/plugins/',
  'packages/core/src/overlay/layout.ts',
  'packages/native-os/src/interfaces.ts',
  'apps/desktop/src/renderer/src/plugins/types.ts',
  'apps/desktop/src/main/context.ts',
];
const isContractFile = (file) => CONTRACT_FILES.some((p) => file.startsWith(p));

const rel = (full) => path.relative(ROOT, full).split(path.sep).join('/');
const packageOf = (file) => PACKAGES.find(([prefix]) => file.startsWith(prefix))?.[1] ?? null;

// ----------------------------------------------------------------------------- build core

function ensureCoreBuild() {
  const dist = path.join(ROOT, 'packages/core/dist/index.js');
  const srcDir = path.join(ROOT, 'packages/core/src');
  let newest = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else newest = Math.max(newest, fs.statSync(full).mtimeMs);
    }
  };
  walk(srcDir);
  if (!fs.existsSync(dist) || fs.statSync(dist).mtimeMs < newest) {
    console.log('[docs] building @poetoolkit/core for runtime schema introspection');
    const tsc = path.join(ROOT, 'node_modules/typescript/bin/tsc');
    execFileSync(process.execPath, [tsc, '-p', path.join(ROOT, 'packages/core/tsconfig.json')], {
      stdio: 'inherit',
    });
  }
  return dist;
}

// ----------------------------------------------------------------------------- comments

/** Fullname (Sphinx target) of every reflection that will be rendered, filled during the walk. */
const targetNames = new Map(); // reflection id -> fullname

function linkTarget(part) {
  const t = part.target;
  if (typeof t === 'string') return { url: t };
  if (t instanceof td.Reflection) {
    // Signatures and parameters link to their owning declaration.
    let refl = t;
    while (refl && !targetNames.has(refl.id) && refl.parent) refl = refl.parent;
    if (refl && targetNames.has(refl.id)) return { name: targetNames.get(refl.id) };
  }
  return null;
}

/** Converts TypeDoc comment display parts to MyST Markdown. Links become `{js:obj}` roles. */
function partsToMd(parts = []) {
  let out = '';
  for (const part of parts) {
    if (part.kind === 'text' || part.kind === 'code') {
      out += part.text;
    } else if (part.kind === 'inline-tag') {
      if (part.tag === '@link' || part.tag === '@linkcode' || part.tag === '@linkplain') {
        const text = part.text.trim();
        const target = linkTarget(part);
        if (target?.name) out += `{js:obj}\`${text} <${target.name}>\``;
        else if (target?.url) out += `[${text}](${target.url})`;
        else out += `\`${text}\``;
      } else {
        out += part.text;
      }
    } else if (part.kind === 'relative-link') {
      out += part.text;
    }
  }
  return out.trim();
}

function commentToDoc(comment) {
  if (!comment) return null;
  const doc = { summary: partsToMd(comment.summary) };
  for (const tag of comment.blockTags ?? []) {
    const md = partsToMd(tag.content);
    switch (tag.tag) {
      case '@remarks':
        doc.remarks = md;
        break;
      case '@returns':
        doc.returns = md;
        break;
      case '@example':
        (doc.examples ??= []).push(md);
        break;
      case '@throws':
        (doc.throws ??= []).push(md);
        break;
      case '@see':
        (doc.see ??= []).push(md);
        break;
      case '@deprecated':
        doc.deprecated = md || 'Deprecated.';
        break;
      case '@defaultValue':
      case '@default':
        doc.defaultValue = md;
        break;
      default:
        break; // @param / @typeParam are attached to their reflections by TypeDoc
    }
  }
  if (comment.modifierTags?.has('@deprecated') && !doc.deprecated) doc.deprecated = 'Deprecated.';
  return doc;
}

const hasSummary = (doc) => Boolean(doc && (doc.summary || doc.deprecated));

// ----------------------------------------------------------------------------- types

const needsParens = (t) =>
  t && (t.type === 'union' || t.type === 'intersection' || t.type === 'conditional' ||
    (t.type === 'reflection' && t.declaration.signatures?.length));

const ZOD_KEEP_ARGS = new Set(['infer', 'z.infer', 'TypeOf', 'input', 'output', 'z.input', 'z.output']);

function typeStr(t) {
  if (!t) return 'unknown';
  switch (t.type) {
    case 'intrinsic':
      return t.name;
    case 'literal':
      if (t.value === null) return 'null';
      if (typeof t.value === 'string') return `'${t.value.replace(/'/g, "\\'")}'`;
      if (typeof t.value === 'object') return `${t.value.negative ? '-' : ''}${t.value.value}n`;
      return String(t.value);
    case 'reference': {
      const args = t.typeArguments ?? [];
      if (t.package === 'zod') {
        const name = t.name.startsWith('z.') ? t.name : `z.${t.name}`;
        if (ZOD_KEEP_ARGS.has(t.name)) return `${name}<${args.map(typeStr).join(', ')}>`;
        return args.length ? `${name}<…>` : name;
      }
      return args.length ? `${t.name}<${args.map(typeStr).join(', ')}>` : t.name;
    }
    case 'array':
      return needsParens(t.elementType) ? `(${typeStr(t.elementType)})[]` : `${typeStr(t.elementType)}[]`;
    case 'union':
      return t.types.map(typeStr).join(' | ');
    case 'intersection':
      return t.types.map((x) => (needsParens(x) ? `(${typeStr(x)})` : typeStr(x))).join(' & ');
    case 'tuple':
      return `[${(t.elements ?? []).map(typeStr).join(', ')}]`;
    case 'namedTupleMember':
      return `${t.name}${t.isOptional ? '?' : ''}: ${typeStr(t.element)}`;
    case 'optional':
      return `${typeStr(t.elementType)}?`;
    case 'rest':
      return `...${typeStr(t.elementType)}`;
    case 'typeOperator':
      return `${t.operator} ${typeStr(t.target)}`;
    case 'indexedAccess':
      return `${typeStr(t.objectType)}[${typeStr(t.indexType)}]`;
    case 'query':
      return `typeof ${typeStr(t.queryType)}`;
    case 'reflection':
      return reflectionTypeStr(t.declaration);
    default:
      return t.toString();
  }
}

function signatureStr(sig, arrow) {
  const tps = sig.typeParameters?.length ? `<${sig.typeParameters.map((p) => p.name).join(', ')}>` : '';
  const ps = (sig.parameters ?? []).map(paramStr).join(', ');
  const ret = typeStr(sig.type);
  return arrow ? `${tps}(${ps}) => ${ret}` : `${tps}(${ps}): ${ret}`;
}

function paramStr(p) {
  const rest = p.flags.isRest ? '...' : '';
  const opt = p.flags.isOptional ? '?' : '';
  return `${rest}${p.name}${opt}: ${typeStr(p.type)}`;
}

function reflectionTypeStr(decl) {
  if (decl.signatures?.length) {
    const sigs = decl.signatures.map((s) => signatureStr(s, true));
    return sigs.length === 1 ? sigs[0] : `{ ${sigs.map((s) => s.replace(' => ', ': ')).join('; ')} }`;
  }
  const members = [];
  for (const idx of decl.indexSignatures ?? []) {
    const p = idx.parameters?.[0];
    members.push(`[${p?.name ?? 'key'}: ${typeStr(p?.type)}]: ${typeStr(idx.type)}`);
  }
  for (const child of decl.children ?? []) {
    if (child.kindOf(K.Method)) {
      for (const s of child.signatures ?? []) members.push(`${child.name}${signatureStr(s, false)}`);
    } else {
      const ro = child.flags.isReadonly ? 'readonly ' : '';
      members.push(`${ro}${child.name}${child.flags.isOptional ? '?' : ''}: ${typeStr(child.type)}`);
    }
  }
  return members.length ? `{ ${members.join('; ')} }` : '{}';
}

// ----------------------------------------------------------------------------- reflections

const undocumented = [];

function sourceOf(refl) {
  const src = refl.sources?.[0];
  return src ? { file: rel(src.fullFileName), line: src.line } : { file: null, line: null };
}

function paramsOf(sig) {
  const params = [];
  const docs = [];
  for (const p of sig.parameters ?? []) {
    params.push({
      name: p.name,
      type: typeStr(p.type),
      optional: Boolean(p.flags.isOptional || p.defaultValue),
      rest: Boolean(p.flags.isRest),
      default: p.defaultValue ?? null,
    });
    const md = partsToMd(p.comment?.summary);
    if (md) docs.push({ name: p.name, md });
    // Documented destructured options: `@param options.foo`
    if (p.type?.type === 'reflection') {
      for (const child of p.type.declaration.children ?? []) {
        const cmd = partsToMd(child.comment?.summary);
        if (cmd) docs.push({ name: `${p.name}.${child.name}`, md: cmd });
      }
    }
  }
  return { params, docs };
}

function typeParamsOf(owner) {
  return (owner.typeParameters ?? []).map((tp) => ({
    name: tp.name,
    constraint: tp.type ? typeStr(tp.type) : null,
    default: tp.default ? typeStr(tp.default) : null,
    md: partsToMd(tp.comment?.summary),
  }));
}

function signatureEntry(sig) {
  const { params, docs } = paramsOf(sig);
  const doc = commentToDoc(sig.comment);
  return {
    typeParams: typeParamsOf(sig),
    params,
    paramDocs: docs,
    returns: typeStr(sig.type),
    doc,
  };
}

function flagsOf(refl) {
  return {
    static: Boolean(refl.flags.isStatic),
    readonly: Boolean(refl.flags.isReadonly || refl.flags.isConst),
    optional: Boolean(refl.flags.isOptional),
    abstract: Boolean(refl.flags.isAbstract),
  };
}

function check(fullname, kindLabel, doc, file) {
  if (!hasSummary(doc)) undocumented.push(`${file}: ${fullname} (${kindLabel})`);
}

function memberEntry(parent, child, file) {
  const fullname = `${parent}.${child.name}`;
  targetNames.set(child.id, fullname);
  const base = { name: child.name, fullname, flags: flagsOf(child), ...sourceOf(child) };

  if (child.kindOf(K.Constructor)) return null;
  if (child.kindOf(K.Method)) {
    const sigs = (child.signatures ?? []).map(signatureEntry);
    check(fullname, 'method', sigs[0]?.doc, file);
    return { ...base, kind: 'method', signatures: sigs, doc: sigs[0]?.doc ?? null };
  }
  if (child.kindOf(K.Accessor)) {
    const getter = child.getSignature;
    const doc = commentToDoc(getter?.comment ?? child.comment);
    check(fullname, 'accessor', doc, file);
    return {
      ...base,
      kind: 'property',
      type: typeStr(getter?.type ?? child.setSignature?.parameters?.[0]?.type),
      flags: { ...base.flags, readonly: !child.setSignature },
      doc,
    };
  }
  // Property (including function-typed properties of interfaces)
  const doc = commentToDoc(child.comment);
  if (isContractFile(file)) check(fullname, 'property', doc, file);
  return { ...base, kind: 'property', type: typeStr(child.type), doc };
}

function heritage(refl) {
  return {
    extends: (refl.extendedTypes ?? []).map(typeStr),
    implements: (refl.implementedTypes ?? []).map(typeStr),
  };
}

function declarationEntry(refl, pkg) {
  const fullname = refl.name;
  const src = sourceOf(refl);
  const base = { name: refl.name, fullname, package: pkg, ...src, flags: flagsOf(refl) };

  if (refl.kindOf(K.Class) || refl.kindOf(K.Interface)) {
    const kind = refl.kindOf(K.Class) ? 'class' : 'interface';
    const doc = commentToDoc(refl.comment);
    check(fullname, kind, doc, src.file);
    const ctor = refl.children?.find((c) => c.kindOf(K.Constructor))?.signatures?.[0];
    const members = (refl.children ?? [])
      .filter((c) => !c.inheritedFrom && !c.flags.isPrivate && !c.flags.isProtected)
      .map((c) => memberEntry(fullname, c, src.file))
      .filter(Boolean);
    return {
      ...base,
      kind,
      doc,
      typeParams: typeParamsOf(refl),
      heritage: heritage(refl),
      constructor: ctor ? signatureEntry(ctor) : null,
      members,
    };
  }
  if (refl.kindOf(K.Function)) {
    const sigs = (refl.signatures ?? []).map(signatureEntry);
    check(fullname, 'function', sigs[0]?.doc, src.file);
    return { ...base, kind: 'function', signatures: sigs, doc: sigs[0]?.doc ?? null };
  }
  if (refl.kindOf(K.TypeAlias)) {
    const doc = commentToDoc(refl.comment);
    check(fullname, 'type alias', doc, src.file);
    return { ...base, kind: 'type', doc, typeParams: typeParamsOf(refl), type: typeStr(refl.type) };
  }
  if (refl.kindOf(K.Variable)) {
    const doc = commentToDoc(refl.comment);
    check(fullname, 'variable', doc, src.file);
    return { ...base, kind: 'variable', doc, type: typeStr(refl.type), schemaRef: zodShapeDocs(refl) };
  }
  if (refl.kindOf(K.Enum)) {
    const doc = commentToDoc(refl.comment);
    check(fullname, 'enum', doc, src.file);
    const members = (refl.children ?? []).map((c) => {
      targetNames.set(c.id, `${fullname}.${c.name}`);
      return { name: c.name, fullname: `${fullname}.${c.name}`, kind: 'property', type: typeStr(c.type), doc: commentToDoc(c.comment), flags: flagsOf(c), ...sourceOf(c) };
    });
    return { ...base, kind: 'enum', doc, members };
  }
  return null;
}

/** For `const X = z.object({...})`, the TSDoc comment of each shape field. */
function zodShapeDocs(refl) {
  const t = refl.type;
  if (t?.type !== 'reference' || t.package !== 'zod' || t.name !== 'ZodObject') return null;
  const shape = t.typeArguments?.[0];
  if (shape?.type !== 'reflection') return null;
  const out = {};
  for (const child of shape.declaration.children ?? []) out[child.name] = partsToMd(child.comment?.summary);
  return out;
}

// ----------------------------------------------------------------------------- module docs

/** Reads the leading `@module` / `@packageDocumentation` JSDoc block of a source file. */
function moduleDocOf(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const m = /^\s*\/\*\*([\s\S]*?)\*\//.exec(text);
  if (!m || !/@(module|packageDocumentation)\b/.test(m[1])) return null;
  return m[1]
    .split('\n')
    .map((line) => line.replace(/^\s*\* ?/, ''))
    .filter((line) => !/^@(module|packageDocumentation)\b/.test(line.trim()))
    .join('\n')
    .trim();
}

// ----------------------------------------------------------------------------- zod runtime

function zodDefOf(schema) {
  return schema?._zod?.def ?? schema?.def ?? null;
}

function zodDescribe(schema, exportsByValue) {
  let s = schema;
  let defVal;
  let hasDefault = false;
  let optional = false;
  let nullable = false;
  for (let guard = 0; guard < 20; guard++) {
    const d = zodDefOf(s);
    const kind = d?.type;
    if (kind === 'default' || kind === 'prefault') {
      hasDefault = true;
      defVal = typeof d.defaultValue === 'function' ? d.defaultValue() : d.defaultValue;
      s = d.innerType;
    } else if (kind === 'optional') {
      optional = true;
      s = d.innerType;
    } else if (kind === 'nullable') {
      nullable = true;
      s = d.innerType;
    } else if (kind === 'pipe') {
      s = d.out ?? d.in;
    } else if (kind === 'catch' || kind === 'readonly' || kind === 'nonoptional') {
      s = d.innerType;
    } else break;
  }
  const ref = exportsByValue.get(s) ?? null;
  const constraints = [];
  let type;
  const d = zodDefOf(s);
  const kind = d?.type;
  const checks = (d?.checks ?? []).map((c) => c?._zod?.def ?? c?.def ?? c).filter(Boolean);
  switch (kind) {
    case 'string':
      type = 'string';
      if (d.format === 'url') constraints.push('URL');
      for (const c of checks) {
        if (c.check === 'min_length') constraints.push(`min length ${c.minimum}`);
        if (c.check === 'max_length') constraints.push(`max length ${c.maximum}`);
        if (c.check === 'length_equals') constraints.push(`length ${c.length}`);
        if (c.check === 'string_format') {
          if (c.format === 'regex' && c.pattern) constraints.push(`matches ${c.pattern}`);
          if (c.format === 'url') constraints.push('URL');
        }
      }
      break;
    case 'int':
    case 'number': {
      const isInt =
        kind === 'int' ||
        Boolean(s?.isInt) ||
        checks.some(
          (c) =>
            c.check === 'number_format' &&
            (c.format === 'safeint' || c.format === 'int32' || c.format === 'uint32'),
        );
      type = isInt ? 'integer' : 'number';
      for (const c of checks) {
        if (c.check === 'greater_than') {
          // Skip Zod 4's built-in safeint MIN_SAFE_INTEGER bound when describing integer fields.
          if (isInt && c.value === Number.MIN_SAFE_INTEGER) continue;
          constraints.push(`${c.inclusive ? '≥' : '>'} ${c.value}`);
        }
        if (c.check === 'less_than') {
          if (isInt && c.value === Number.MAX_SAFE_INTEGER) continue;
          constraints.push(`${c.inclusive ? '≤' : '<'} ${c.value}`);
        }
      }
      break;
    }
    case 'boolean':
      type = 'boolean';
      break;
    case 'enum':
      type = Object.values(d.entries ?? {})
        .map((v) => `'${v}'`)
        .join(' | ');
      break;
    case 'literal':
      type = (d.values ?? []).map((v) => JSON.stringify(v)).join(' | ');
      break;
    case 'array': {
      const inner = zodDescribe(d.element, exportsByValue);
      type = `${inner.ref ?? inner.type}[]`;
      break;
    }
    case 'record': {
      const k = zodDescribe(d.keyType, exportsByValue);
      const v = zodDescribe(d.valueType, exportsByValue);
      type = `Record<${k.ref ?? k.type}, ${v.ref ?? v.type}>`;
      break;
    }
    case 'object':
      type = 'object';
      break;
    case 'union':
      type = (d.options ?? []).map((o) => zodDescribe(o, exportsByValue).type).join(' | ');
      break;
    case 'unknown':
      type = 'unknown';
      break;
    case 'any':
      type = 'any';
      break;
    default:
      type = kind ? String(kind).toLowerCase() : 'unknown';
  }
  if (nullable) type += ' | null';
  return {
    type,
    ref,
    constraints,
    optional: optional && !hasDefault,
    hasDefault,
    default: hasDefault ? defVal : undefined,
  };
}

async function introspectSchemas(symbols) {
  const dist = ensureCoreBuild();
  const core = await import(pathToFileURL(dist).href);
  const exportsByValue = new Map();
  for (const [name, value] of Object.entries(core)) {
    if (value && typeof value === 'object' && zodDefOf(value)?.type) exportsByValue.set(value, name);
  }
  const schemas = {};
  for (const [name, value] of Object.entries(core)) {
    if (zodDefOf(value)?.type !== 'object') continue;
    const docs = symbols[name]?.schemaRef ?? {};
    const fields = [];
    for (const [field, fieldSchema] of Object.entries(value.shape)) {
      const d = zodDescribe(fieldSchema, exportsByValue);
      fields.push({
        name: field,
        type: d.type,
        ref: d.ref,
        constraints: d.constraints,
        optional: d.optional,
        default: d.hasDefault ? JSON.stringify(d.default) : null,
        md: docs[field] ?? '',
      });
    }
    schemas[name] = { name, fields };
  }
  return { schemas, errorCodes: core.PLUGIN_ERROR_CODES ?? {}, runtime: core };
}

// ----------------------------------------------------------------------------- main

async function main() {
  const app = await td.Application.bootstrapWithPlugins(
    { options: path.join(ROOT, 'typedoc.json'), logLevel: 'Warn', sort: ['source-order'] },
    [new td.TypeDocReader(), new td.TSConfigReader()],
  );
  const project = await app.convert();
  if (!project) {
    console.error('[docs] TypeDoc failed to convert the project (see errors above).');
    process.exit(1);
  }
  if (app.logger.hasErrors()) process.exit(1);

  // First pass: register every rendered target so {@link} can resolve forward references.
  const decls = [];
  for (const mod of project.children ?? []) {
    for (const refl of mod.children ?? []) {
      if (refl.kindOf(K.Reference)) continue;
      decls.push(refl);
      targetNames.set(refl.id, refl.name);
      for (const child of refl.children ?? []) targetNames.set(child.id, `${refl.name}.${child.name}`);
    }
  }

  const symbols = {};
  const files = {};
  for (const refl of decls) {
    const src = sourceOf(refl);
    const pkg = packageOf(src.file ?? '');
    const entry = declarationEntry(refl, pkg);
    if (!entry) continue;
    if (symbols[entry.name]) {
      console.error(`[docs] duplicate exported name "${entry.name}" in ${src.file} and ${symbols[entry.name].file}`);
      process.exit(1);
    }
    symbols[entry.name] = entry;
    const f = (files[src.file] ??= { file: src.file, package: pkg, doc: moduleDocOf(src.file), symbols: [] });
    f.symbols.push(entry.name);
  }
  for (const f of Object.values(files)) {
    f.symbols.sort((a, b) => (symbols[a].line ?? 0) - (symbols[b].line ?? 0));
  }

  const { schemas, errorCodes } = await introspectSchemas(symbols);
  for (const s of Object.values(symbols)) delete s.schemaRef;

  const model = {
    repository: 'https://github.com/edwardyliu/poetoolkit',
    branch: 'main',
    typedoc: td.Application.VERSION,
    files,
    symbols,
    schemas,
    errorCodes,
    undocumented,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(model, null, 1));
  console.log(
    `[docs] ${Object.keys(symbols).length} symbols from ${Object.keys(files).length} files, ` +
      `${Object.keys(schemas).length} schemas -> ${rel(OUT)}`,
  );

  if (undocumented.length) {
    const head = ALLOW_UNDOCUMENTED ? 'warning' : 'error';
    console.error(`[docs] ${head}: ${undocumented.length} public API item(s) lack a TSDoc summary:`);
    for (const line of undocumented) console.error(`  - ${line}`);
    if (!ALLOW_UNDOCUMENTED) process.exit(1);
  }
}

await main();
