"""Serializacao JSON canonica UTF-8 e parser estrito com paridade total entre Python e Node.js."""

from __future__ import annotations

import hashlib
import json
import re

from .erros import criar_erro

_ASCII_KEY_RE = re.compile(r"^[\x20-\x7E]+\Z")
_NUMERIC_KEY_RE = re.compile(r"^(?:0|[1-9][0-9]*)\Z")
_NUM_TOKEN_RE = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
_SAFE_INT_TOKEN_RE = re.compile(r"^-?(?:0|[1-9][0-9]*)\Z")
_MAX_SAFE_INT = 9007199254740991
_MAX_DEPTH = 64


def _contem_surrogate_isolado(texto: str) -> bool:
    for ch in texto:
        code = ord(ch)
        if 0xD800 <= code <= 0xDFFF:
            return True
    return False


def validar_dominio_canonico(valor: object, caminho: str = "$") -> None:
    if valor is None or isinstance(valor, bool):
        return
    if isinstance(valor, str):
        if _contem_surrogate_isolado(valor):
            raise criar_erro("E_SCHEMA", "Substituto Unicode isolado nao e permitido no dominio canonico.", campo=caminho)
        return
    if isinstance(valor, int):
        if valor < -_MAX_SAFE_INT or valor > _MAX_SAFE_INT:
            raise criar_erro("E_DECIMAL", "Numero JSON deve ser inteiro seguro ou string decimal exata.", campo=caminho)
        return
    if isinstance(valor, float):
        raise criar_erro("E_DECIMAL", "Numero JSON deve ser inteiro seguro ou string decimal exata.", campo=caminho)
    if isinstance(valor, list):
        for idx, item in enumerate(valor):
            validar_dominio_canonico(item, f"{caminho}[{idx}]")
        return
    if isinstance(valor, dict):
        for chave, val in valor.items():
            if not isinstance(chave, str) or not _ASCII_KEY_RE.match(chave):
                raise criar_erro("E_SCHEMA", "Chave de objeto deve ser ASCII imprimivel.", campo=f"{caminho}.{chave}")
            if _NUMERIC_KEY_RE.match(chave):
                raise criar_erro(
                    "E_SCHEMA",
                    "Chave puramente numerica nao e permitida no dominio canonico.",
                    campo=f"{caminho}.{chave}",
                )
            validar_dominio_canonico(val, f"{caminho}.{chave}")
        return
    raise criar_erro("E_SCHEMA", "Tipo nao serializavel no dominio canonico.", campo=caminho)


def json_canonico(valor: object) -> str:
    validar_dominio_canonico(valor)
    return json.dumps(valor, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def json_formatado(valor: object) -> str:
    validar_dominio_canonico(valor)
    return json.dumps(valor, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n"


def sha256_canonico(valor: object) -> str:
    return hashlib.sha256(json_canonico(valor).encode("utf-8")).hexdigest()


def parse_json_estrito(raw: object) -> object:
    if not isinstance(raw, str):
        raise criar_erro("E_SCHEMA", "Entrada JSON deve ser string UTF-8.")
    texto = raw
    n = len(texto)
    pos = 0

    def pular_espacos() -> None:
        nonlocal pos
        while pos < n and texto[pos] in (" ", "\t", "\n", "\r"):
            pos += 1

    def ler_string() -> str:
        nonlocal pos
        start = pos
        if pos >= n or texto[pos] != '"':
            raise criar_erro("E_SCHEMA", "JSON invalido: string esperada.")
        pos += 1
        while pos < n:
            ch = texto[pos]
            if ch == "\\":
                pos += 2
                continue
            if ch == '"':
                pos += 1
                try:
                    dec = json.loads(texto[start:pos])
                except Exception as exc:
                    raise criar_erro("E_SCHEMA", "JSON invalido: sequencia de escape invalida.") from exc
                if not isinstance(dec, str) or _contem_surrogate_isolado(dec):
                    raise criar_erro("E_SCHEMA", "Substituto Unicode isolado nao e permitido em string JSON.")
                return dec
            if ord(ch) < 0x20:
                raise criar_erro("E_SCHEMA", "JSON invalido: caractere de controle em string.")
            pos += 1
        raise criar_erro("E_SCHEMA", "JSON invalido: string nao terminada.")

    def ler_valor(profundidade: int) -> None:
        nonlocal pos
        if profundidade > _MAX_DEPTH:
            raise criar_erro("E_SCHEMA", "JSON excede profundidade maxima permitida.")
        pular_espacos()
        if pos >= n:
            raise criar_erro("E_SCHEMA", "JSON invalido: fim inesperado.")
        ch = texto[pos]
        if ch == "{":
            pos += 1
            pular_espacos()
            seen: set[str] = set()
            if pos < n and texto[pos] == "}":
                pos += 1
                return
            while pos < n:
                pular_espacos()
                key = ler_string()
                if key in seen:
                    raise criar_erro("E_JSON_DUPLICADO", "Chave JSON duplicada detectada.", campo=key)
                seen.add(key)
                pular_espacos()
                if pos >= n or texto[pos] != ":":
                    raise criar_erro("E_SCHEMA", 'JSON invalido: ":" esperado.')
                pos += 1
                ler_valor(profundidade + 1)
                pular_espacos()
                if pos < n and texto[pos] == ",":
                    pos += 1
                    continue
                if pos < n and texto[pos] == "}":
                    pos += 1
                    return
                raise criar_erro("E_SCHEMA", 'JSON invalido: "," ou "}" esperado.')
            raise criar_erro("E_SCHEMA", "JSON invalido: objeto nao fechado.")
        if ch == "[":
            pos += 1
            pular_espacos()
            if pos < n and texto[pos] == "]":
                pos += 1
                return
            while pos < n:
                ler_valor(profundidade + 1)
                pular_espacos()
                if pos < n and texto[pos] == ",":
                    pos += 1
                    continue
                if pos < n and texto[pos] == "]":
                    pos += 1
                    return
                raise criar_erro("E_SCHEMA", 'JSON invalido: "," ou "]" esperado.')
            raise criar_erro("E_SCHEMA", "JSON invalido: array nao fechado.")
        if ch == '"':
            ler_string()
            return
        if texto.startswith("true", pos):
            pos += 4
            return
        if texto.startswith("false", pos):
            pos += 5
            return
        if texto.startswith("null", pos):
            pos += 4
            return
        m = _NUM_TOKEN_RE.match(texto, pos)
        if m:
            tok = m.group(0)
            pos += len(tok)
            if tok == "-0" or not _SAFE_INT_TOKEN_RE.match(tok):
                raise criar_erro("E_DECIMAL", "Numero JSON deve ser inteiro seguro sem decimais, expoente ou -0.")
            if len(tok) > 17:
                raise criar_erro("E_DECIMAL", "Inteiro JSON excede MAX_SAFE_INTEGER; utilize string decimal exata.")
            val_int = int(tok)
            if val_int < -_MAX_SAFE_INT or val_int > _MAX_SAFE_INT:
                raise criar_erro("E_DECIMAL", "Inteiro JSON excede MAX_SAFE_INTEGER; utilize string decimal exata.")
            return
        raise criar_erro("E_SCHEMA", "JSON invalido: token inesperado.")

    ler_valor(0)
    pular_espacos()
    if pos != n:
        raise criar_erro("E_SCHEMA", "JSON invalido: conteudo excedente apos raiz.")
    try:
        return json.loads(texto)
    except Exception as exc:
        raise criar_erro("E_SCHEMA", "JSON invalido.") from exc
