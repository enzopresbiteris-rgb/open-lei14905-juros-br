"""Calculo oficial da Taxa Legal (Res. CMN 5.171/2024), Fator Selic, Fator IPCA-15 e pro-rata die."""

from __future__ import annotations

from fractions import Fraction

from .calendario import parse_competencia
from .constantes import PRECISAO_PRO_RATA
from .erros import criar_erro
from .racional import (
    RAT_UM,
    arredondar_racional_para_inteiro,
    formatar_inteiro_escala,
    formatar_racional_arredondado,
    parse_decimal_para_escala,
    potencia_racional_arredondada,
    rat_from_decimal,
    rat_to_json,
    validar_inteiro_str,
)

_MAX_DIAS_UTEIS_MES = 23


def calcular_taxa_legal_mensal(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_taxa_legal_mensal deve ser objeto.")
    permitidas = {"fatorSelic", "fatorIpca15"}
    for chave in entrada:
        if chave not in permitidas:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_taxa_legal_mensal.", campo=f"/{chave}")
    fs_int, _ = parse_decimal_para_escala(
        entrada.get("fatorSelic"),
        campo="/fatorSelic",
        escala_fixa=8,
        permitir_negativo=False,
    )
    fi_int, _ = parse_decimal_para_escala(
        entrada.get("fatorIpca15"),
        campo="/fatorIpca15",
        escala_fixa=4,
        permitir_negativo=False,
    )
    if fs_int <= 0:
        raise criar_erro("E_FATOR", "fatorSelic deve ser estritamente positivo.", campo="/fatorSelic")
    if fi_int <= 0:
        raise criar_erro("E_FATOR", "fatorIpca15 deve ser estritamente positivo.", campo="/fatorIpca15")

    fi_scaled = fi_int * 10000
    bruta_pct = Fraction(100 * (fs_int - fi_scaled), fi_scaled)
    piso_zero = bruta_pct < 0
    tl_pct = "0.000000" if piso_zero else formatar_racional_arredondado(bruta_pct, 6, "ROUND_HALF_EVEN")
    return {
        "brutaPct": rat_to_json(bruta_pct),
        "pisoZero": piso_zero,
        "tlPct": tl_pct,
    }


def calcular_fator_selic_diario(taxa_anual_pct: object) -> str:
    inteiro, _ = parse_decimal_para_escala(
        taxa_anual_pct,
        campo="/taxaAnualPct",
        escala_fixa=2,
        permitir_negativo=False,
    )
    fd_scaled = potencia_racional_arredondada(10000 + inteiro, 10000, 1, 252, 8, "ROUND_HALF_EVEN")
    return formatar_inteiro_escala(fd_scaled, 8)


def calcular_fator_selic(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_fator_selic deve ser objeto.")

    if "fatorAnterior" in entrada and entrada["fatorAnterior"] is not None:
        allowed = {"fatorAnterior", "diasUteisAtual", "diasUteisAnterior"}
        for k in entrada:
            if k not in allowed:
                raise criar_erro("E_SCHEMA", "Campo nao reconhecido no modo contingencia de calcular_fator_selic.", campo=f"/{k}")
        f_ant, _ = parse_decimal_para_escala(
            entrada["fatorAnterior"],
            campo="/fatorAnterior",
            escala_fixa=8,
            permitir_negativo=False,
        )
        if f_ant <= 0:
            raise criar_erro("E_FATOR", "fatorAnterior deve ser estritamente positivo.", campo="/fatorAnterior")
        nm = validar_inteiro_str(entrada.get("diasUteisAtual"), campo="/diasUteisAtual", permitir_negativo=False)
        nmd = validar_inteiro_str(entrada.get("diasUteisAnterior"), campo="/diasUteisAnterior", permitir_negativo=False)
        if nm <= 0 or nmd <= 0:
            raise criar_erro("E_FATOR", "diasUteisAtual e diasUteisAnterior devem ser positivos.")
        if nm > _MAX_DIAS_UTEIS_MES or nmd > _MAX_DIAS_UTEIS_MES:
            raise criar_erro("E_PERIODO", "diasUteisAtual e diasUteisAnterior nao podem exceder 23 dias uteis por mes.")
        scaled = potencia_racional_arredondada(f_ant, 100000000, nm, nmd, 8, "ROUND_HALF_EVEN")
        return {
            "contingencia": True,
            "fatorSelic": formatar_inteiro_escala(scaled, 8),
        }

    if "taxaAnualPct" in entrada and entrada["taxaAnualPct"] is not None:
        for k in entrada:
            if k != "taxaAnualPct":
                raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_fator_selic.", campo=f"/{k}")
        return {
            "contingencia": False,
            "fatorDiario": calcular_fator_selic_diario(entrada["taxaAnualPct"]),
        }

    allowed = {"fatoresDiarios", "taxasAnuaisPct"}
    for k in entrada:
        if k not in allowed:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_fator_selic.", campo=f"/{k}")

    tem_fatores = isinstance(entrada.get("fatoresDiarios"), list)
    tem_taxas = isinstance(entrada.get("taxasAnuaisPct"), list)
    if tem_fatores == tem_taxas:
        raise criar_erro("E_SCHEMA", "Informe exatamente fatoresDiarios, taxasAnuaisPct, taxaAnualPct ou fatorAnterior.")

    fatores_lista = (
        entrada["fatoresDiarios"]
        if tem_fatores
        else [calcular_fator_selic_diario(t) for t in entrada["taxasAnuaisPct"]]
    )
    if len(fatores_lista) == 0:
        raise criar_erro("E_FATOR", "Lista de fatores diarios nao pode ser vazia.")
    if len(fatores_lista) > _MAX_DIAS_UTEIS_MES:
        raise criar_erro("E_PERIODO", "Lista mensal de fatores diarios nao pode exceder 23 dias uteis.")

    prod = RAT_UM
    for i, item in enumerate(fatores_lista):
        f_int, _ = parse_decimal_para_escala(
            item,
            campo=f"/fatoresDiarios[{i}]",
            escala_fixa=8,
            permitir_negativo=False,
        )
        if f_int <= 0:
            raise criar_erro("E_FATOR", "Fator diario deve ser estritamente positivo.", campo=f"/fatoresDiarios[{i}]")
        prod *= Fraction(f_int, 100000000)

    return {
        "contingencia": False,
        "diasUteis": str(len(fatores_lista)),
        "fatorSelic": formatar_racional_arredondado(prod, 8, "ROUND_HALF_EVEN"),
    }


def calcular_fator_ipca15(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_fator_ipca15 deve ser objeto.")
    if "fatorAnterior" in entrada and entrada["fatorAnterior"] is not None:
        for k in entrada:
            if k != "fatorAnterior":
                raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_fator_ipca15.", campo=f"/{k}")
        f_ant, _ = parse_decimal_para_escala(
            entrada["fatorAnterior"],
            campo="/fatorAnterior",
            escala_fixa=4,
            permitir_negativo=False,
        )
        if f_ant <= 0:
            raise criar_erro("E_FATOR", "fatorAnterior deve ser estritamente positivo.", campo="/fatorAnterior")
        return {
            "contingencia": True,
            "fatorIpca15": formatar_inteiro_escala(f_ant, 4),
        }
    for k in entrada:
        if k != "variacaoPct":
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_fator_ipca15.", campo=f"/{k}")
    v_int, _ = parse_decimal_para_escala(
        entrada.get("variacaoPct"),
        campo="/variacaoPct",
        escala_fixa=2,
        permitir_negativo=True,
    )
    scaled = 10000 + v_int
    if scaled <= 0:
        raise criar_erro("E_FATOR", "Variacao produz fator IPCA-15 nao positivo.", campo="/variacaoPct")
    return {
        "contingencia": False,
        "fatorIpca15": formatar_inteiro_escala(scaled, 4),
    }


def calcular_pro_rata(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_pro_rata deve ser objeto.")
    allowed = {"competencia", "tlPct", "dias", "precisao"}
    for k in entrada:
        if k not in allowed:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_pro_rata.", campo=f"/{k}")
    _, _, dias_mes = parse_competencia(entrada.get("competencia"), "/competencia")
    tl_rat = rat_from_decimal(
        entrada.get("tlPct"),
        campo="/tlPct",
        escala_fixa=6,
        permitir_negativo=False,
    )
    dias_int = validar_inteiro_str(entrada.get("dias"), campo="/dias", permitir_negativo=False)
    if dias_int > dias_mes:
        raise criar_erro(
            "E_PERIODO",
            "dias excede o numero de dias corridos da competencia.",
            campo="/dias",
            competencia=str(entrada.get("competencia")),
        )
    precisao = entrada["precisao"] if "precisao" in entrada else "racional_exato"
    if not isinstance(precisao, str) or precisao not in PRECISAO_PRO_RATA:
        raise criar_erro("E_SCHEMA", "Modo de precisao pro-rata invalido.", campo="/precisao")

    prop_pct_rat = tl_rat * Fraction(dias_int, dias_mes)
    taxa_prop_pct = formatar_racional_arredondado(prop_pct_rat, 6, "ROUND_HALF_EVEN")
    if precisao == "bcb_6_pct":
        pct_arred_int = arredondar_racional_para_inteiro(prop_pct_rat, 6, "ROUND_HALF_EVEN")
        taxa_unitaria = Fraction(pct_arred_int, 100000000)
    else:
        taxa_unitaria = prop_pct_rat / 100

    return {
        "dias": str(dias_int),
        "diasMes": str(dias_mes),
        "taxaProporcionalPct": taxa_prop_pct,
        "taxaUnitariaExata": rat_to_json(taxa_unitaria),
    }
