"""CLI Python espelho para open-lei14905-juros-br (paridade byte a byte com bin/cli.mjs)."""

from __future__ import annotations

import os
import stat
import sys

from . import (
    MOTOR_VERSAO,
    SCHEMA_VERSAO,
    Lei14905Error,
    calcular_art523,
    calcular_atualizacao,
    calcular_correcao,
    calcular_pro_rata,
    calcular_selic_unica,
    calcular_taxa_legal_mensal,
    criar_erro,
    imputar_pagamento,
    json_canonico,
    json_formatado,
    parse_json_estrito,
    sha256_canonico,
    validar_catalogo,
    validar_entrada,
)

MAX_CLI_INPUT_BYTES = 4 * 1024 * 1024

USAGE = "\n".join(
    [
        "Uso:",
        "  python -m open_lei14905_juros_br calcular --input <arq.json|-> --catalogo <cat.json> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br taxa-legal --fator-selic <1.xxxxxxxx> --fator-ipca15 <1.xxxx> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br pro-rata --competencia <YYYY-MM> --tl-pct <0.xxxxxx> --dias <N> [--precisao racional_exato|bcb_6_pct] [--json | --json-compact]",
        "  python -m open_lei14905_juros_br correcao --input <arq.json|-> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br selic --input <arq.json|-> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br pagamento --input <arq.json|-> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br art523 --input <arq.json|-> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br validar --input <arq.json|-> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br catalogo --catalogo <cat.json> [--sha256 <hex64>] [--json | --json-compact]",
        "  python -m open_lei14905_juros_br canonizar --input <arq.json|-> [--json | --json-compact]",
        "  python -m open_lei14905_juros_br versao [--json | --json-compact]",
    ]
)

BOOLEAN_FLAGS = {"--json", "--json-compact"}
ALLOWED_FLAGS: dict[str, set[str]] = {
    "calcular": {"--input", "--catalogo", "--json", "--json-compact"},
    "taxa-legal": {"--fator-selic", "--fator-ipca15", "--json", "--json-compact"},
    "pro-rata": {"--competencia", "--tl-pct", "--dias", "--precisao", "--json", "--json-compact"},
    "correcao": {"--input", "--json", "--json-compact"},
    "selic": {"--input", "--json", "--json-compact"},
    "pagamento": {"--input", "--json", "--json-compact"},
    "art523": {"--input", "--json", "--json-compact"},
    "validar": {"--input", "--json", "--json-compact"},
    "catalogo": {"--catalogo", "--sha256", "--json", "--json-compact"},
    "canonizar": {"--input", "--json", "--json-compact"},
    "versao": {"--json", "--json-compact"},
}


def _parse_flags(command: str, args: list[str]) -> tuple[dict[str, object], bool]:
    allowed = ALLOWED_FLAGS[command]
    flags: dict[str, object] = {}
    help_requested = False
    i = 0
    while i < len(args):
        token = args[i]
        if token in ("--help", "-h"):
            help_requested = True
            i += 1
            continue
        if not token.startswith("--"):
            raise criar_erro("E_SCHEMA", "Argumento posicional nao reconhecido.")
        if token not in allowed:
            raise criar_erro("E_SCHEMA", "Opcao nao reconhecida para este comando.")
        if token in flags:
            raise criar_erro("E_SCHEMA", "Opcao duplicada nao e permitida.")
        if token in BOOLEAN_FLAGS:
            flags[token] = True
            i += 1
            continue
        if i + 1 >= len(args) or args[i + 1].startswith("--"):
            raise criar_erro("E_SCHEMA", "Valor ausente para uma opcao obrigatoria.")
        flags[token] = args[i + 1]
        i += 2
    if "--json" in flags and "--json-compact" in flags:
        raise criar_erro("E_SCHEMA", "--json e --json-compact sao mutuamente exclusivos.")
    return flags, help_requested


def _read_utf8_safe(file_path: str) -> str:
    if file_path == "-":
        raw_bytes = sys.stdin.buffer.read(MAX_CLI_INPUT_BYTES + 1)
        if len(raw_bytes) > MAX_CLI_INPUT_BYTES:
            raise criar_erro("E_IO", "Entrada padrao excede o limite de 4 MiB.")
        try:
            text = raw_bytes.decode("utf-8")
            return text[1:] if text.startswith("\ufeff") else text
        except UnicodeDecodeError as exc:
            raise criar_erro("E_IO", "Entrada padrao fora de UTF-8 valido.") from exc
    try:
        with open(file_path, "rb") as fh:
            st = os.fstat(fh.fileno())
            if not stat.S_ISREG(st.st_mode):
                raise criar_erro("E_IO", "Entrada informada nao e um arquivo regular.")
            if st.st_size > MAX_CLI_INPUT_BYTES:
                raise criar_erro("E_IO", "Arquivo de entrada excede o limite maximo de 4 MiB.")
            raw_bytes = fh.read(MAX_CLI_INPUT_BYTES + 1)
        if len(raw_bytes) > MAX_CLI_INPUT_BYTES:
            raise criar_erro("E_IO", "Arquivo de entrada excede o limite maximo de 4 MiB.")
        text = raw_bytes.decode("utf-8")
        return text[1:] if text.startswith("\ufeff") else text
    except Lei14905Error:
        raise
    except Exception as exc:
        raise criar_erro("E_IO", "Falha ao ler arquivo de entrada.") from exc


def _read_json_strict(file_path: object) -> object:
    if not isinstance(file_path, str) or not file_path:
        raise criar_erro("E_SCHEMA", "Arquivo de entrada obrigatorio nao informado.")
    return parse_json_estrito(_read_utf8_safe(file_path))


def _emit(result: object, flags: dict[str, object]) -> None:
    if "--json-compact" in flags:
        sys.stdout.buffer.write(json_canonico(result).encode("utf-8"))
        sys.stdout.buffer.flush()
        return
    sys.stdout.buffer.write(json_formatado(result).encode("utf-8"))
    sys.stdout.buffer.flush()


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) == 0 or args[0] in ("--help", "-h"):
        sys.stdout.buffer.write(f"{USAGE}\n".encode("utf-8"))
        return 0
    if args[0] == "--version":
        sys.stdout.buffer.write(f"{MOTOR_VERSAO}\n".encode("utf-8"))
        return 0
    command, *rest = args
    if command not in ALLOWED_FLAGS:
        sys.stderr.buffer.write(f"Comando desconhecido.\n{USAGE}\n".encode("utf-8"))
        return 2
    try:
        flags, help_req = _parse_flags(command, rest)
        if help_req:
            sys.stdout.buffer.write(f"{USAGE}\n".encode("utf-8"))
            return 0
        if command == "taxa-legal":
            result: object = calcular_taxa_legal_mensal(
                {"fatorSelic": flags.get("--fator-selic"), "fatorIpca15": flags.get("--fator-ipca15")}
            )
        elif command == "pro-rata":
            payload: dict[str, object] = {
                "competencia": flags.get("--competencia"),
                "tlPct": flags.get("--tl-pct"),
                "dias": flags.get("--dias"),
            }
            if "--precisao" in flags:
                payload["precisao"] = flags["--precisao"]
            result = calcular_pro_rata(payload)
        elif command == "correcao":
            result = calcular_correcao(_read_json_strict(flags.get("--input")))
        elif command == "selic":
            result = calcular_selic_unica(_read_json_strict(flags.get("--input")))
        elif command == "pagamento":
            result = imputar_pagamento(_read_json_strict(flags.get("--input")))
        elif command == "art523":
            result = calcular_art523(_read_json_strict(flags.get("--input")))
        elif command == "validar":
            result = validar_entrada(_read_json_strict(flags.get("--input")))
        elif command == "catalogo":
            cat = _read_json_strict(flags.get("--catalogo"))
            sha = flags.get("--sha256")
            result = validar_catalogo(cat, sha256_esperado=str(sha) if isinstance(sha, str) else None)
        elif command == "canonizar":
            obj = _read_json_strict(flags.get("--input"))
            if "--json-compact" in flags:
                sys.stdout.buffer.write(json_canonico(obj).encode("utf-8"))
            else:
                sys.stdout.buffer.write(
                    json_formatado({"json": json_canonico(obj), "sha256": sha256_canonico(obj)}).encode("utf-8")
                )
            sys.stdout.buffer.flush()
            return 0
        elif command == "versao":
            result = {
                "motorVersao": MOTOR_VERSAO,
                "pacote": "open-lei14905-juros-br",
                "schemaVersao": SCHEMA_VERSAO,
            }
        else:
            ent = _read_json_strict(flags.get("--input"))
            cat = _read_json_strict(flags.get("--catalogo"))
            result = calcular_atualizacao(ent, cat)
            _emit(result, flags)
            return 6 if result.get("estado") == "parcial" else 0

        _emit(result, flags)
        return 0
    except Lei14905Error as err:
        sys.stderr.buffer.write((json_canonico(err.to_json()) + "\n").encode("utf-8"))
        return err.exit_code
    except Exception:
        sys.stderr.buffer.write(
            (
                json_canonico(
                    {
                        "erro": {
                            "campo": None,
                            "codigo": "E_INTERNO",
                            "competencia": None,
                            "mensagem": "Falha interna ao processar os parametros informados.",
                        }
                    }
                )
                + "\n"
            ).encode("utf-8")
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
