"""Calendario civil gregoriano independente de fuso horario e segmentacao temporal."""

from __future__ import annotations

import datetime as _dt
import re

from .constantes import CONVENCOES_DIAS, DATA_CORTE_LEI_14905
from .erros import criar_erro

_DATA_ISO_RE = re.compile(r"^([0-9]{4})-(0[1-9]|1[0-2])-([0-9]{2})\Z")
_COMP_RE = re.compile(r"^([0-9]{4})-(0[1-9]|1[0-2])\Z")
_EPOCH_ORDINAL = _dt.date(1970, 1, 1).toordinal()


def eh_bissexto(ano: int) -> bool:
    return (ano % 4 == 0 and ano % 100 != 0) or (ano % 400 == 0)


def dias_no_mes(ano: int, mes: int) -> int:
    if mes == 2:
        return 29 if eh_bissexto(ano) else 28
    if mes in (4, 6, 9, 11):
        return 30
    return 31


def parse_competencia(comp: object, campo: str | None = None) -> tuple[int, int, int]:
    if not isinstance(comp, str):
        raise criar_erro("E_DATA", "Competencia deve ser string YYYY-MM.", campo=campo)
    m = _COMP_RE.match(comp)
    if not m:
        raise criar_erro("E_DATA", "Competencia invalida. Use YYYY-MM.", campo=campo)
    ano = int(m.group(1))
    mes = int(m.group(2))
    if ano < 1900 or ano > 2999:
        raise criar_erro("E_DATA", "Ano de competencia fora do intervalo suportado (1900..2999).", campo=campo)
    return ano, mes, dias_no_mes(ano, mes)


def parse_data_iso(data_str: object, campo: str | None = None) -> tuple[int, int, int]:
    if not isinstance(data_str, str):
        raise criar_erro("E_DATA", "Data deve ser string YYYY-MM-DD.", campo=campo)
    m = _DATA_ISO_RE.match(data_str)
    if not m:
        raise criar_erro("E_DATA", "Formato de data invalido. Use YYYY-MM-DD.", campo=campo)
    ano = int(m.group(1))
    mes = int(m.group(2))
    dia = int(m.group(3))
    if ano < 1900 or ano > 2999:
        raise criar_erro("E_DATA", "Ano fora do intervalo suportado (1900..2999).", campo=campo)
    if dia < 1 or dia > dias_no_mes(ano, mes):
        raise criar_erro("E_DATA", "Data inexistente no calendario gregoriano.", campo=campo)
    return ano, mes, dia


def _ymd_para_ordinal(ano: int, mes: int, dia: int) -> int:
    return _dt.date(ano, mes, dia).toordinal() - _EPOCH_ORDINAL


def data_para_ordinal(data_str: object, campo: str | None = None) -> int:
    ano, mes, dia = parse_data_iso(data_str, campo)
    return _ymd_para_ordinal(ano, mes, dia)


def ordinal_para_data(ordinal: object) -> str:
    if isinstance(ordinal, bool) or not isinstance(ordinal, int):
        raise criar_erro("E_DATA", "Ordinal de data deve ser inteiro seguro.")
    d = _dt.date.fromordinal(ordinal + _EPOCH_ORDINAL)
    return f"{d.year:04d}-{d.month:02d}-{d.day:02d}"


def normalizar_intervalo(
    data_base: object,
    data_final: object,
    convencao_dias: str = "excluir_inicio_incluir_fim",
) -> tuple[int, int]:
    if convencao_dias not in CONVENCOES_DIAS:
        raise criar_erro("E_SCHEMA", "Convencao de dias invalida.", campo="/convencaoDias")
    ord_base = data_para_ordinal(data_base, "/dataBase")
    ord_fim = data_para_ordinal(data_final, "/dataFinal")
    if ord_fim < ord_base:
        raise criar_erro("E_PERIODO", "dataFinal nao pode ser anterior a dataBase.", campo="/dataFinal")
    if convencao_dias == "excluir_inicio_incluir_fim":
        return ord_base + 1, ord_fim + 1
    if convencao_dias == "incluir_ambos":
        return ord_base, ord_fim + 1
    return ord_base, ord_fim


def segmentar_periodo(
    *,
    data_base: object,
    data_final: object,
    convencao_dias: str = "excluir_inicio_incluir_fim",
    primeiro_dia_correcao: object = None,
    primeiro_dia_juros: object = None,
    datas_corte_extras: list[str] | None = None,
) -> list[dict[str, object]]:
    inicio_incl, fim_excl = normalizar_intervalo(data_base, data_final, convencao_dias)
    if inicio_incl >= fim_excl:
        return []

    ord_corte_lei = data_para_ordinal(DATA_CORTE_LEI_14905)
    ord_corr = None if primeiro_dia_correcao is None else data_para_ordinal(primeiro_dia_correcao, "/primeiroDiaCorrecao")
    ord_juros = None if primeiro_dia_juros is None else data_para_ordinal(primeiro_dia_juros, "/primeiroDiaJuros")

    pontos = {inicio_incl, fim_excl}
    if inicio_incl < ord_corte_lei < fim_excl:
        pontos.add(ord_corte_lei)
    if ord_corr is not None and inicio_incl < ord_corr < fim_excl:
        pontos.add(ord_corr)
    if ord_juros is not None and inicio_incl < ord_juros < fim_excl:
        pontos.add(ord_juros)
    for data_corte in (datas_corte_extras or []):
        ord_c = data_para_ordinal(data_corte) + 1
        if inicio_incl < ord_c < fim_excl:
            pontos.add(ord_c)

    ano, mes, _ = parse_data_iso(ordinal_para_data(inicio_incl))
    while True:
        prox_ano = ano + 1 if mes == 12 else ano
        prox_mes = 1 if mes == 12 else mes + 1
        ord_prox = _ymd_para_ordinal(prox_ano, prox_mes, 1)
        if ord_prox >= fim_excl:
            break
        pontos.add(ord_prox)
        ano, mes = prox_ano, prox_mes

    ordenados = sorted(pontos)
    segmentos: list[dict[str, object]] = []
    for i in range(len(ordenados) - 1):
        ini = ordenados[i]
        f_excl = ordenados[i + 1]
        f_incl = f_excl - 1
        ini_str = ordinal_para_data(ini)
        fim_str = ordinal_para_data(f_incl)
        s_ano, s_mes, ini_dia = parse_data_iso(ini_str)
        _, _, fim_dia = parse_data_iso(fim_str)
        d_mes = dias_no_mes(s_ano, s_mes)
        dias = f_excl - ini
        segmentos.append(
            {
                "competencia": f"{s_ano:04d}-{s_mes:02d}",
                "inicioIncluido": ini_str,
                "fimIncluido": fim_str,
                "inicioDiaMes": ini_dia,
                "fimDiaMes": fim_dia,
                "dias": str(dias),
                "diasMes": str(d_mes),
                "periodoLei14905": ini >= ord_corte_lei,
                "correcaoAtiva": ord_corr is not None and ini >= ord_corr,
                "jurosAtivos": ord_juros is not None and ini >= ord_juros,
            }
        )
    return segmentos
