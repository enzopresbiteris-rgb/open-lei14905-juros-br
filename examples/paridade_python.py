#!/usr/bin/env python3
"""Exemplo Python (stdlib) validando paridade exata em bytes UTF-8 contra a CLI Node.js."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))

from open_lei14905_juros_br import (  # noqa: E402
    CATALOGO_AMOSTRA_MINIMO,
    calcular_taxa_legal_mensal,
    json_canonico,
    sha256_canonico,
)


def main() -> int:
    tl = calcular_taxa_legal_mensal({"fatorSelic": "1.00907122", "fatorIpca15": "1.0030"})
    py_bytes = json_canonico(tl).encode("utf-8")
    tl_sha = sha256_canonico(tl)
    cat_sha = sha256_canonico(CATALOGO_AMOSTRA_MINIMO)

    paridade_node = None
    node_bin = shutil.which("node")
    if node_bin:
        proc = subprocess.run(
            [
                node_bin,
                str(ROOT / "bin" / "cli.mjs"),
                "taxa-legal",
                "--fator-selic",
                "1.00907122",
                "--fator-ipca15",
                "1.0030",
                "--json-compact",
            ],
            capture_output=True,
            check=True,
        )
        if proc.stdout != py_bytes:
            raise RuntimeError("Divergencia de bytes JSON canonicos entre Node.js e Python.")
        paridade_node = True

    print(
        json.dumps(
            {
                "paridade_node_bytes": paridade_node,
                "tl_pct_2024_08": tl["tlPct"],
                "sha256_tl_2024_08": tl_sha,
                "sha256_catalogo_minimo": cat_sha,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
