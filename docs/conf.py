"""Sphinx configuration for the PoEToolkit documentation site.

Build it with ``sphinx-build -W --keep-going docs docs/_build/html`` (or ``npm run docs``).

The TypeScript API pages are rendered from the TSDoc comments in the source: the local
``tsapi`` extension (``docs/_ext/tsapi.py``) runs ``scripts/docs/extract-api.mjs`` (TypeDoc) on
every build, so the reference cannot drift from the code. Guides are plain Markdown (MyST) that
also read well on GitHub; links they make to files outside ``docs/`` are rewritten to GitHub URLs.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path
from typing import Any

from sphinx.application import Sphinx

DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parent
sys.path.insert(0, str(DOCS / "_ext"))

REPOSITORY = "https://github.com/edwardyliu/poetoolkit"

project = "PoEToolkit"
author = "PoEToolkit contributors"
copyright = "PoEToolkit contributors, MIT License"
release = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
version = ".".join(release.split(".")[:2])

extensions = [
    "myst_parser",
    "sphinx.ext.linkcode",
    "sphinx_copybutton",
    "sphinxcontrib.mermaid",
    "tsapi",
]

source_suffix = {".md": "markdown"}
root_doc = "index"
exclude_patterns = ["_build", "Thumbs.db", ".DS_Store"]
myst_enable_extensions = ["attrs_inline", "colon_fence", "deflist", "fieldlist", "substitution"]
myst_substitutions = {"release": release}
myst_fence_as_directive = ["mermaid"]
myst_heading_anchors = 3
# The guides are also read on GitHub, where heading levels may skip; keep GitHub's slugs.
suppress_warnings = ["myst.header"]
# Every cross-reference must resolve (with -W, a broken {js:obj} link fails the build).
nitpicky = True

# ---------------------------------------------------------------- TypeScript API
tsapi_model = "_build/api.json"
primary_domain = "js"
toc_object_entries_show_parents = "hide"
add_function_parentheses = False

# ---------------------------------------------------------------- HTML
html_theme = "furo"
html_title = f"PoEToolkit {release}"
html_static_path = ["_static"]
html_css_files = ["poetoolkit.css"]
html_logo = "../assets/icon.svg"
html_favicon = "../assets/icon.svg"
html_show_sourcelink = False
html_theme_options: dict[str, Any] = {
    "source_repository": f"{REPOSITORY}/",
    "source_branch": "main",
    "source_directory": "docs/",
    "light_css_variables": {
        "color-brand-primary": "#A6470C",
        "color-brand-content": "#A6470C",
    },
    "dark_css_variables": {
        "color-brand-primary": "#F2C45A",
        "color-brand-content": "#F2C45A",
    },
    "footer_icons": [
        {
            "name": "GitHub",
            "url": REPOSITORY,
            "html": "GitHub",
            "class": "",
        }
    ],
}

# ---------------------------------------------------------------- links outside docs/

_LINK = re.compile(r"(\]\()(?!https?://|mailto:|#|/)([^)\s#]+)(#[^)\s]*)?(\))")


def _rewrite_links(text: str, base: Path, page_dir: Path) -> str:
    """Point relative links that leave ``docs/`` at GitHub; keep links between pages.

    ``base`` is the directory the links were written relative to (the page itself, or an
    included file such as the root ``AGENTS.md``); ``page_dir`` is the directory of the page
    being built, which MyST resolves page links against.
    """

    def sub(m: re.Match[str]) -> str:
        target = (base / m.group(2)).resolve()
        anchor = m.group(3) or ""
        try:
            in_docs = target.relative_to(DOCS)
        except ValueError:
            in_docs = None
        if in_docs is not None and target.suffix == ".md" and not in_docs.parts[0].startswith("_"):
            link = Path(os.path.relpath(target, page_dir)).as_posix()
            return f"{m.group(1)}{link}{anchor}{m.group(4)}"
        try:
            path = target.relative_to(ROOT).as_posix()
        except ValueError:
            return m.group(0)
        kind = "tree" if target.is_dir() else "blob"
        return f"{m.group(1)}{REPOSITORY}/{kind}/main/{path}{anchor}{m.group(4)}"

    return _LINK.sub(sub, text)


def _source_read(app: Sphinx, docname: str, source: list[str]) -> None:
    page_dir = (DOCS / docname).parent
    source[0] = _rewrite_links(source[0], page_dir, page_dir)


def _include_read(
    app: Sphinx, relative_path: Path, parent_docname: str, content: list[str]
) -> None:
    # MyST passes only the parent's stem, so use the document being read instead.
    page_dir = (DOCS / app.env.current_document.docname).parent
    included = (DOCS / relative_path).resolve()
    content[0] = _rewrite_links(content[0], included.parent, page_dir)


_app: Sphinx | None = None


def linkcode_resolve(domain: str, info: dict[str, str]) -> str | None:
    """GitHub URL of the declaration behind each documented TypeScript symbol."""
    import tsapi

    assert _app is not None
    return tsapi.linkcode_resolve(_app, domain, info)


def setup(app: Sphinx) -> None:
    global _app
    _app = app
    app.connect("source-read", _source_read, priority=400)
    app.connect("include-read", _include_read)
