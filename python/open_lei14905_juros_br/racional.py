"""Aritmetica exata em int, Fraction e Decimal com ROUND_HALF_EVEN e ROUND_HALF_UP (NBR 5891:2014)."""

from __future__ import annotations

import math
import re
from decimal import Decimal
from fractions import Fraction

from .constantes import MODOS_ARREDONDAMENTO
from .erros import criar_erro

_INTEIRO_RE = re.compile(r"^-?(?:0|[1-9][0-9]*)\Z")
_CENTAVOS_RE = re.compile(r"^(?:0|[1-9][0-9]*)\Z")
_DECIMAL_RE = re.compile(r"^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?\Z")
_ZERO_DEC_RE = re.compile(r"^0(?:\.0+)?\Z")

RAT_ZERO = Fraction(0, 1)
RAT_UM = Fraction(1, 1)


def pow10(exp: int) -> int:
    if type(exp) is not int or exp < 0 or exp > 200:
        raise criar_erro("E_ESCALA", "Escala decimal fora do intervalo permitido.")
    return 10**exp


def rat(n: int, d: int = 1) -> Fraction:
    if type(n) is not int or type(d) is not int:
        raise criar_erro("E_DECIMAL", "Numerador e denominador devem ser inteiros exatos.")
    if d == 0:
        raise criar_erro("E_FATOR", "Denominador nao pode ser zero.")
    return Fraction(n, d)


def rat_to_json(r: Fraction) -> dict[str, str]:
    return {"d": str(r.denominator), "n": str(r.numerator)}


def validar_inteiro_str(valor: object, *, campo: str | None = None, permitir_negativo: bool = True) -> int:
    if isinstance(valor, bool):
        raise criar_erro("E_DECIMAL", "Inteiro canonico deve ser string.", campo=campo)
    if isinstance(valor, (int, float)):
        raise criar_erro("E_FLOAT", "Valor numerico financeiro deve ser string exata, nunca number.", campo=campo)
    if not isinstance(valor, str):
        raise criar_erro("E_DECIMAL", "Inteiro canonico deve ser string.", campo=campo)
    if valor == "-0":
        raise criar_erro("E_DECIMAL", "Zero negativo nao e permitido.", campo=campo)
    pattern = _INTEIRO_RE if permitir_negativo else _CENTAVOS_RE
    if not pattern.match(valor):
        raise criar_erro("E_DECIMAL", "Representacao inteira invalida.", campo=campo)
    return int(valor)


def validar_centavos_str(valor: object, campo: str | None = None) -> int:
    return validar_inteiro_str(valor, campo=campo, permitir_negativo=False)


def parse_decimal_para_escala(
    valor: object,
    *,
    campo: str | None = None,
    escala_fixa: int | None = None,
    permitir_negativo: bool = True,
) -> tuple[int, int]:
    if isinstance(valor, bool):
        raise criar_erro("E_DECIMAL", "Valor decimal deve ser string.", campo=campo)
    if isinstance(valor, (int, float)):
        raise criar_erro("E_FLOAT", "Valor decimal financeiro deve ser string exata, nunca number.", campo=campo)
    if not isinstance(valor, str):
        raise criar_erro("E_DECIMAL", "Valor decimal deve ser string.", campo=campo)
    if not _DECIMAL_RE.match(valor):
        raise criar_erro("E_DECIMAL", "String decimal fora da gramatica canonica.", campo=campo)
    neg = valor.startswith("-")
    corpo = valor[1:] if neg else valor
    if neg:
        if _ZERO_DEC_RE.match(corpo):
            raise criar_erro("E_DECIMAL", "Zero negativo nao e permitido.", campo=campo)
        if not permitir_negativo:
            raise criar_erro("E_DECIMAL", "Valor negativo nao e permitido neste campo.", campo=campo)
    if "." in corpo:
        int_part, frac_part = corpo.split(".", 1)
    else:
        int_part, frac_part = corpo, ""
    if escala_fixa is not None and len(frac_part) != escala_fixa:
        raise criar_erro("E_ESCALA", f"Esperadas exatamente {escala_fixa} casas decimais.", campo=campo)
    # Validacao cruzada com Decimal stdlib sem float
    _ = Decimal(valor)
    combinado = int(f"{int_part}{frac_part}")
    return (-combinado if neg else combinado), len(frac_part)


def rat_from_decimal(
    valor: object,
    *,
    campo: str | None = None,
    escala_fixa: int | None = None,
    permitir_negativo: bool = True,
) -> Fraction:
    inteiro, escala = parse_decimal_para_escala(
        valor,
        campo=campo,
        escala_fixa=escala_fixa,
        permitir_negativo=permitir_negativo,
    )
    return Fraction(inteiro, pow10(escala))


def formatar_inteiro_escala(valor_int: int, escala: int) -> str:
    if type(valor_int) is not int:
        raise criar_erro("E_DECIMAL", "Valor deve ser inteiro.")
    if type(escala) is not int or escala < 0:
        raise criar_erro("E_ESCALA", "Escala decimal invalida.")
    if escala == 0:
        return str(valor_int)
    neg = valor_int < 0
    abs_str = str(-valor_int if neg else valor_int).zfill(escala + 1)
    int_part = abs_str[:-escala]
    frac_part = abs_str[-escala:]
    prefix = "-" if neg and valor_int != 0 else ""
    return f"{prefix}{int_part}.{frac_part}"


def arredondar_razao(n: int, d: int, modo: str = "ROUND_HALF_EVEN") -> int:
    if type(n) is not int or type(d) is not int:
        raise criar_erro("E_DECIMAL", "arredondar_razao exige inteiros exatos.")
    if d <= 0:
        raise criar_erro("E_FATOR", "Denominador deve ser positivo em arredondar_razao.")
    if modo not in MODOS_ARREDONDAMENTO:
        raise criar_erro("E_ROUNDING_MODE", "Modo de arredondamento invalido.")
    q, r = divmod(abs(n), d)
    dobro = 2 * r
    incrementar = dobro > d or (dobro == d and (modo == "ROUND_HALF_UP" or q % 2 == 1))
    resultado = q + int(incrementar)
    if resultado == 0:
        return 0
    return -resultado if n < 0 else resultado


def arredondar_racional_para_inteiro(r: Fraction, escala: int = 0, modo: str = "ROUND_HALF_EVEN") -> int:
    fator = pow10(escala)
    return arredondar_razao(r.numerator * fator, r.denominator, modo)


def formatar_racional_arredondado(r: Fraction, escala: int, modo: str = "ROUND_HALF_EVEN") -> str:
    return formatar_inteiro_escala(arredondar_racional_para_inteiro(r, escala, modo), escala)


def _int_floor_kth_root(target: int, k: int) -> int:
    if target < 0:
        raise criar_erro("E_FATOR", "Radicando nao pode ser negativo.")
    if target == 0:
        return 0
    if k == 1:
        return target
    bits = target.bit_length()
    approx_bits = (bits + k - 1) // k
    high = 1 << (approx_bits + 1)
    low = 0
    while low < high:
        mid = (low + high + 1) >> 1
        if mid**k <= target:
            low = mid
        else:
            high = mid - 1
    return low


def potencia_racional_arredondada(
    a: int,
    b: int,
    num_exp: int,
    den_exp: int,
    escala: int,
    modo: str = "ROUND_HALF_EVEN",
) -> int:
    if any(type(v) is not int for v in (a, b, num_exp, den_exp)):
        raise criar_erro("E_DECIMAL", "Parametros de potencia racional devem ser int.")
    if a <= 0 or b <= 0 or num_exp < 0 or den_exp <= 0:
        raise criar_erro("E_FATOR", "Fatores e expoente racional devem ser estritamente positivos.")
    if modo not in MODOS_ARREDONDAMENTO:
        raise criar_erro("E_ROUNDING_MODE", "Modo de arredondamento invalido.")
    g_exp = math.gcd(num_exp, den_exp)
    p = num_exp // g_exp
    k = den_exp // g_exp
    q_scale = pow10(escala)
    if p == 0:
        return q_scale

    g_base = math.gcd(a, b)
    a_red = a // g_base
    b_red = b // g_base
    num_pow = a_red**p
    den_pow = b_red**p

    if k == 1:
        return arredondar_razao(num_pow * q_scale, den_pow, modo)

    q_pow = q_scale**k
    lhs_floor_target = (num_pow * q_pow) // den_pow
    z = _int_floor_kth_root(lhs_floor_target, k)

    while ((z + 1) ** k) * den_pow <= num_pow * q_pow:
        z += 1
    while z > 0 and (z**k) * den_pow > num_pow * q_pow:
        z -= 1

    mid_lhs = ((2 * z + 1) ** k) * den_pow
    mid_rhs = (2**k) * num_pow * q_pow
    if mid_lhs < mid_rhs:
        return z + 1
    if mid_lhs > mid_rhs:
        return z
    if modo == "ROUND_HALF_UP" or z % 2 == 1:
        return z + 1
    return z
