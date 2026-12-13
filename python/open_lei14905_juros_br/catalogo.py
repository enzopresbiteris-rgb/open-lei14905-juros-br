"""Validacao, integridade SHA-256 e indexacao de catalogos versionados de indices."""

from __future__ import annotations

import re

from .calendario import parse_competencia, parse_data_iso
from .canonical_json import sha256_canonico
from .constantes import COMPETENCIA_INICIAL_TL, SERIES_CONHECIDAS, SERIES_OFICIAIS
from .erros import criar_erro
from .racional import RAT_UM, parse_decimal_para_escala, rat_from_decimal
from .taxa_legal import calcular_taxa_legal_mensal

_SHA256_RE = re.compile(r"^[0-9a-f]{64}\Z")
_EMPTY_TEXT_RE = re.compile(r"^[\x20\t\r\n\v\f\u0085\u00A0\uFEFF]*\Z")
_CATALOGO_KEYS = {"id", "versao", "linhas"}
_BASE_LINHA_KEYS = {"serie", "mes", "fonte", "disponivelEm", "natureza"}

_ALLOWED_KEYS_BY_SERIE: dict[str, set[str]] = {
    "BCB_TL": _BASE_LINHA_KEYS | {"tlPct", "fatorSelic", "fatorIpca15", "diasUteis"},
    "BCB_FATOR_SELIC": _BASE_LINHA_KEYS | {"fatorSelic", "diasUteis"},
    "BCB_FATOR_IPCA15": _BASE_LINHA_KEYS | {"fatorIpca15"},
    "BCB_SELIC_4390": _BASE_LINHA_KEYS | {"variacaoPct", "taxaMensalPct", "coeficiente", "diasUteis"},
    "IBGE_IPCA": _BASE_LINHA_KEYS | {"variacaoPct"},
    "IBGE_IPCA15": _BASE_LINHA_KEYS | {"variacaoPct"},
    "IBGE_INPC": _BASE_LINHA_KEYS | {"variacaoPct"},
    "TJSP_TABELA_PRATICA": _BASE_LINHA_KEYS | {"coeficiente"},
    "CONTRATUAL": _BASE_LINHA_KEYS | {"variacaoPct", "taxaMensalPct", "tlPct", "coeficiente"},
    "SIMULADA": _BASE_LINHA_KEYS | {"variacaoPct", "taxaMensalPct", "tlPct", "coeficiente"},
}


def eh_texto_nao_vazio(valor: object) -> bool:
    return isinstance(valor, str) and not bool(_EMPTY_TEXT_RE.match(valor))


def validar_catalogo(catalogo: object, *, sha256_esperado: str | None = None) -> dict[str, object]:
    if not isinstance(catalogo, dict):
        raise criar_erro("E_SCHEMA", "Catalogo deve ser objeto JSON.")
    for k in catalogo:
        if k not in _CATALOGO_KEYS:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido no catalogo.", campo=f"/{k}")
    if not eh_texto_nao_vazio(catalogo.get("id")):
        raise criar_erro("E_SCHEMA", "Catalogo exige id nao vazio.", campo="/id")
    if not eh_texto_nao_vazio(catalogo.get("versao")):
        raise criar_erro("E_SCHEMA", "Catalogo exige versao nao vazia.", campo="/versao")
    if not isinstance(catalogo.get("linhas"), list):
        raise criar_erro("E_SCHEMA", "Catalogo exige lista linhas.", campo="/linhas")

    sha256 = sha256_canonico(catalogo)
    if sha256_esperado is not None:
        if not isinstance(sha256_esperado, str) or not _SHA256_RE.match(sha256_esperado):
            raise criar_erro("E_HASH", "Hash SHA-256 esperado invalido.", campo="/catalogo/sha256")
        if sha256 != sha256_esperado:
            raise criar_erro("E_HASH", "Hash SHA-256 do catalogo diverge da referencia informada.", campo="/catalogo/sha256")

    seen: set[tuple[str, str]] = set()
    cobertura: dict[str, dict[str, object]] = {}

    for i, linha in enumerate(catalogo["linhas"]):
        base = f"/linhas[{i}]"
        if not isinstance(linha, dict):
            raise criar_erro("E_SCHEMA", "Linha do catalogo deve ser objeto.", campo=base)
        serie = linha.get("serie")
        if not isinstance(serie, str) or serie not in SERIES_CONHECIDAS:
            raise criar_erro("E_SCHEMA", "Serie do catalogo invalida ou nao catalogada.", campo=f"{base}/serie")
        allowed_serie = _ALLOWED_KEYS_BY_SERIE[serie]
        for k in linha:
            if k not in allowed_serie:
                raise criar_erro("E_SCHEMA", f"Campo {k} nao permitido para a serie {serie}.", campo=f"{base}/{k}")
        mes = linha.get("mes")
        parse_competencia(mes, f"{base}/mes")
        assert isinstance(mes, str)
        if not eh_texto_nao_vazio(linha.get("fonte")):
            raise criar_erro("E_SCHEMA", "Linha do catalogo exige fonte.", campo=f"{base}/fonte")
        if "disponivelEm" in linha and linha["disponivelEm"] is not None:
            parse_data_iso(linha["disponivelEm"], f"{base}/disponivelEm")

        key = (serie, mes)
        if key in seen:
            raise criar_erro("E_INDICE_DUPLICADO", "Serie e competencia duplicadas no catalogo.", campo=base, competencia=mes)
        seen.add(key)

        if serie == "BCB_TL":
            if mes < COMPETENCIA_INICIAL_TL:
                raise criar_erro("E_TL_ANTERIOR", "Taxa Legal oficial do BCB nao existe antes de 2024-08.", campo=f"{base}/mes", competencia=mes)
            parse_decimal_para_escala(linha.get("tlPct"), campo=f"{base}/tlPct", escala_fixa=6, permitir_negativo=False)
            tem_fs = "fatorSelic" in linha and linha["fatorSelic"] is not None
            tem_fi = "fatorIpca15" in linha and linha["fatorIpca15"] is not None
            if tem_fs:
                fs_int, _ = parse_decimal_para_escala(linha["fatorSelic"], campo=f"{base}/fatorSelic", escala_fixa=8, permitir_negativo=False)
                if fs_int <= 0:
                    raise criar_erro("E_FATOR", "fatorSelic deve ser estritamente positivo.", campo=f"{base}/fatorSelic")
            if tem_fi:
                fi_int, _ = parse_decimal_para_escala(linha["fatorIpca15"], campo=f"{base}/fatorIpca15", escala_fixa=4, permitir_negativo=False)
                if fi_int <= 0:
                    raise criar_erro("E_FATOR", "fatorIpca15 deve ser estritamente positivo.", campo=f"{base}/fatorIpca15")
            if tem_fs and tem_fi:
                calc = calcular_taxa_legal_mensal(
                    {"fatorSelic": linha["fatorSelic"], "fatorIpca15": linha["fatorIpca15"]}
                )
                if calc["tlPct"] != linha["tlPct"]:
                    raise criar_erro("E_TL_DIVERGENTE", "tlPct publicada diverge dos fatores informados.", campo=f"{base}/tlPct", competencia=mes)
        elif serie == "TJSP_TABELA_PRATICA":
            coef_int, _ = parse_decimal_para_escala(linha.get("coeficiente"), campo=f"{base}/coeficiente", permitir_negativo=False)
            if coef_int <= 0:
                raise criar_erro("E_FATOR", "Coeficiente de tabela pratica deve ser positivo.", campo=f"{base}/coeficiente", competencia=mes)
        elif serie == "BCB_FATOR_SELIC":
            f_int, _ = parse_decimal_para_escala(linha.get("fatorSelic"), campo=f"{base}/fatorSelic", escala_fixa=8, permitir_negativo=False)
            if f_int <= 0:
                raise criar_erro("E_FATOR", "fatorSelic deve ser positivo.", campo=f"{base}/fatorSelic")
        elif serie == "BCB_FATOR_IPCA15":
            f_int, _ = parse_decimal_para_escala(linha.get("fatorIpca15"), campo=f"{base}/fatorIpca15", escala_fixa=4, permitir_negativo=False)
            if f_int <= 0:
                raise criar_erro("E_FATOR", "fatorIpca15 deve ser positivo.", campo=f"{base}/fatorIpca15")
        elif serie in ("IBGE_IPCA", "IBGE_IPCA15", "IBGE_INPC"):
            v_rat = rat_from_decimal(linha.get("variacaoPct"), campo=f"{base}/variacaoPct", permitir_negativo=True)
            if RAT_UM + (v_rat / 100) <= 0:
                raise criar_erro("E_FATOR", "Variacao mensal produz fator nao positivo.", campo=f"{base}/variacaoPct", competencia=mes)
        elif serie == "BCB_SELIC_4390":
            tem_var = "variacaoPct" in linha and linha["variacaoPct"] is not None
            tem_taxa = "taxaMensalPct" in linha and linha["taxaMensalPct"] is not None
            tem_coef = "coeficiente" in linha and linha["coeficiente"] is not None
            if tem_var and tem_taxa:
                raise criar_erro("E_SCHEMA", "BCB_SELIC_4390 nao pode conter variacaoPct e taxaMensalPct simultaneamente.", campo=base)
            if not tem_var and not tem_taxa and not tem_coef:
                raise criar_erro("E_SCHEMA", "BCB_SELIC_4390 exige variacaoPct, taxaMensalPct ou coeficiente.", campo=base)
            if tem_var:
                parse_decimal_para_escala(linha["variacaoPct"], campo=f"{base}/variacaoPct", permitir_negativo=False)
            if tem_taxa:
                parse_decimal_para_escala(linha["taxaMensalPct"], campo=f"{base}/taxaMensalPct", permitir_negativo=False)
            if tem_coef:
                c_rat = rat_from_decimal(linha["coeficiente"], campo=f"{base}/coeficiente", permitir_negativo=False)
                if c_rat < RAT_UM:
                    raise criar_erro("E_FATOR", "Coeficiente Selic fornecido nao pode ser inferior a 1.", campo=f"{base}/coeficiente")
        else:
            presentes = [f for f in ("variacaoPct", "taxaMensalPct", "tlPct", "coeficiente") if f in linha and linha[f] is not None]
            if len(presentes) != 1:
                raise criar_erro(
                    "E_SCHEMA",
                    f"Serie {serie} exige exatamente um campo entre variacaoPct, taxaMensalPct, tlPct ou coeficiente.",
                    campo=base,
                    competencia=mes,
                )
            campo_valor = presentes[0]
            if campo_valor == "variacaoPct":
                v_rat = rat_from_decimal(linha["variacaoPct"], campo=f"{base}/variacaoPct", permitir_negativo=True)
                if RAT_UM + (v_rat / 100) <= 0:
                    raise criar_erro("E_FATOR", "Variacao mensal produz fator nao positivo.", campo=f"{base}/variacaoPct")
            elif campo_valor == "taxaMensalPct":
                parse_decimal_para_escala(linha["taxaMensalPct"], campo=f"{base}/taxaMensalPct", permitir_negativo=False)
            elif campo_valor == "tlPct":
                parse_decimal_para_escala(linha["tlPct"], campo=f"{base}/tlPct", escala_fixa=6, permitir_negativo=False)
            else:
                coef_int, _ = parse_decimal_para_escala(linha["coeficiente"], campo=f"{base}/coeficiente", permitir_negativo=False)
                if coef_int <= 0:
                    raise criar_erro("E_FATOR", "Coeficiente deve ser estritamente positivo.", campo=f"{base}/coeficiente")

        if serie not in cobertura:
            cobertura[serie] = {"inicio": mes, "fim": mes, "registros": 0}
        cov = cobertura[serie]
        if mes < str(cov["inicio"]):
            cov["inicio"] = mes
        if mes > str(cov["fim"]):
            cov["fim"] = mes
        cov["registros"] = int(cov["registros"]) + 1

    return {
        "cobertura": cobertura,
        "id": catalogo["id"],
        "sha256": sha256,
        "totalLinhas": str(len(catalogo["linhas"])),
        "valido": True,
        "versao": catalogo["versao"],
    }


def indexar_catalogo(catalogo: dict[str, object]) -> dict[tuple[str, str], dict[str, object]]:
    linhas = catalogo["linhas"]
    assert isinstance(linhas, list)
    return {(str(item["serie"]), str(item["mes"])): item for item in linhas}


def buscar_registro_catalogo(
    mapa: dict[tuple[str, str], dict[str, object]],
    serie: str,
    mes: str,
    *,
    corte_informacional: str | None = None,
    permitir_parcial_no_corte: bool = False,
) -> dict[str, object] | None:
    reg = mapa.get((serie, mes))
    if reg is None:
        return None
    if corte_informacional is not None:
        disp = reg.get("disponivelEm")
        if serie in SERIES_OFICIAIS and disp is None:
            raise criar_erro(
                "E_INDICE_FUTURO",
                "Registro oficial sujeito a corteInformacional exige data disponivelEm.",
                campo="/catalogo/linhas",
                competencia=mes,
            )
        if isinstance(disp, str) and disp > corte_informacional:
            if permitir_parcial_no_corte:
                return None
            raise criar_erro(
                "E_INDICE_FUTURO",
                "Indice disponivel apenas apos o corte informacional solicitado.",
                campo="/catalogo/linhas",
                competencia=mes,
            )
    return reg
