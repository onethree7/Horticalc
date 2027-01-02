from __future__ import annotations

import posixpath
import re

from tests.frontend_assets import frontend_modules, read_frontend_file

ENTRY = "next/main.js"


def _modules() -> list[str]:
    """Every module except those below web/, which an embedding adds with an entry of its own."""
    return [name for name in frontend_modules() if not name.startswith("web/")]


def _imports(name: str) -> set[str]:
    found = re.findall(r'(?:from|import)\s*\(?\s*"(\.[^"]+\.js)"', read_frontend_file(name))
    return {posixpath.normpath(posixpath.join(posixpath.dirname(name), path)) for path in found}


def test_every_module_belongs_to_the_interface() -> None:
    reached: set[str] = set()
    waiting = [ENTRY]
    while waiting:
        name = waiting.pop()
        if name not in reached:
            reached.add(name)
            waiting.extend(_imports(name))

    assert reached == set(_modules())


def test_shared_modules_do_not_depend_on_the_page() -> None:
    for name in _modules():
        if name.startswith("app/"):
            source = read_frontend_file(name)
            assert "document." not in source, name
            assert "querySelector" not in source, name
            assert not any(path.startswith("next/") for path in _imports(name)), name


def test_frontend_avoids_object_has_own_for_older_webviews() -> None:
    for name in _modules():
        assert "Object.hasOwn(" not in read_frontend_file(name), name
