"""Render the PoEToolkit TypeScript API in Sphinx, the way ``autodoc`` renders Python.

``autodoc`` and ``napoleon`` read Python docstrings; this project is TypeScript, so the same job is
split in two:

1. ``scripts/docs/extract-api.mjs`` runs TypeDoc over the TSDoc comments and writes a JSON model
   (``docs/_build/api.json``). The extension runs it on ``builder-inited`` so a plain
   ``sphinx-build`` always documents the current source.
2. This extension turns ``tsapi`` blocks in Markdown pages into MyST text made of Sphinx
   JavaScript-domain directives, so every symbol gets a permalink, an index entry, a search
   result, a ``[source]`` link (via ``sphinx.ext.linkcode``), and cross-references::

       ```{tsapi} packages/core/src/plugins/registry.ts
       ```

   Optional ``:only:`` / ``:exclude:`` lines (space-separated names) filter the symbols, and
   ``:no-module-doc:`` suppresses the file's ``@module`` comment.

Two pseudo-blocks render generated reference tables: ``{tsapi-schema} AppSettingsSchema`` (every
field of a Zod object schema with type, default, and description) and ``{tsapi-errors}`` (the
``PLUGIN_ERROR_CODES`` catalog).

Signatures are built from the model rather than parsed from text, so TypeScript types (generics,
unions, object literals) render exactly, with every documented type name linked.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

from docutils import nodes
from docutils.parsers.rst import directives
from sphinx import addnodes
from sphinx.application import Sphinx
from sphinx.domains import ObjType
from sphinx.domains.javascript import JavaScriptDomain, JSObject, JSXRefRole
from sphinx.errors import ExtensionError
from sphinx.locale import _
from sphinx.util import logging
from sphinx.util.docfields import Field, GroupedField, TypedField

logger = logging.getLogger(__name__)

# ----------------------------------------------------------------------------- model


class ApiModel:
    """The JSON model written by ``extract-api.mjs``, indexed for lookups."""

    def __init__(self, path: Path) -> None:
        self.path = path
        data = json.loads(path.read_text(encoding="utf-8"))
        self.repository: str = data["repository"]
        self.branch: str = data["branch"]
        self.files: dict[str, Any] = data["files"]
        self.symbols: dict[str, Any] = data["symbols"]
        self.schemas: dict[str, Any] = data["schemas"]
        self.error_codes: dict[str, Any] = data["errorCodes"]
        self.by_fullname: dict[str, Any] = {}
        for sym in self.symbols.values():
            self.by_fullname[sym["fullname"]] = sym
            for member in sym.get("members", []):
                self.by_fullname[member["fullname"]] = member

    def source_url(self, fullname: str) -> str | None:
        entry = self.by_fullname.get(fullname)
        if not entry or not entry.get("file"):
            return None
        return f"{self.repository}/blob/{self.branch}/{entry['file']}#L{entry['line']}"


def get_model(app: Sphinx) -> ApiModel:
    model = getattr(app, "_tsapi_model", None)
    if model is None:
        raise ExtensionError("tsapi: API model not loaded")
    return model


# ----------------------------------------------------------------------------- type rendering

_TOKEN = re.compile(
    r"""(?P<space>\s+)
      |(?P<string>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")
      |(?P<number>-?\d+(?:\.\d+)?n?)
      |(?P<ident>[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)
      |(?P<op>=>|\.\.\.|[^\sA-Za-z_$\d])""",
    re.VERBOSE,
)
_KEYWORDS = {
    "string", "number", "boolean", "void", "unknown", "undefined", "null", "never", "any",
    "object", "this", "symbol", "bigint", "typeof", "keyof", "readonly", "unique", "infer",
    "true", "false", "extends", "is", "asserts",
}


def type_nodes(app: Sphinx, text: str, docname: str) -> list[nodes.Node]:
    """Tokenize a TypeScript type string into signature nodes, linking documented names."""
    model = get_model(app)
    out: list[nodes.Node] = []
    for m in _TOKEN.finditer(text):
        kind, tok = m.lastgroup, m.group()
        if kind == "space":
            out.append(addnodes.desc_sig_space())
        elif kind == "string":
            out.append(addnodes.desc_sig_literal_string(tok, tok))
        elif kind == "number":
            out.append(addnodes.desc_sig_literal_number(tok, tok))
        elif kind == "ident" and tok in _KEYWORDS:
            out.append(addnodes.desc_sig_keyword_type(tok, tok))
        elif kind == "ident" and tok in model.symbols:
            ref = addnodes.pending_xref(
                "", refdomain="js", reftype="obj", reftarget=tok, refdoc=docname,
                refexplicit=False,
            )
            ref["js:module"] = None
            ref["js:object"] = None
            ref += addnodes.desc_sig_name(tok, tok)
            out.append(ref)
        elif kind == "ident":
            out.append(addnodes.desc_sig_name(tok, tok))
        elif tok in {"|", "&", "=>", "=", "?", "..."}:
            out.append(addnodes.desc_sig_operator(tok, tok))
        else:
            out.append(addnodes.desc_sig_punctuation(tok, tok))
    return out


# ----------------------------------------------------------------------------- directives

_DOC_FIELDS = [
    GroupedField(
        "typeparameter", label=_("Type parameters"), names=("typeparam", "tparam"), can_collapse=True
    ),
    TypedField(
        "parameter",
        label=_("Parameters"),
        names=("param", "parameter", "arg", "argument"),
        typerolename="obj",
        typenames=("paramtype", "type"),
    ),
    Field("returnvalue", label=_("Returns"), has_arg=False, names=("returns", "return")),
    GroupedField("exceptions", label=_("Throws"), rolename="obj", names=("throws",), can_collapse=True),
    Field("default", label=_("Default"), has_arg=False, names=("default",)),
]


class TSObject(JSObject):
    """JavaScript-domain object whose signature is built from the TypeScript API model.

    The directive argument is a bare name; nesting inside a class or interface directive makes
    it a member (``PluginRegistry.register``). When the name is in the model, the signature shows
    TypeScript type parameters, typed parameters, and the return or property type; otherwise the
    object renders like a plain ``js`` object.
    """

    keyword: str = ""
    callable_signature = False

    option_spec = {
        **JSObject.option_spec,
        "signature": directives.nonnegative_int,
    }

    doc_field_types = _DOC_FIELDS

    def model_entry(self, fullname: str) -> dict[str, Any] | None:
        model = getattr(self.env.app, "_tsapi_model", None)
        return model.by_fullname.get(fullname) if model else None

    def prefix_keywords(self, entry: dict[str, Any] | None) -> list[str]:
        words: list[str] = []
        flags = (entry or {}).get("flags", {})
        if flags.get("static"):
            words.append("static")
        if flags.get("abstract"):
            words.append("abstract")
        if self.keyword:
            words.append(self.keyword)
        return words

    def handle_signature(self, sig: str, signode: addnodes.desc_signature) -> tuple[str, str]:
        sig = sig.strip()
        name = sig.split("(", 1)[0].strip()
        prefix = self.env.ref_context.get("js:object")
        mod_name = self.env.ref_context.get("js:module")
        fullname = f"{prefix}.{name}" if prefix else name

        signode["module"] = mod_name
        signode["object"] = prefix
        signode["fullname"] = fullname

        entry = self.model_entry(fullname)
        docname = self.env.current_document.docname

        words = self.prefix_keywords(entry)
        if self.objtype == "data" and entry and entry.get("flags", {}).get("readonly"):
            words = ["const"]
        if words:
            prefix_nodes: list[nodes.Node] = []
            for word in words:
                prefix_nodes += [addnodes.desc_sig_keyword(word, word), addnodes.desc_sig_space()]
            signode += addnodes.desc_annotation("", "", *prefix_nodes)
        signode += addnodes.desc_name("", "", addnodes.desc_sig_name(name, name))

        if entry is None:
            if self.has_arguments:
                signode += addnodes.desc_parameterlist()
            return fullname, prefix  # type: ignore[return-value]

        sigs = entry.get("signatures") or []
        sig_entry = sigs[min(self.options.get("signature", 0), len(sigs) - 1)] if sigs else None
        ctor = entry.get("constructor")
        type_params = (sig_entry or {}).get("typeParams") or entry.get("typeParams") or []

        if type_params:
            signode += addnodes.desc_sig_punctuation("<", "<")
            for i, tp in enumerate(type_params):
                if i:
                    signode += [addnodes.desc_sig_punctuation(",", ","), addnodes.desc_sig_space()]
                signode += addnodes.desc_sig_name(tp["name"], tp["name"])
                if tp.get("constraint"):
                    signode += [addnodes.desc_sig_space(), addnodes.desc_sig_keyword("extends", "extends"), addnodes.desc_sig_space()]
                    signode += type_nodes(self.env.app, tp["constraint"], docname)
                if tp.get("default"):
                    signode += [addnodes.desc_sig_space(), addnodes.desc_sig_operator("=", "="), addnodes.desc_sig_space()]
                    signode += type_nodes(self.env.app, tp["default"], docname)
            signode += addnodes.desc_sig_punctuation(">", ">")

        params_source = sig_entry or ctor
        if params_source is not None and (self.callable_signature or ctor is not None):
            plist = addnodes.desc_parameterlist()
            for p in params_source["params"]:
                param = addnodes.desc_parameter()
                if p["rest"]:
                    param += addnodes.desc_sig_operator("...", "...")
                param += addnodes.desc_sig_name(p["name"], p["name"])
                if p["optional"] and not p["rest"]:
                    param += addnodes.desc_sig_operator("?", "?")
                param += [addnodes.desc_sig_punctuation(":", ":"), addnodes.desc_sig_space()]
                param += type_nodes(self.env.app, p["type"], docname)
                plist += param
            signode += plist
            if sig_entry is not None:
                signode += [addnodes.desc_sig_punctuation(":", ":"), addnodes.desc_sig_space()]
                signode += type_nodes(self.env.app, sig_entry["returns"], docname)
        elif self.callable_signature:
            signode += addnodes.desc_parameterlist()
        elif entry.get("type") and self.objtype != "type":
            optional = entry.get("flags", {}).get("optional")
            if optional:
                signode += addnodes.desc_sig_operator("?", "?")
            signode += [addnodes.desc_sig_punctuation(":", ":"), addnodes.desc_sig_space()]
            signode += type_nodes(self.env.app, entry["type"], docname)
        return fullname, prefix  # type: ignore[return-value]

    def get_index_text(self, objectname: str, name_obj: tuple[str, str]) -> str:
        name, obj = name_obj
        short = name.rsplit(".", 1)[-1]
        labels = {
            "class": "class",
            "interface": "interface",
            "type": "type alias",
            "function": "function",
            "data": "constant",
        }
        if self.objtype in labels:
            return f"{short} ({labels[self.objtype]})"
        if self.objtype == "method":
            return f"{short}() ({obj} method)"
        if self.objtype == "attribute":
            return f"{short} ({obj} property)"
        return ""


class TSContainer(TSObject):
    allow_nesting = True


class TSClass(TSContainer):
    keyword = "class"
    has_arguments = False


class TSInterface(TSContainer):
    keyword = "interface"


class TSTypeAlias(TSObject):
    keyword = "type"


class TSFunction(TSObject):
    keyword = "function"
    has_arguments = True
    callable_signature = True


class TSMethod(TSObject):
    has_arguments = True
    callable_signature = True


class TSProperty(TSObject):
    def prefix_keywords(self, entry: dict[str, Any] | None) -> list[str]:
        words = super().prefix_keywords(entry)
        if (entry or {}).get("flags", {}).get("readonly"):
            words.append("readonly")
        return words


class TSData(TSObject):
    pass


# ----------------------------------------------------------------------------- MyST generation


def _one_line(md: str) -> str:
    return re.sub(r"\s*\n\s*", " ", md).strip()


def _fence(depth: int) -> str:
    return ":" * (3 + depth)


_THROWS_ROLE = re.compile(r"^\{js:obj\}`([^`<]+?)(?: <([^>]+)>)?`\s*(.*)$", re.S)


def _doc_fields(doc: dict[str, Any] | None, sig: dict[str, Any] | None, owner: dict[str, Any]) -> list[str]:
    lines: list[str] = []
    for tp in (sig or {}).get("typeParams") or owner.get("typeParams") or []:
        if tp.get("md"):
            lines.append(f":typeparam {tp['name']}: {_one_line(tp['md'])}")
    for p in (sig or {}).get("paramDocs") or []:
        lines.append(f":param {p['name']}: {_one_line(p['md'])}")
    if doc and doc.get("returns"):
        lines.append(f":returns: {_one_line(doc['returns'])}")
    for t in (doc or {}).get("throws") or []:
        text = _one_line(t)
        m = _THROWS_ROLE.match(text)
        if m:
            target = m.group(2) or m.group(1)
            lines.append(f":throws {target}: {m.group(3) or ''}".rstrip())
        else:
            lines.append(f":throws: {text}")
    if doc and doc.get("defaultValue"):
        lines.append(f":default: {_one_line(doc['defaultValue'])}")
    return lines


def _doc_body(doc: dict[str, Any] | None, fields: list[str], extra_top: list[str] | None = None) -> list[str]:
    out: list[str] = []
    if doc and doc.get("deprecated"):
        out += ["```{admonition} Deprecated", ":class: warning", "", doc["deprecated"], "```", ""]
    if doc and doc.get("summary"):
        out += [doc["summary"], ""]
    if extra_top:
        out += extra_top
    if doc and doc.get("remarks"):
        out += [doc["remarks"], ""]
    if fields:
        out += [*fields, ""]
    for ex in (doc or {}).get("examples") or []:
        out += ["**Example**", "", ex, ""]
    see = (doc or {}).get("see") or []
    if see:
        out += ["**See also:** " + "; ".join(_one_line(s) for s in see), ""]
    return out


def _code(lang: str, text: str) -> list[str]:
    return [f"```{lang}", text, "```", ""]


def _format_union(decl: str, typ: str) -> str:
    """Put long top-level unions on one member per line."""
    parts = _split_top_level(typ, "|")
    if len(parts) > 2 and len(decl) + len(typ) > 90:
        return decl + "\n" + "\n".join(f"  | {p.strip()}" for p in parts) + ";"
    return f"{decl} {typ};"


def _split_top_level(text: str, sep: str) -> list[str]:
    depth, quote, cur, out = 0, "", "", []
    for ch in text:
        if quote:
            cur += ch
            if ch == quote:
                quote = ""
            continue
        if ch in "'\"`":
            quote = ch
        elif ch in "<({[":
            depth += 1
        elif ch in ">)}]":
            depth -= 1
        if ch == sep and depth == 0:
            out.append(cur)
            cur = ""
            continue
        cur += ch
    out.append(cur)
    return [p for p in (s.strip() for s in out) if p]


def render_symbol(model: ApiModel, sym: dict[str, Any], depth: int = 1) -> list[str]:
    """MyST lines for one exported symbol (and its members)."""
    kind = sym["kind"]
    fence = _fence(depth)
    directive = {
        "class": "js:class",
        "interface": "js:interface",
        "type": "js:type",
        "function": "js:function",
        "variable": "js:data",
        "enum": "js:interface",
    }[kind]
    lines = [f"{fence}{{{directive}}} {sym['name']}", ""]

    top: list[str] = []
    if kind == "type":
        tps = sym.get("typeParams") or []
        tp = f"<{', '.join(t['name'] for t in tps)}>" if tps else ""
        top += _code("ts", _format_union(f"type {sym['name']}{tp} =", sym["type"]))
    heritage = sym.get("heritage") or {}
    for label, key in (("Extends", "extends"), ("Implements", "implements")):
        if heritage.get(key):
            names = ", ".join(_type_md(model, t) for t in heritage[key])
            top += [f"*{label}* {names}", ""]

    if kind == "function":
        sig = sym["signatures"][0]
        fields = _doc_fields(sig["doc"], sig, sym)
        lines += _doc_body(sig["doc"], fields, top)
        if len(sym["signatures"]) > 1:
            lines += ["**Overloads**", ""]
            for extra in sym["signatures"][1:]:
                lines += _code("ts", f"function {sym['name']}{_sig_text(extra)}")
    else:
        ctor = sym.get("constructor")
        fields = _doc_fields(sym.get("doc"), ctor, sym)
        lines += _doc_body(sym.get("doc"), fields, top)

    if kind == "variable" and sym["name"] in model.schemas:
        lines += render_schema_table(model, sym["name"])

    for member in sym.get("members", []):
        lines += render_member(model, member, depth - 1 if depth > 0 else 0)
    lines += [fence, ""]
    return lines


def _sig_text(sig: dict[str, Any]) -> str:
    tps = f"<{', '.join(t['name'] for t in sig['typeParams'])}>" if sig["typeParams"] else ""
    ps = ", ".join(
        f"{'...' if p['rest'] else ''}{p['name']}{'?' if p['optional'] and not p['rest'] else ''}: {p['type']}"
        for p in sig["params"]
    )
    return f"{tps}({ps}): {sig['returns']}"


def render_member(model: ApiModel, member: dict[str, Any], depth: int) -> list[str]:
    fence = _fence(depth)
    if member["kind"] == "method":
        lines = [f"{fence}{{js:method}} {member['name']}", ""]
        sig = member["signatures"][0]
        lines += _doc_body(sig["doc"], _doc_fields(sig["doc"], sig, member))
        if len(member["signatures"]) > 1:
            lines += ["**Overloads**", ""]
            for extra in member["signatures"][1:]:
                lines += _code("ts", f"{member['name']}{_sig_text(extra)}")
    else:
        lines = [f"{fence}{{js:attribute}} {member['name']}", ""]
        lines += _doc_body(member.get("doc"), _doc_fields(member.get("doc"), None, member))
    lines += [fence, ""]
    return lines


def _type_md(model: ApiModel, typ: str) -> str:
    base = typ.split("<", 1)[0]
    if base in model.symbols:
        return f"{{js:obj}}`{typ} <{base}>`"
    return f"`{typ}`"


def _cell(text: str) -> str:
    return text.replace("\n", " ").strip() or " "


def render_schema_table(model: ApiModel, name: str) -> list[str]:
    schema = model.schemas[name]
    lines = [
        "```{list-table}",
        ":header-rows: 1",
        ":widths: 22 26 18 34",
        ":class: tsapi-schema",
        "",
        "* - Field",
        "  - Type",
        "  - Default",
        "  - Description",
    ]
    for f in schema["fields"]:
        typ = f"{{js:obj}}`{f['ref']}`" if f.get("ref") else f"`{f['type']}`"
        if f.get("constraints"):
            typ += " (" + ", ".join(f["constraints"]) + ")"
        if f.get("optional"):
            typ += ", optional"
        default = f"`{f['default']}`" if f.get("default") is not None else "—"
        lines += [
            f"* - `{f['name']}`",
            f"  - {_cell(typ)}",
            f"  - {_cell(default)}",
            f"  - {_cell(f.get('md') or '')}",
        ]
    lines += ["```", ""]
    return lines


def render_error_codes(model: ApiModel) -> list[str]:
    lines = [
        "```{list-table}",
        ":header-rows: 1",
        ":widths: 22 10 38 30",
        ":class: tsapi-errors",
        "",
        "* - Code",
        "  - Kind",
        "  - Meaning",
        "  - Resolution",
    ]
    for code, info in model.error_codes.items():
        raised = ", ".join(f"`{r}`" for r in info["raisedBy"])
        lines += [
            f"* - `{code}`",
            f"  - {info['kind']}",
            f"  - {_cell(info['description'])} Raised by {raised}.",
            f"  - {_cell(info['resolution'])}",
        ]
    lines += ["```", ""]
    return lines


def render_file(model: ApiModel, file: str, opts: dict[str, str], docname: str) -> list[str]:
    entry = model.files.get(file)
    if entry is None:
        logger.warning("tsapi: %s exports no documented API (or is not an entry point)", file,
                       location=docname, type="tsapi", subtype="file")
        return []
    only = set(opts.get("only", "").split())
    exclude = set(opts.get("exclude", "").split())
    lines: list[str] = []
    if entry.get("doc") and "no-module-doc" not in opts:
        lines += [entry["doc"], ""]
    src_url = f"{model.repository}/blob/{model.branch}/{file}"
    lines += [f"<small>Source: [`{file}`]({src_url}) · package `{entry['package']}`</small>", ""]
    for name in entry["symbols"]:
        if only and name not in only:
            continue
        if name in exclude:
            continue
        lines += render_symbol(model, model.symbols[name])
    return lines


# ----------------------------------------------------------------------------- source-read

_OPENER = re.compile(r"^```\{(?P<kind>tsapi|tsapi-schema|tsapi-errors)\}[ \t]*(?P<arg>.*?)\s*$")
_FENCE = re.compile(r"^(?P<fence>`{3,}|~{3,}|:{3,})")


def find_blocks(text: str) -> list[tuple[int, int, str, str, dict[str, str]]]:
    """Locate ``tsapi`` blocks, skipping any that sit inside another fenced block.

    Returns ``(first_line, last_line, kind, argument, options)`` tuples (0-based, inclusive).
    """
    lines = text.split("\n")
    blocks: list[tuple[int, int, str, str, dict[str, str]]] = []
    outer: str | None = None  # opening fence we are inside of, if any
    i = 0
    while i < len(lines):
        line = lines[i]
        if outer is not None:
            m = _FENCE.match(line.strip())
            if m and m.group("fence")[0] == outer[0] and len(m.group("fence")) >= len(outer) and line.strip() == m.group("fence"):
                outer = None
            i += 1
            continue
        opener = _OPENER.match(line)
        if opener:
            j = i + 1
            opts: dict[str, str] = {}
            while j < len(lines) and lines[j].strip() != "```":
                om = re.match(r"^:([\w-]+):\s*(.*)$", lines[j].strip())
                if om:
                    opts[om.group(1)] = om.group(2)
                j += 1
            blocks.append((i, j, opener.group("kind"), opener.group("arg").strip(), opts))
            i = j + 1
            continue
        m = _FENCE.match(line.lstrip()) if not line.startswith("    ") else None
        if m:
            outer = m.group("fence")
        i += 1
    return blocks


def _render_block(model: ApiModel, kind: str, arg: str, opts: dict[str, str], docname: str) -> list[str]:
    if kind == "tsapi":
        return render_file(model, arg, opts, docname)
    if kind == "tsapi-schema":
        if arg not in model.schemas:
            logger.warning("tsapi: unknown schema %s", arg, location=docname,
                           type="tsapi", subtype="schema")
            return []
        return render_schema_table(model, arg)
    return render_error_codes(model)


def source_read(app: Sphinx, docname: str, source: list[str]) -> None:
    if "{tsapi" not in source[0]:
        return
    blocks = find_blocks(source[0])
    if not blocks:
        return
    model = get_model(app)
    app.env.note_dependency(str(model.path))
    lines = source[0].split("\n")
    for first, last, kind, arg, opts in reversed(blocks):
        lines[first : last + 1] = _render_block(model, kind, arg, opts, docname)
    source[0] = "\n".join(lines)


def check_coverage(app: Sphinx, model: ApiModel) -> None:
    """Warn about documented source files that no page renders."""
    rendered: set[str] = set()
    for page in Path(app.srcdir).rglob("*.md"):
        if "_build" in page.parts:
            continue
        for _, _, kind, arg, _ in find_blocks(page.read_text(encoding="utf-8")):
            if kind == "tsapi":
                rendered.add(arg)
    for file in sorted(set(model.files) - rendered):
        logger.warning("tsapi: %s is not rendered on any page (add a {tsapi} block)", file,
                       type="tsapi", subtype="coverage")


# ----------------------------------------------------------------------------- extraction


def builder_inited(app: Sphinx) -> None:
    confdir = Path(app.confdir)
    model_path = (confdir / app.config.tsapi_model).resolve()
    root = confdir.parent
    if os.environ.get("TSAPI_SKIP_EXTRACT") != "1":
        node = shutil.which("node")
        if node is None:
            raise ExtensionError("tsapi: Node.js is required to extract the TypeScript API")
        cmd = [node, str(root / "scripts/docs/extract-api.mjs"), "--out", str(model_path)]
        if os.environ.get("TSAPI_ALLOW_UNDOCUMENTED") == "1":
            cmd.append("--allow-undocumented")
        logger.info("tsapi: extracting TypeScript API (%s)", " ".join(cmd[1:]))
        result = subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8")
        if result.stdout.strip():
            logger.info(result.stdout.strip())
        if result.returncode != 0:
            raise ExtensionError(
                "tsapi: API extraction failed:\n" + (result.stderr or result.stdout).strip()
            )
    if not model_path.exists():
        raise ExtensionError(f"tsapi: API model {model_path} not found")
    app._tsapi_model = ApiModel(model_path)  # type: ignore[attr-defined]
    check_coverage(app, app._tsapi_model)  # type: ignore[attr-defined]


def linkcode_resolve(app: Sphinx, domain: str, info: dict[str, str]) -> str | None:
    """``sphinx.ext.linkcode`` resolver: GitHub URL of a documented symbol's declaration."""
    if domain != "js":
        return None
    return get_model(app).source_url(info.get("fullname", ""))


def setup(app: Sphinx) -> dict[str, Any]:
    app.add_config_value("tsapi_model", "_build/api.json", "env")

    for name, cls in {
        "class": TSClass,
        "interface": TSInterface,
        "type": TSTypeAlias,
        "function": TSFunction,
        "method": TSMethod,
        "attribute": TSProperty,
        "data": TSData,
    }.items():
        app.add_directive_to_domain("js", name, cls, override=True)
    JavaScriptDomain.object_types.setdefault("interface", ObjType(_("interface"), "class", "obj"))
    JavaScriptDomain.object_types.setdefault("type", ObjType(_("type alias"), "class", "obj"))
    app.add_role_to_domain("js", "obj", JSXRefRole())

    app.connect("builder-inited", builder_inited)
    app.connect("source-read", source_read)
    return {"version": "1.0", "parallel_read_safe": True, "parallel_write_safe": True}
