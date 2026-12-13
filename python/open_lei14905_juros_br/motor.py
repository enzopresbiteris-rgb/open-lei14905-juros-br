"""Motor contabil deterministico de atualizacao monetaria, juros legais, imputacao art. 354 CC e art. 523 CPC."""

from __future__ import annotations

import re
from fractions import Fraction

from .calendario import data_para_ordinal, parse_competencia, parse_data_iso, segmentar_periodo
from .canonical_json import sha256_canonico
from .catalogo import buscar_registro_catalogo, eh_texto_nao_vazio, indexar_catalogo, validar_catalogo
from .constantes import (
    ACUMULACOES_SELIC,
    COMPETENCIA_INICIAL_TL,
    CONVENCOES_DIAS,
    MODOS_ARREDONDAMENTO,
    MODOS_IMPUTACAO,
    MOTOR_VERSAO,
    NATUREZAS_PAGAMENTO,
    POLITICAS_CORRECAO_PARCIAL,
    POLITICAS_DEFLACAO,
    POLITICAS_INDICE_AUSENTE,
    POLITICAS_SELIC_EXCLUSIVA_JUROS,
    POLITICAS_TRANSICAO_SALDO,
    PRECISAO_PRO_RATA,
    REGIMES_POS,
    REGIMES_PRE,
    SCHEMA_VERSAO,
    SERIES_CONHECIDAS,
    SERIES_CORRECAO_PERMITIDAS,
)
from .erros import criar_erro
from .racional import (
    RAT_UM,
    RAT_ZERO,
    arredondar_racional_para_inteiro,
    arredondar_razao,
    parse_decimal_para_escala,
    rat_from_decimal,
    rat_to_json,
    validar_centavos_str,
    validar_inteiro_str,
)
from .taxa_legal import calcular_pro_rata, calcular_taxa_legal_mensal

_SHA256_RE = re.compile(r"^[0-9a-f]{64}\Z")
_ENTRADA_KEYS = {
    "schemaVersao",
    "moeda",
    "principalCentavos",
    "dataBase",
    "dataFinal",
    "primeiroDiaJuros",
    "primeiroDiaCorrecao",
    "convencaoDias",
    "regimePre",
    "regimePos",
    "politicas",
    "pagamentos",
    "art523",
    "catalogo",
    "corteInformacional",
}
_ENTRADA_REQUIRED_KEYS = (
    "schemaVersao",
    "moeda",
    "principalCentavos",
    "dataBase",
    "dataFinal",
    "primeiroDiaJuros",
    "primeiroDiaCorrecao",
    "convencaoDias",
    "regimePre",
    "regimePos",
    "politicas",
    "pagamentos",
    "art523",
    "catalogo",
)
_REGIME_PRE_KEYS = {
    "modo",
    "serieCorrecao",
    "serieJuros",
    "taxaMensalPct",
    "acumulacaoSelic",
    "politicaSelicExclusivaJuros",
    "fundamento",
}
_REGIME_POS_KEYS = {
    "modo",
    "serieCorrecao",
    "serieJuros",
    "taxaMensalPct",
    "fundamento",
    "capitalizarTaxaLegal",
}
_POLITICAS_KEYS = {
    "arredondamentoMonetario",
    "precisaoProRata",
    "correcaoParcial",
    "deflacao",
    "indiceAusente",
    "transicaoSaldo",
    "imputacaoPadrao",
}
_PAGAMENTO_KEYS = {"id", "data", "sequencia", "valorCentavos", "natureza", "imputacao", "alocacao", "fundamento"}
_ALOCACAO_EVENTO_KEYS = {
    "capitalCentavos",
    "jurosCentavos",
    "encargosSelicCentavos",
    "custasCentavos",
    "multaCentavos",
    "honorariosCentavos",
}
_ART523_KEYS = {"aplicar", "dataLimitePagamento", "prazoConfirmado", "custasElegiveisCentavos", "incidenciaConfirmada"}
_REF_CATALOGO_KEYS = {"id", "versao", "sha256"}


def _verificar_objeto_estreito(obj: object, allowed_keys: set[str], campo: str) -> dict[str, object]:
    if not isinstance(obj, dict):
        raise criar_erro("E_SCHEMA", "Objeto JSON esperado.", campo=campo)
    for k in obj:
        if k not in allowed_keys:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido no contrato.", campo=f"{campo}/{k}")
    return obj


def _obter_campo_opcional(obj: dict[str, object], key: str, default_value: object) -> object:
    return obj[key] if key in obj else default_value


def _reconciliar_rubricas_centavos(total_int: int, pares_exatos: list[tuple[str, Fraction]]) -> dict[str, str]:
    itens: list[list[object]] = []
    soma = 0
    for idx, (nome, r) in enumerate(pares_exatos):
        q = r.numerator // r.denominator
        rem = Fraction(r.numerator % r.denominator, r.denominator)
        soma += q
        itens.append([nome, idx, q, rem])
    diff = total_int - soma
    if diff > 0:
        ordenados = sorted(itens, key=lambda it: (-it[3], it[1]))  # type: ignore[operator]
        for i in range(min(diff, len(ordenados))):
            ordenados[i][2] = int(ordenados[i][2]) + 1
    return {str(it[0]): str(it[2]) for it in itens}


def calcular_correcao(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_correcao deve ser objeto.")
    allowed = {"principalCentavos", "variacoesPct", "coeficienteInicial", "coeficienteFinal", "politicaDeflacao", "arredondamento"}
    for k in entrada:
        if k not in allowed:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_correcao.", campo=f"/{k}")
    principal = validar_centavos_str(entrada.get("principalCentavos"), "/principalCentavos")
    politica_deflacao = _obter_campo_opcional(entrada, "politicaDeflacao", "permitir_deflacao")
    if not isinstance(politica_deflacao, str) or politica_deflacao not in POLITICAS_DEFLACAO:
        raise criar_erro("E_SCHEMA", "politicaDeflacao invalida.", campo="/politicaDeflacao")
    arredondamento = _obter_campo_opcional(entrada, "arredondamento", "ROUND_HALF_EVEN")
    if not isinstance(arredondamento, str) or arredondamento not in MODOS_ARREDONDAMENTO:
        raise criar_erro("E_ROUNDING_MODE", "Modo de arredondamento invalido.", campo="/arredondamento")

    tem_var = "variacoesPct" in entrada and entrada["variacoesPct"] is not None
    tem_coef = ("coeficienteInicial" in entrada and entrada["coeficienteInicial"] is not None) or (
        "coeficienteFinal" in entrada and entrada["coeficienteFinal"] is not None
    )
    if tem_var and tem_coef:
        raise criar_erro("E_SCHEMA", "variacoesPct e coeficienteInicial/coeficienteFinal sao mutuamente exclusivos.")

    fator_acumulado = RAT_UM
    if tem_var:
        var_list = entrada["variacoesPct"]
        if not isinstance(var_list, list):
            raise criar_erro("E_SCHEMA", "variacoesPct deve ser lista.", campo="/variacoesPct")
        for i, item in enumerate(var_list):
            v_rat = rat_from_decimal(item, campo=f"/variacoesPct[{i}]", permitir_negativo=True)
            fator_mes = RAT_UM + (v_rat / 100)
            if fator_mes <= 0:
                raise criar_erro("E_FATOR", "Variacao mensal produz fator nao positivo.", campo=f"/variacoesPct[{i}]")
            fator_acumulado *= fator_mes
    elif tem_coef:
        if "coeficienteInicial" not in entrada or "coeficienteFinal" not in entrada:
            raise criar_erro("E_SCHEMA", "Informe ambos coeficienteInicial e coeficienteFinal.")
        c_ini = rat_from_decimal(entrada["coeficienteInicial"], campo="/coeficienteInicial", permitir_negativo=False)
        c_fim = rat_from_decimal(entrada["coeficienteFinal"], campo="/coeficienteFinal", permitir_negativo=False)
        if c_ini <= 0 or c_fim <= 0:
            raise criar_erro("E_FATOR", "Coeficientes devem ser estritamente positivos.")
        fator_acumulado = c_fim / c_ini
    else:
        raise criar_erro("E_SCHEMA", "Informe variacoesPct ou par coeficienteInicial/coeficienteFinal.")

    fator_efetivo = RAT_UM if (politica_deflacao == "preservar_nominal" and fator_acumulado < RAT_UM) else fator_acumulado
    valor_exato = Fraction(principal, 1) * fator_efetivo
    valor_corrigido = arredondar_racional_para_inteiro(valor_exato, 0, arredondamento)
    correcao = valor_corrigido - principal
    return {
        "correcaoCentavos": str(correcao),
        "fatorAcumulado": rat_to_json(fator_acumulado),
        "fatorEfetivo": rat_to_json(fator_efetivo),
        "principalOriginalCentavos": str(principal),
        "valorCorrigidoCentavos": str(valor_corrigido),
        "valorExatoCentavos": rat_to_json(valor_exato),
    }


def calcular_selic_unica(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_selic_unica deve ser objeto.")
    allowed = {"principalCentavos", "parcelas", "arredondamento"}
    for k in entrada:
        if k not in allowed:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_selic_unica.", campo=f"/{k}")
    principal = validar_centavos_str(entrada.get("principalCentavos"), "/principalCentavos")
    arredondamento = _obter_campo_opcional(entrada, "arredondamento", "ROUND_HALF_EVEN")
    if not isinstance(arredondamento, str) or arredondamento not in MODOS_ARREDONDAMENTO:
        raise criar_erro("E_ROUNDING_MODE", "Modo de arredondamento invalido.", campo="/arredondamento")
    parcelas = entrada.get("parcelas")
    if not isinstance(parcelas, list):
        raise criar_erro("E_SCHEMA", "parcelas deve ser lista.", campo="/parcelas")

    dias_acum_comp: dict[str, int] = {}
    soma_unitaria = RAT_ZERO
    for i, p in enumerate(parcelas):
        if not isinstance(p, dict):
            raise criar_erro("E_SCHEMA", "Parcela Selic deve ser objeto.", campo=f"/parcelas[{i}]")
        for k in p:
            if k not in ("competencia", "taxaMensalPct", "dias"):
                raise criar_erro("E_SCHEMA", "Campo nao reconhecido na parcela Selic.", campo=f"/parcelas[{i}]/{k}")
        _, _, dias_mes = parse_competencia(p.get("competencia"), f"/parcelas[{i}]/competencia")
        comp = str(p["competencia"])
        taxa_pct = rat_from_decimal(p.get("taxaMensalPct"), campo=f"/parcelas[{i}]/taxaMensalPct", permitir_negativo=False)
        dias_raw = p["dias"] if "dias" in p else str(dias_mes)
        dias = validar_inteiro_str(dias_raw, campo=f"/parcelas[{i}]/dias", permitir_negativo=False)
        total_comp = dias_acum_comp.get(comp, 0) + dias
        if total_comp > dias_mes:
            raise criar_erro("E_PERIODO", "Soma de dias excede os dias da competencia.", campo=f"/parcelas[{i}]/dias", competencia=comp)
        dias_acum_comp[comp] = total_comp
        soma_unitaria += (taxa_pct / 100) * Fraction(dias, dias_mes)

    p_rat = Fraction(principal, 1)
    encargos_exatos = p_rat * soma_unitaria
    total_exato = p_rat + encargos_exatos
    total_centavos = arredondar_racional_para_inteiro(total_exato, 0, arredondamento)
    return {
        "encargosSelicCentavos": str(total_centavos - principal),
        "principalOriginalCentavos": str(principal),
        "taxaAcumuladaUnitaria": rat_to_json(soma_unitaria),
        "totalCentavos": str(total_centavos),
        "totalExatoCentavos": rat_to_json(total_exato),
    }


def imputar_pagamento(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de imputar_pagamento deve ser objeto.")
    allowed = {"principalCentavos", "jurosVencidosCentavos", "pagamentoCentavos", "modo", "fundamento", "alocacao"}
    for k in entrada:
        if k not in allowed:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em imputar_pagamento.", campo=f"/{k}")
    principal = validar_centavos_str(entrada.get("principalCentavos"), "/principalCentavos")
    juros = validar_centavos_str(entrada.get("jurosVencidosCentavos"), "/jurosVencidosCentavos")
    pagamento = validar_centavos_str(entrada.get("pagamentoCentavos"), "/pagamentoCentavos")
    modo = _obter_campo_opcional(entrada, "modo", "art_354")
    if not isinstance(modo, str) or modo not in MODOS_IMPUTACAO:
        raise criar_erro("E_IMPUTACAO", "Modo de imputacao invalido.", campo="/modo")
    if modo != "art_354" and not eh_texto_nao_vazio(entrada.get("fundamento")):
        raise criar_erro("E_IMPUTACAO", "Modos de imputacao distintos do art. 354 CC exigem fundamento explicito.", campo="/fundamento")

    if modo == "art_354":
        juros_pagos = min(pagamento, juros)
        capital_pago = min(pagamento - juros_pagos, principal)
    elif modo in ("capital_primeiro_por_estipulacao", "capital_primeiro_por_quitacao"):
        capital_pago = min(pagamento, principal)
        juros_pagos = min(pagamento - capital_pago, juros)
    else:
        aloc = entrada.get("alocacao")
        if not isinstance(aloc, dict):
            raise criar_erro("E_IMPUTACAO", "alocacao_explicita exige objeto alocacao.", campo="/alocacao")
        for k in aloc:
            if k not in ("jurosCentavos", "capitalCentavos"):
                raise criar_erro("E_SCHEMA", "Campo nao reconhecido em alocacao.", campo=f"/alocacao/{k}")
        juros_pagos = validar_centavos_str(aloc.get("jurosCentavos"), "/alocacao/jurosCentavos")
        capital_pago = validar_centavos_str(aloc.get("capitalCentavos"), "/alocacao/capitalCentavos")
        if juros_pagos > juros or capital_pago > principal or juros_pagos + capital_pago > pagamento:
            raise criar_erro("E_IMPUTACAO", "Alocacao explicita excede saldo devido ou valor pago.", campo="/alocacao")

    excedente = pagamento - juros_pagos - capital_pago
    return {
        "capitalPagoCentavos": str(capital_pago),
        "excedenteCentavos": str(excedente),
        "jurosPagosCentavos": str(juros_pagos),
        "jurosRestantesCentavos": str(juros - juros_pagos),
        "principalRestanteCentavos": str(principal - capital_pago),
    }


def calcular_art523(entrada: object) -> dict[str, object]:
    if not isinstance(entrada, dict):
        raise criar_erro("E_SCHEMA", "Entrada de calcular_art523 deve ser objeto.")
    allowed = {"saldoExigivelCentavos", "custasElegiveisCentavos", "incidenciaConfirmada", "arredondamento"}
    for k in entrada:
        if k not in allowed:
            raise criar_erro("E_SCHEMA", "Campo nao reconhecido em calcular_art523.", campo=f"/{k}")
    if entrada.get("incidenciaConfirmada") is not True:
        raise criar_erro("E_ART523_PRAZO", "Incidencia do art. 523 par. 1o CPC exige incidenciaConfirmada=true.", campo="/incidenciaConfirmada")
    saldo = validar_centavos_str(entrada.get("saldoExigivelCentavos"), "/saldoExigivelCentavos")
    custas_raw = _obter_campo_opcional(entrada, "custasElegiveisCentavos", "0")
    custas = validar_centavos_str(custas_raw, "/custasElegiveisCentavos")
    arredondamento = _obter_campo_opcional(entrada, "arredondamento", "ROUND_HALF_EVEN")
    if not isinstance(arredondamento, str) or arredondamento not in MODOS_ARREDONDAMENTO:
        raise criar_erro("E_ROUNDING_MODE", "Modo de arredondamento invalido.", campo="/arredondamento")

    base = saldo + custas
    multa = arredondar_razao(base * 10, 100, arredondamento)
    honorarios = arredondar_razao(base * 10, 100, arredondamento)
    return {
        "baseCentavos": str(base),
        "honorariosCentavos": str(honorarios),
        "multaCentavos": str(multa),
        "totalCentavos": str(base + multa + honorarios),
    }


def validar_entrada(entrada: object) -> dict[str, object]:
    ent = _verificar_objeto_estreito(entrada, _ENTRADA_KEYS, "")
    for req_key in _ENTRADA_REQUIRED_KEYS:
        if req_key not in ent:
            raise criar_erro("E_SCHEMA", f"Campo obrigatorio ausente: {req_key}.", campo=f"/{req_key}")
    if ent["schemaVersao"] != SCHEMA_VERSAO:
        raise criar_erro("E_SCHEMA", "schemaVersao suportada e 1.0.0.", campo="/schemaVersao")
    if ent["moeda"] != "BRL":
        raise criar_erro("E_SCHEMA", "moeda suportada e BRL.", campo="/moeda")
    validar_centavos_str(ent["principalCentavos"], "/principalCentavos")
    ord_base = data_para_ordinal(ent["dataBase"], "/dataBase")
    ord_fim = data_para_ordinal(ent["dataFinal"], "/dataFinal")
    if ord_fim < ord_base:
        raise criar_erro("E_PERIODO", "dataFinal nao pode ser anterior a dataBase.", campo="/dataFinal")
    if ent["primeiroDiaJuros"] is not None:
        parse_data_iso(ent["primeiroDiaJuros"], "/primeiroDiaJuros")
    if ent["primeiroDiaCorrecao"] is not None:
        parse_data_iso(ent["primeiroDiaCorrecao"], "/primeiroDiaCorrecao")
    if "corteInformacional" in ent and ent["corteInformacional"] is not None:
        parse_data_iso(ent["corteInformacional"], "/corteInformacional")
    if ent["convencaoDias"] not in CONVENCOES_DIAS:
        raise criar_erro("E_SCHEMA", "convencaoDias invalida.", campo="/convencaoDias")

    reg_pre = ent["regimePre"]
    if reg_pre is not None:
        rp = _verificar_objeto_estreito(reg_pre, _REGIME_PRE_KEYS, "/regimePre")
        if rp.get("modo") not in REGIMES_PRE:
            raise criar_erro("E_TRANSICAO", "Modo de regimePre invalido.", campo="/regimePre/modo")
        if not eh_texto_nao_vazio(rp.get("fundamento")):
            raise criar_erro("E_TRANSICAO", "regimePre exige fundamento explicito.", campo="/regimePre/fundamento")
        serie_corr = rp.get("serieCorrecao")
        serie_jur = rp.get("serieJuros")
        taxa_mensal = rp.get("taxaMensalPct")
        pol_selic_excl = rp.get("politicaSelicExclusivaJuros")

        if serie_jur == "BCB_TL":
            raise criar_erro("E_TL_ANTERIOR", "Taxa Legal oficial do BCB nao pode ser usada em regimePre.", campo="/regimePre/serieJuros")
        if serie_corr is not None:
            if serie_corr not in SERIES_CONHECIDAS:
                raise criar_erro("E_SCHEMA", "serieCorrecao desconhecida em regimePre.", campo="/regimePre/serieCorrecao")
            if serie_corr not in SERIES_CORRECAO_PERMITIDAS:
                raise criar_erro("E_TRANSICAO", f"Serie {serie_corr} nao pode ser utilizada como correcao monetaria.", campo="/regimePre/serieCorrecao")
        if serie_jur is not None and serie_jur not in SERIES_CONHECIDAS:
            raise criar_erro("E_SCHEMA", "serieJuros desconhecida em regimePre.", campo="/regimePre/serieJuros")
        if taxa_mensal is not None:
            parse_decimal_para_escala(taxa_mensal, campo="/regimePre/taxaMensalPct", permitir_negativo=False)
        if pol_selic_excl is not None and pol_selic_excl not in POLITICAS_SELIC_EXCLUSIVA_JUROS:
            raise criar_erro("E_SCHEMA", "politicaSelicExclusivaJuros invalida.", campo="/regimePre/politicaSelicExclusivaJuros")
        if rp["modo"] == "selic_tema_1368":
            if serie_corr is not None:
                raise criar_erro("E_SELIC_CUMULADA", "Vedada cumular correcao monetaria com Selic unica no periodo anterior.", campo="/regimePre/serieCorrecao")
            if taxa_mensal is not None:
                raise criar_erro("E_SELIC_CUMULADA", "Vedada cumular taxa de juros mensal com Selic unica no periodo anterior.", campo="/regimePre/taxaMensalPct")
            if serie_jur is not None and serie_jur != "BCB_SELIC_4390":
                raise criar_erro("E_TRANSICAO", "Regime selic_tema_1368 aceita apenas BCB_SELIC_4390 como serieJuros.", campo="/regimePre/serieJuros")
            acum = rp.get("acumulacaoSelic") if rp.get("acumulacaoSelic") is not None else "selic_soma_simples"
            if acum not in ACUMULACOES_SELIC:
                raise criar_erro("E_SCHEMA", "acumulacaoSelic invalida.", campo="/regimePre/acumulacaoSelic")
        elif rp["modo"] == "historico_1pct":
            if taxa_mensal is not None and rat_from_decimal(taxa_mensal, permitir_negativo=False) != RAT_UM:
                raise criar_erro("E_TRANSICAO", "Modo historico_1pct exige taxaMensalPct igual a 1% a.m. ou nula.", campo="/regimePre/taxaMensalPct")
        elif rp["modo"] == "somente_correcao":
            if serie_corr is None:
                raise criar_erro("E_TRANSICAO", "Modo somente_correcao exige serieCorrecao explicita.", campo="/regimePre/serieCorrecao")
        elif rp["modo"] in ("juros_contratual_ou_titulo", "somente_juros_liquidos"):
            if taxa_mensal is None and serie_jur is None:
                raise criar_erro("E_TRANSICAO", f"Modo {rp['modo']} exige taxaMensalPct ou serieJuros.", campo="/regimePre")

    reg_pos = ent["regimePos"]
    if reg_pos is not None:
        rpos = _verificar_objeto_estreito(reg_pos, _REGIME_POS_KEYS, "/regimePos")
        if rpos.get("modo") not in REGIMES_POS:
            raise criar_erro("E_TRANSICAO", "Modo de regimePos invalido.", campo="/regimePos/modo")
        if rpos.get("capitalizarTaxaLegal") is True:
            raise criar_erro("E_CAPITALIZACAO_TL", "Vedada capitalizacao composta da Taxa Legal (art. 6o Res. CMN 5.171/2024).", campo="/regimePos/capitalizarTaxaLegal")
        if not eh_texto_nao_vazio(rpos.get("fundamento")):
            raise criar_erro("E_TRANSICAO", "regimePos exige fundamento explicito.", campo="/regimePos/fundamento")
        serie_corr = rpos.get("serieCorrecao")
        serie_jur = rpos.get("serieJuros")
        taxa_mensal = rpos.get("taxaMensalPct")

        if serie_corr is not None:
            if serie_corr not in SERIES_CONHECIDAS:
                raise criar_erro("E_SCHEMA", "serieCorrecao desconhecida em regimePos.", campo="/regimePos/serieCorrecao")
            if serie_corr not in SERIES_CORRECAO_PERMITIDAS:
                raise criar_erro("E_TRANSICAO", f"Serie {serie_corr} nao pode ser utilizada como correcao monetaria.", campo="/regimePos/serieCorrecao")
        if serie_jur is not None and serie_jur not in SERIES_CONHECIDAS:
            raise criar_erro("E_SCHEMA", "serieJuros desconhecida em regimePos.", campo="/regimePos/serieJuros")
        if taxa_mensal is not None:
            parse_decimal_para_escala(taxa_mensal, campo="/regimePos/taxaMensalPct", permitir_negativo=False)
        if rpos["modo"] in ("lei_14905", "somente_taxa_legal"):
            if serie_jur is not None and serie_jur not in ("BCB_TL", "SIMULADA"):
                raise criar_erro("E_TRANSICAO", f"Modo {rpos['modo']} aceita apenas BCB_TL ou SIMULADA como serieJuros.", campo="/regimePos/serieJuros")
        elif rpos["modo"] == "somente_correcao":
            if serie_corr is None:
                raise criar_erro("E_TRANSICAO", "Modo somente_correcao exige serieCorrecao explicita.", campo="/regimePos/serieCorrecao")
        elif rpos["modo"] == "juros_contratual_ou_titulo":
            if taxa_mensal is None and serie_jur is None:
                raise criar_erro("E_TRANSICAO", "Modo juros_contratual_ou_titulo exige taxaMensalPct ou serieJuros.", campo="/regimePos")

    pol = _verificar_objeto_estreito(ent["politicas"], _POLITICAS_KEYS, "/politicas")
    if pol.get("arredondamentoMonetario") not in MODOS_ARREDONDAMENTO:
        raise criar_erro("E_ROUNDING_MODE", "arredondamentoMonetario invalido.", campo="/politicas/arredondamentoMonetario")
    if pol.get("precisaoProRata") not in PRECISAO_PRO_RATA:
        raise criar_erro("E_SCHEMA", "precisaoProRata invalida.", campo="/politicas/precisaoProRata")
    if pol.get("correcaoParcial") not in POLITICAS_CORRECAO_PARCIAL:
        raise criar_erro("E_SCHEMA", "correcaoParcial invalida.", campo="/politicas/correcaoParcial")
    if pol.get("deflacao") not in POLITICAS_DEFLACAO:
        raise criar_erro("E_SCHEMA", "deflacao invalida.", campo="/politicas/deflacao")
    if pol.get("indiceAusente") not in POLITICAS_INDICE_AUSENTE:
        raise criar_erro("E_SCHEMA", "indiceAusente invalida.", campo="/politicas/indiceAusente")
    if pol.get("transicaoSaldo") not in POLITICAS_TRANSICAO_SALDO:
        raise criar_erro("E_SCHEMA", "transicaoSaldo invalida.", campo="/politicas/transicaoSaldo")
    if pol.get("imputacaoPadrao") not in ("art_354", "alocacao_explicita"):
        raise criar_erro("E_IMPUTACAO", "imputacaoPadrao invalida.", campo="/politicas/imputacaoPadrao")

    pagamentos = ent["pagamentos"]
    if not isinstance(pagamentos, list):
        raise criar_erro("E_SCHEMA", "pagamentos deve ser lista.", campo="/pagamentos")
    seen_ids: set[str] = set()
    for i, item in enumerate(pagamentos):
        base = f"/pagamentos[{i}]"
        p = _verificar_objeto_estreito(item, _PAGAMENTO_KEYS, base)
        pid = p.get("id")
        if not eh_texto_nao_vazio(pid):
            raise criar_erro("E_SCHEMA", "Pagamento exige id nao vazio.", campo=f"{base}/id")
        assert isinstance(pid, str)
        if pid == "art523":
            raise criar_erro("E_SCHEMA", "Identificador art523 e reservado ao evento legal do art. 523 CPC.", campo=f"{base}/id")
        if pid in seen_ids:
            raise criar_erro("E_PAGAMENTO_DUPLICADO", "Identificador de pagamento duplicado.", campo=f"{base}/id")
        seen_ids.add(pid)
        ord_p = data_para_ordinal(p.get("data"), f"{base}/data")
        if ord_p < ord_base or ord_p > ord_fim:
            raise criar_erro("E_PERIODO", "Data de pagamento fora do intervalo [dataBase, dataFinal].", campo=f"{base}/data")
        validar_inteiro_str(p.get("sequencia"), campo=f"{base}/sequencia", permitir_negativo=False)
        validar_centavos_str(p.get("valorCentavos"), f"{base}/valorCentavos")
        if p.get("natureza") not in NATUREZAS_PAGAMENTO:
            raise criar_erro("E_SCHEMA", "Natureza de pagamento invalida.", campo=f"{base}/natureza")
        imp = p.get("imputacao")
        if imp is not None and imp not in MODOS_IMPUTACAO:
            raise criar_erro("E_IMPUTACAO", "Modo de imputacao do pagamento invalido.", campo=f"{base}/imputacao")
        modo_efetivo = imp if imp is not None else pol["imputacaoPadrao"]
        if imp is not None and imp != "art_354" and not eh_texto_nao_vazio(p.get("fundamento")):
            raise criar_erro("E_IMPUTACAO", "Imputacao excepcional no pagamento exige fundamento.", campo=f"{base}/fundamento")
        aloc_ev = p.get("alocacao")
        if p.get("natureza") != "deposito_garantia" and modo_efetivo == "alocacao_explicita":
            if not isinstance(aloc_ev, dict):
                raise criar_erro("E_IMPUTACAO", "alocacao_explicita exige objeto alocacao no pagamento.", campo=f"{base}/alocacao")
            aloc_checked = _verificar_objeto_estreito(aloc_ev, _ALOCACAO_EVENTO_KEYS, f"{base}/alocacao")
            for rk, rv in aloc_checked.items():
                validar_centavos_str(rv, f"{base}/alocacao/{rk}")
        elif aloc_ev is not None:
            aloc_checked = _verificar_objeto_estreito(aloc_ev, _ALOCACAO_EVENTO_KEYS, f"{base}/alocacao")
            for rk, rv in aloc_checked.items():
                validar_centavos_str(rv, f"{base}/alocacao/{rk}")

    art523 = ent["art523"]
    if art523 is not None:
        a5 = _verificar_objeto_estreito(art523, _ART523_KEYS, "/art523")
        if not isinstance(a5.get("aplicar"), bool):
            raise criar_erro("E_SCHEMA", "art523.aplicar deve ser booleano.", campo="/art523/aplicar")
        if a5["aplicar"]:
            if a5.get("prazoConfirmado") is not True or a5.get("incidenciaConfirmada") is not True:
                raise criar_erro("E_ART523_PRAZO", "art. 523 exige prazoConfirmado=true e incidenciaConfirmada=true.", campo="/art523")
            ord_lim = data_para_ordinal(a5.get("dataLimitePagamento"), "/art523/dataLimitePagamento")
            if ord_lim < ord_base or ord_lim > ord_fim:
                raise criar_erro("E_PERIODO", "dataLimitePagamento fora do intervalo [dataBase, dataFinal].", campo="/art523/dataLimitePagamento")
            validar_centavos_str(a5.get("custasElegiveisCentavos"), "/art523/custasElegiveisCentavos")

    cat_ref = _verificar_objeto_estreito(ent["catalogo"], _REF_CATALOGO_KEYS, "/catalogo")
    if not eh_texto_nao_vazio(cat_ref.get("id")):
        raise criar_erro("E_SCHEMA", "Referencia de catalogo exige id.", campo="/catalogo/id")
    if not eh_texto_nao_vazio(cat_ref.get("versao")):
        raise criar_erro("E_SCHEMA", "Referencia de catalogo exige versao.", campo="/catalogo/versao")
    if not isinstance(cat_ref.get("sha256"), str) or not _SHA256_RE.match(cat_ref["sha256"]):
        raise criar_erro("E_HASH", "Referencia de catalogo exige sha256 hexadecimal de 64 caracteres.", campo="/catalogo/sha256")
    return {"valido": True}


def _resolver_taxa_mensal(
    mapa: dict[tuple[str, str], dict[str, object]],
    serie: str,
    comp: str,
    corte_informacional: str | None,
    politicas: dict[str, object],
) -> tuple[bool, dict[str, object] | None, bool]:
    permitir_parcial = politicas["indiceAusente"] == "ate_ultima_publicacao"
    reg = buscar_registro_catalogo(
        mapa,
        serie,
        comp,
        corte_informacional=corte_informacional,
        permitir_parcial_no_corte=permitir_parcial,
    )
    if reg is not None:
        return True, reg, False
    if politicas["indiceAusente"] == "simulacao_regulamentar" and serie == "BCB_TL":
        reg_fs = buscar_registro_catalogo(mapa, "BCB_FATOR_SELIC", comp, corte_informacional=corte_informacional)
        reg_fi = buscar_registro_catalogo(mapa, "BCB_FATOR_IPCA15", comp, corte_informacional=corte_informacional)
        if reg_fs is not None and reg_fi is not None:
            calc = calcular_taxa_legal_mensal({"fatorSelic": reg_fs["fatorSelic"], "fatorIpca15": reg_fi["fatorIpca15"]})
            return (
                True,
                {
                    "serie": "BCB_TL",
                    "mes": comp,
                    "fonte": f"SIM_REG:{reg_fs['fonte']}+{reg_fi['fonte']}",
                    "tlPct": calc["tlPct"],
                },
                True,
            )
    if politicas["indiceAusente"] == "ate_ultima_publicacao":
        return False, None, False
    raise criar_erro("E_INDICE_AUSENTE", f"Serie {serie} ausente para a competencia {comp}.", campo="/catalogo/linhas", competencia=comp)


def _fator_correcao_segmento(
    seg: dict[str, object],
    mapa: dict[tuple[str, str], dict[str, object]],
    serie_correcao: str | None,
    corte_informacional: str | None,
    politicas: dict[str, object],
    ultima_comp_coef: str | None,
) -> tuple[Fraction, list[str], bool, str | None]:
    if not serie_correcao:
        return RAT_UM, [], False, ultima_comp_coef
    comp = str(seg["competencia"])
    fim_dia_mes = int(seg["fimDiaMes"])
    ini_dia_mes = int(seg["inicioDiaMes"])
    dias_mes = int(str(seg["diasMes"]))

    if politicas["correcaoParcial"] == "competencias_fechadas":
        if fim_dia_mes != dias_mes:
            return RAT_UM, [], False, ultima_comp_coef
        ok, reg, _ = _resolver_taxa_mensal(mapa, serie_correcao, comp, corte_informacional, politicas)
        if not ok or reg is None:
            return RAT_UM, [], True, ultima_comp_coef
        if reg.get("variacaoPct") is None:
            raise criar_erro("E_SCHEMA", f"Serie {serie_correcao} exige variacaoPct para correcao monetaria.", competencia=comp)
        var_rat = rat_from_decimal(reg["variacaoPct"], permitir_negativo=True)
        fator = RAT_UM + (var_rat / 100)
        if fator <= 0:
            raise criar_erro("E_FATOR", "Variacao mensal produz fator de correcao nao positivo.", competencia=comp)
        return fator, [str(reg["fonte"])], False, ultima_comp_coef

    if politicas["correcaoParcial"] == "linear_dias_corridos":
        ok, reg, _ = _resolver_taxa_mensal(mapa, serie_correcao, comp, corte_informacional, politicas)
        if not ok or reg is None:
            return RAT_UM, [], True, ultima_comp_coef
        if reg.get("variacaoPct") is None:
            raise criar_erro("E_SCHEMA", f"Serie {serie_correcao} exige variacaoPct para correcao linear.", competencia=comp)
        var_rat = rat_from_decimal(reg["variacaoPct"], permitir_negativo=True)
        i_unit = var_rat / 100
        a = ini_dia_mes - 1
        b = fim_dia_mes
        f_a = RAT_UM + i_unit * Fraction(a, dias_mes)
        f_b = RAT_UM + i_unit * Fraction(b, dias_mes)
        if f_a <= 0 or f_b <= 0:
            raise criar_erro("E_FATOR", "Variacao linear produz fator intermediario nao positivo.", competencia=comp)
        return f_b / f_a, [str(reg["fonte"])], False, ultima_comp_coef

    # tabela_coeficientes (metodologia oficial Tabela Pratica TJSP)
    comp_base = ultima_comp_coef if ultima_comp_coef is not None else comp
    if comp == comp_base:
        return RAT_UM, [], False, comp_base
    ok_a, reg_a, _ = _resolver_taxa_mensal(mapa, serie_correcao, comp, corte_informacional, politicas)
    if not ok_a or reg_a is None:
        return RAT_UM, [], True, ultima_comp_coef
    ok_p, reg_p, _ = _resolver_taxa_mensal(mapa, serie_correcao, comp_base, corte_informacional, politicas)
    if not ok_p or reg_p is None:
        return RAT_UM, [], True, ultima_comp_coef
    c_atual = rat_from_decimal(reg_a.get("coeficiente"), permitir_negativo=False)
    c_ant = rat_from_decimal(reg_p.get("coeficiente"), permitir_negativo=False)
    if c_atual <= 0 or c_ant <= 0:
        raise criar_erro("E_FATOR", "Coeficientes de tabela pratica devem ser estritamente positivos.", competencia=comp)
    return c_atual / c_ant, [str(reg_p["fonte"]), str(reg_a["fonte"])], False, comp


def calcular_atualizacao(entrada: object, catalogo: object) -> dict[str, object]:
    validar_entrada(entrada)
    assert isinstance(entrada, dict)
    cat_ref = entrada["catalogo"]
    assert isinstance(cat_ref, dict)
    cat_meta = validar_catalogo(catalogo, sha256_esperado=str(cat_ref["sha256"]))
    assert isinstance(catalogo, dict)
    if cat_meta["id"] != cat_ref["id"] or cat_meta["versao"] != cat_ref["versao"]:
        raise criar_erro("E_HASH", "Identificador ou versao do catalogo diverge da referencia na entrada.", campo="/catalogo")

    entrada_sha256 = sha256_canonico(entrada)
    mapa = indexar_catalogo(catalogo)
    corte_info = entrada.get("corteInformacional")
    corte_informacional = str(corte_info) if isinstance(corte_info, str) else None
    politicas = entrada["politicas"]
    assert isinstance(politicas, dict)
    modo_arred = str(politicas["arredondamentoMonetario"])
    avisos: list[dict[str, str]] = []

    reg_pre = entrada["regimePre"]
    if isinstance(reg_pre, dict) and reg_pre.get("modo") == "historico_1pct":
        avisos.append(
            {
                "codigo": "A_REGIME_HISTORICO_1PCT",
                "mensagem": "Modo historico de 1% a.m. diverge do perfil jurisprudencial geral do Tema 1.368 do STJ (Selic).",
            }
        )

    pagamentos = entrada["pagamentos"]
    assert isinstance(pagamentos, list)
    art523 = entrada["art523"]

    datas_corte_extras: list[str] = [str(p["data"]) for p in pagamentos if p["natureza"] != "deposito_garantia"]
    if isinstance(art523, dict) and art523.get("aplicar") is True:
        datas_corte_extras.append(str(art523["dataLimitePagamento"]))

    segs_brutos = segmentar_periodo(
        data_base=str(entrada["dataBase"]),
        data_final=str(entrada["dataFinal"]),
        convencao_dias=str(entrada["convencaoDias"]),
        primeiro_dia_correcao=entrada["primeiroDiaCorrecao"],
        primeiro_dia_juros=entrada["primeiroDiaJuros"],
        datas_corte_extras=datas_corte_extras,
    )

    eventos_por_data: dict[str, list[dict[str, object]]] = {}

    def adicionar_evento(data_str: str, ev: dict[str, object]) -> None:
        eventos_por_data.setdefault(data_str, []).append(ev)

    if isinstance(art523, dict) and art523.get("aplicar") is True:
        custas_ini = validar_centavos_str(art523["custasElegiveisCentavos"])
        data_lim = str(art523["dataLimitePagamento"])
        if custas_ini > 0:
            adicionar_evento(
                data_lim,
                {
                    "data": data_lim,
                    "prioridade": 0,
                    "sequencia": 0,
                    "id": "__custas_art523__",
                    "tipo": "custas_art523",
                    "dados": {"custasBig": custas_ini},
                },
            )
        adicionar_evento(
            data_lim,
            {
                "data": data_lim,
                "prioridade": 2,
                "sequencia": 0,
                "id": "art523",
                "tipo": "art523",
                "dados": art523,
            },
        )

    for p in pagamentos:
        adicionar_evento(
            str(p["data"]),
            {
                "data": str(p["data"]),
                "prioridade": 1,
                "sequencia": int(str(p["sequencia"])),
                "id": str(p["id"]),
                "tipo": "pagamento",
                "dados": p,
            },
        )

    for lista in eventos_por_data.values():
        lista.sort(key=lambda ev: (int(ev["prioridade"]), int(ev["sequencia"]), str(ev["id"])))

    datas_eventos_ordenadas = sorted(eventos_por_data.keys())

    principal_original = validar_centavos_str(entrada["principalCentavos"], "/principalCentavos")
    N = Fraction(principal_original, 1)
    P = Fraction(principal_original, 1)
    J = RAT_ZERO
    U = RAT_ZERO
    F = RAT_ZERO
    H = RAT_ZERO
    C = RAT_ZERO
    X = RAT_ZERO

    pagamentos_totais = 0
    capital_amortizado = RAT_ZERO
    juros_pagos = RAT_ZERO
    encargos_selic_pagos = RAT_ZERO
    custas_pagas = RAT_ZERO
    multa_paga = RAT_ZERO
    honorarios_pagos = RAT_ZERO
    art523_aplicado = False
    quitado_por_pagamento = False

    def principal_exigivel_atual(p_val: Fraction, n_val: Fraction) -> Fraction:
        return n_val if (politicas["deflacao"] == "preservar_nominal" and p_val < n_val) else p_val

    ultima_comp_coef: str | None = None
    if entrada["primeiroDiaCorrecao"] is not None:
        c_base = str(entrada["dataBase"])[:7]
        c_corr = str(entrada["primeiroDiaCorrecao"])[:7]
        ultima_comp_coef = c_corr if c_corr > c_base else c_base

    segmentos_saida: list[dict[str, object]] = []
    eventos_saida: list[dict[str, object]] = []
    estado = "completo"
    data_final_calculada = str(entrada["dataBase"])
    data_final_encargos = str(entrada["dataBase"])
    datas_processadas: set[str] = set()

    def processar_eventos_da_data(data_str: str) -> None:
        nonlocal N, P, J, U, F, H, C, X
        nonlocal pagamentos_totais, capital_amortizado, juros_pagos
        nonlocal encargos_selic_pagos, custas_pagas, multa_paga, honorarios_pagos
        nonlocal art523_aplicado, quitado_por_pagamento
        if data_str in datas_processadas:
            return
        datas_processadas.add(data_str)
        lista = eventos_por_data.get(data_str)
        if not lista:
            return
        for ev in lista:
            if ev["tipo"] == "custas_art523":
                dados_c = ev["dados"]
                assert isinstance(dados_c, dict)
                C += Fraction(int(dados_c["custasBig"]), 1)
            elif ev["tipo"] == "pagamento":
                p = ev["dados"]
                assert isinstance(p, dict)
                val_int = validar_centavos_str(p["valorCentavos"])
                if p["natureza"] == "deposito_garantia":
                    eventos_saida.append(
                        {
                            "capitalPagoCentavos": "0",
                            "custasPagasCentavos": "0",
                            "data": p["data"],
                            "encargosSelicPagosCentavos": "0",
                            "excedenteCentavos": "0",
                            "honorariosPagosCentavos": "0",
                            "id": p["id"],
                            "jurosPagosCentavos": "0",
                            "multaPagaCentavos": "0",
                            "natureza": p["natureza"],
                            "tipo": "deposito_garantia_informativo",
                            "valorCentavos": str(val_int),
                        }
                    )
                    avisos.append(
                        {
                            "codigo": "A_DEPOSITO_GARANTIA",
                            "mensagem": f"Deposito em garantia ({p['id']}) mantido apenas como informativo (STJ Tema 677).",
                        }
                    )
                    continue
                pagamentos_totais += val_int
                val_rat = Fraction(val_int, 1)
                imp = p.get("imputacao")
                modo_imp = imp if imp is not None else politicas["imputacaoPadrao"]
                p_exig = principal_exigivel_atual(P, N)
                v_j = RAT_ZERO
                v_u = RAT_ZERO
                v_p = RAT_ZERO
                v_c = RAT_ZERO
                v_f = RAT_ZERO
                v_h = RAT_ZERO

                if modo_imp == "art_354":
                    rem = val_rat
                    v_j = min(rem, J); rem -= v_j
                    v_u = min(rem, U); rem -= v_u
                    v_p = min(rem, p_exig); rem -= v_p
                    v_c = min(rem, C); rem -= v_c
                    v_f = min(rem, F); rem -= v_f
                    v_h = min(rem, H)
                    ordem_rec = [
                        ("juros", v_j),
                        ("selic", v_u),
                        ("capital", v_p),
                        ("custas", v_c),
                        ("multa", v_f),
                        ("honorarios", v_h),
                    ]
                elif modo_imp in ("capital_primeiro_por_estipulacao", "capital_primeiro_por_quitacao"):
                    rem = val_rat
                    v_p = min(rem, p_exig); rem -= v_p
                    v_j = min(rem, J); rem -= v_j
                    v_u = min(rem, U); rem -= v_u
                    v_c = min(rem, C); rem -= v_c
                    v_f = min(rem, F); rem -= v_f
                    v_h = min(rem, H)
                    ordem_rec = [
                        ("capital", v_p),
                        ("juros", v_j),
                        ("selic", v_u),
                        ("custas", v_c),
                        ("multa", v_f),
                        ("honorarios", v_h),
                    ]
                else:
                    aloc = p.get("alocacao")
                    if not isinstance(aloc, dict):
                        raise criar_erro("E_IMPUTACAO", "alocacao_explicita exige objeto alocacao no pagamento.", campo="/pagamentos")
                    v_p = Fraction(validar_centavos_str(aloc.get("capitalCentavos", "0")), 1)
                    v_j = Fraction(validar_centavos_str(aloc.get("jurosCentavos", "0")), 1)
                    v_u = Fraction(validar_centavos_str(aloc.get("encargosSelicCentavos", "0")), 1)
                    v_c = Fraction(validar_centavos_str(aloc.get("custasCentavos", "0")), 1)
                    v_f = Fraction(validar_centavos_str(aloc.get("multaCentavos", "0")), 1)
                    v_h = Fraction(validar_centavos_str(aloc.get("honorariosCentavos", "0")), 1)
                    soma_aloc = v_p + v_j + v_u + v_c + v_f + v_h
                    if v_p > p_exig or v_j > J or v_u > U or v_c > C or v_f > F or v_h > H or soma_aloc > val_rat:
                        raise criar_erro("E_IMPUTACAO", "Alocacao explicita excede saldo exigivel da rubrica ou valor pago.", campo="/pagamentos")
                    ordem_rec = [
                        ("juros", v_j),
                        ("selic", v_u),
                        ("capital", v_p),
                        ("custas", v_c),
                        ("multa", v_f),
                        ("honorarios", v_h),
                    ]

                pago_alocado = v_j + v_u + v_p + v_c + v_f + v_h
                exc = val_rat - pago_alocado

                if p_exig > 0 and v_p > 0:
                    frac_rest = max(RAT_ZERO, RAT_UM - (v_p / p_exig))
                    N = N * frac_rest
                    P = P * frac_rest
                J -= v_j
                U -= v_u
                C -= v_c
                F -= v_f
                H -= v_h
                X += exc

                juros_pagos += v_j
                encargos_selic_pagos += v_u
                capital_amortizado += v_p
                custas_pagas += v_c
                multa_paga += v_f
                honorarios_pagos += v_h

                if P == 0 and N == 0 and J == 0 and U == 0 and C == 0 and F == 0 and H == 0:
                    quitado_por_pagamento = True

                rec = _reconciliar_rubricas_centavos(val_int, [*ordem_rec, ("excedente", exc)])
                eventos_saida.append(
                    {
                        "capitalPagoCentavos": rec["capital"],
                        "custasPagasCentavos": rec["custas"],
                        "data": p["data"],
                        "encargosSelicPagosCentavos": rec["selic"],
                        "excedenteCentavos": rec["excedente"],
                        "honorariosPagosCentavos": rec["honorarios"],
                        "id": p["id"],
                        "jurosPagosCentavos": rec["juros"],
                        "multaPagaCentavos": rec["multa"],
                        "natureza": p["natureza"],
                        "tipo": "pagamento",
                        "valorCentavos": str(val_int),
                    }
                )
            elif ev["tipo"] == "art523":
                if art523_aplicado:
                    raise criar_erro("E_ART523_DUPLICADO", "Multa e honorarios do art. 523 CPC nao podem incidir duas vezes.")
                art523_aplicado = True
                p_efetivo = principal_exigivel_atual(P, N)
                saldo_exato = p_efetivo + J + U
                saldo_liq = arredondar_racional_para_inteiro(saldo_exato, 0, modo_arred)
                custas_rem = arredondar_racional_para_inteiro(C, 0, modo_arred)
                res523 = calcular_art523(
                    {
                        "saldoExigivelCentavos": str(saldo_liq),
                        "custasElegiveisCentavos": str(custas_rem),
                        "incidenciaConfirmada": True,
                        "arredondamento": modo_arred,
                    }
                )
                F += Fraction(int(str(res523["multaCentavos"])), 1)
                H += Fraction(int(str(res523["honorariosCentavos"])), 1)
                eventos_saida.append(
                    {
                        "baseCentavos": res523["baseCentavos"],
                        "custasCentavos": str(custas_rem),
                        "data": ev["data"],
                        "honorariosCentavos": res523["honorariosCentavos"],
                        "id": "art523",
                        "multaCentavos": res523["multaCentavos"],
                        "tipo": "art523",
                    }
                )

    def flush_eventos_ate(data_limite: str) -> None:
        for d_ev in datas_eventos_ordenadas:
            if d_ev <= data_limite and d_ev not in datas_processadas:
                processar_eventos_da_data(d_ev)

    if str(entrada["convencaoDias"]) == "excluir_inicio_incluir_fim" and str(entrada["dataBase"]) in eventos_por_data:
        processar_eventos_da_data(str(entrada["dataBase"]))

    reg_pos = entrada["regimePos"]
    for seg in segs_brutos:
        p_ini = P
        j_ini = J
        u_ini = U

        p_cand = P
        j_cand = J
        u_cand = U
        fator_corr = RAT_UM
        taxa_unit = RAT_ZERO
        juros_novos = RAT_ZERO
        fontes: list[str] = []
        regime_nome = "sem_encargos"
        nova_comp_coef = ultima_comp_coef
        seg_parcial = False
        avisos_seg: list[dict[str, str]] = []

        comp = str(seg["competencia"])
        dias_seg = int(str(seg["dias"]))
        dias_mes_seg = int(str(seg["diasMes"]))
        saldo_zero_quitado = quitado_por_pagamento and p_cand == 0 and N == 0 and j_cand == 0 and u_cand == 0

        if not bool(seg["periodoLei14905"]):
            if (bool(seg["correcaoAtiva"]) or bool(seg["jurosAtivos"])) and reg_pre is None:
                raise criar_erro(
                    "E_TRANSICAO",
                    "Periodo anterior a 2024-08-30 com encargos ativos exige regimePre explicito ou modo sem_encargos.",
                    campo="/regimePre",
                    competencia=comp,
                )
            if isinstance(reg_pre, dict) and reg_pre.get("modo") != "sem_encargos":
                regime_nome = str(reg_pre["modo"])
                if not saldo_zero_quitado:
                    if regime_nome == "selic_tema_1368":
                        acum_selic = reg_pre.get("acumulacaoSelic") if reg_pre.get("acumulacaoSelic") is not None else "selic_soma_simples"
                        if bool(seg["correcaoAtiva"]) and bool(seg["jurosAtivos"]):
                            serie_selic = str(reg_pre["serieJuros"]) if reg_pre.get("serieJuros") is not None else "BCB_SELIC_4390"
                            ok, reg_s, _ = _resolver_taxa_mensal(mapa, serie_selic, comp, corte_informacional, politicas)
                            if not ok or reg_s is None:
                                seg_parcial = True
                            else:
                                if acum_selic == "selic_coeficiente_fornecido":
                                    if reg_s.get("coeficiente") is None:
                                        raise criar_erro(
                                            "E_SCHEMA",
                                            "acumulacaoSelic=selic_coeficiente_fornecido exige coeficiente na serie BCB_SELIC_4390.",
                                            competencia=comp,
                                        )
                                    c_rat = rat_from_decimal(reg_s["coeficiente"], permitir_negativo=False)
                                    if c_rat < RAT_UM:
                                        raise criar_erro("E_FATOR", "Coeficiente Selic fornecido nao pode ser inferior a 1.", competencia=comp)
                                    taxa_unit = (c_rat - RAT_UM) * Fraction(dias_seg, dias_mes_seg)
                                else:
                                    raw_sel = reg_s.get("variacaoPct") if reg_s.get("variacaoPct") is not None else reg_s.get("taxaMensalPct")
                                    if raw_sel is None:
                                        raise criar_erro(
                                            "E_SCHEMA",
                                            "Serie BCB_SELIC_4390 exige variacaoPct ou taxaMensalPct para selic_soma_simples.",
                                            competencia=comp,
                                        )
                                    t_pct = rat_from_decimal(raw_sel, permitir_negativo=False)
                                    taxa_unit = (t_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                                base_s = principal_exigivel_atual(p_cand, N)
                                acrescimo = base_s * taxa_unit
                                u_cand += acrescimo
                                juros_novos = acrescimo
                                fontes.append(str(reg_s["fonte"]))
                        elif bool(seg["correcaoAtiva"]) and not bool(seg["jurosAtivos"]):
                            serie_corr = str(reg_pre["serieCorrecao"]) if reg_pre.get("serieCorrecao") is not None else "IBGE_IPCA"
                            fc, fnts, parc, ncc = _fator_correcao_segmento(seg, mapa, serie_corr, corte_informacional, politicas, ultima_comp_coef)
                            if parc:
                                seg_parcial = True
                            else:
                                fator_corr = fc
                                nova_comp_coef = ncc
                                fontes.extend(fnts)
                                p_cand *= fator_corr
                                j_cand *= fator_corr
                                u_cand *= fator_corr
                        elif not bool(seg["correcaoAtiva"]) and bool(seg["jurosAtivos"]):
                            pol_excl = reg_pre.get("politicaSelicExclusivaJuros")
                            if pol_excl is None:
                                raise criar_erro(
                                    "E_TRANSICAO",
                                    "Periodo exclusivo de juros sob selic_tema_1368 (sem correcao ativa) exige politicaSelicExclusivaJuros (deduzir_ipca ou selic_integral_por_titulo).",
                                    campo="/regimePre/politicaSelicExclusivaJuros",
                                    competencia=comp,
                                )
                            serie_selic = str(reg_pre["serieJuros"]) if reg_pre.get("serieJuros") is not None else "BCB_SELIC_4390"
                            ok_s, reg_s, _ = _resolver_taxa_mensal(mapa, serie_selic, comp, corte_informacional, politicas)
                            if not ok_s or reg_s is None:
                                seg_parcial = True
                            elif pol_excl == "deduzir_ipca":
                                ok_i, reg_i, _ = _resolver_taxa_mensal(mapa, "IBGE_IPCA", comp, corte_informacional, politicas)
                                if not ok_i or reg_i is None:
                                    seg_parcial = True
                                else:
                                    raw_sel = reg_s.get("variacaoPct") if reg_s.get("variacaoPct") is not None else reg_s.get("taxaMensalPct")
                                    s_pct = rat_from_decimal(raw_sel, permitir_negativo=False)
                                    i_pct = rat_from_decimal(reg_i["variacaoPct"], permitir_negativo=True)
                                    f_s = RAT_UM + (s_pct / 100)
                                    f_i = RAT_UM + (i_pct / 100)
                                    real_mes = max(RAT_ZERO, (f_s / f_i) - RAT_UM)
                                    taxa_unit = real_mes * Fraction(dias_seg, dias_mes_seg)
                                    base_j = principal_exigivel_atual(p_cand, N)
                                    juros_novos = base_j * taxa_unit
                                    j_cand += juros_novos
                                    fontes.extend([str(reg_s["fonte"]), str(reg_i["fonte"])])
                            else:
                                raw_sel = reg_s.get("variacaoPct") if reg_s.get("variacaoPct") is not None else reg_s.get("taxaMensalPct")
                                s_pct = rat_from_decimal(raw_sel, permitir_negativo=False)
                                taxa_unit = (s_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                                base_j = principal_exigivel_atual(p_cand, N)
                                acrescimo = base_j * taxa_unit
                                u_cand += acrescimo
                                juros_novos = acrescimo
                                fontes.append(str(reg_s["fonte"]))
                                avisos_seg.append(
                                    {
                                        "codigo": "A_SELIC_INTEGRAL_SEM_CORRECAO",
                                        "mensagem": f"Selic integral aplicada em periodo exclusivo de juros ({comp}) por estipulacao explicita.",
                                    }
                                )
                    else:
                        if bool(seg["correcaoAtiva"]) and regime_nome != "somente_juros_liquidos" and reg_pre.get("serieCorrecao"):
                            fc, fnts, parc, ncc = _fator_correcao_segmento(
                                seg, mapa, str(reg_pre["serieCorrecao"]), corte_informacional, politicas, ultima_comp_coef
                            )
                            if parc:
                                seg_parcial = True
                            else:
                                fator_corr = fc
                                nova_comp_coef = ncc
                                fontes.extend(fnts)
                                p_cand *= fator_corr
                                j_cand *= fator_corr
                                u_cand *= fator_corr
                        if not seg_parcial and bool(seg["jurosAtivos"]) and regime_nome != "somente_correcao":
                            if regime_nome == "historico_1pct":
                                t_raw = reg_pre["taxaMensalPct"] if reg_pre.get("taxaMensalPct") is not None else "1.00"
                                t_pct = rat_from_decimal(t_raw, permitir_negativo=False)
                                taxa_unit = (t_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                                fontes.append("CTN:161:1PCT")
                            elif reg_pre.get("taxaMensalPct") is not None:
                                t_pct = rat_from_decimal(reg_pre["taxaMensalPct"], permitir_negativo=False)
                                taxa_unit = (t_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                                fontes.append("TAXA_CONVENCIONADA")
                            elif reg_pre.get("serieJuros"):
                                ok, reg_j, _ = _resolver_taxa_mensal(mapa, str(reg_pre["serieJuros"]), comp, corte_informacional, politicas)
                                if not ok or reg_j is None:
                                    seg_parcial = True
                                else:
                                    raw_j = reg_j.get("taxaMensalPct") if reg_j.get("taxaMensalPct") is not None else reg_j.get("variacaoPct")
                                    t_pct = rat_from_decimal(raw_j, permitir_negativo=False)
                                    taxa_unit = (t_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                                    fontes.append(str(reg_j["fonte"]))
                            if not seg_parcial:
                                base_j = principal_exigivel_atual(p_cand, N)
                                juros_novos = base_j * taxa_unit
                                j_cand += juros_novos
        else:
            if (bool(seg["correcaoAtiva"]) or bool(seg["jurosAtivos"])) and reg_pos is None:
                raise criar_erro(
                    "E_TRANSICAO",
                    "Periodo a partir de 2024-08-30 com encargos ativos exige regimePos explicito ou modo sem_encargos.",
                    campo="/regimePos",
                    competencia=comp,
                )
            if isinstance(reg_pos, dict) and reg_pos.get("modo") != "sem_encargos":
                regime_nome = str(reg_pos["modo"])
                if not saldo_zero_quitado:
                    if bool(seg["correcaoAtiva"]) and regime_nome != "somente_taxa_legal":
                        serie_corr_pos = reg_pos.get("serieCorrecao")
                        if serie_corr_pos is None and regime_nome == "lei_14905":
                            serie_corr_pos = "IBGE_IPCA"
                        if serie_corr_pos is not None:
                            fc, fnts, parc, ncc = _fator_correcao_segmento(
                                seg, mapa, str(serie_corr_pos), corte_informacional, politicas, ultima_comp_coef
                            )
                            if parc:
                                seg_parcial = True
                            else:
                                fator_corr = fc
                                nova_comp_coef = ncc
                                fontes.extend(fnts)
                                p_cand *= fator_corr
                                j_cand *= fator_corr
                                u_cand *= fator_corr
                    if not seg_parcial and bool(seg["jurosAtivos"]) and regime_nome != "somente_correcao":
                        if regime_nome in ("lei_14905", "somente_taxa_legal"):
                            if comp < COMPETENCIA_INICIAL_TL:
                                raise criar_erro("E_TL_ANTERIOR", "Taxa Legal solicitada para competencia anterior a 2024-08.", competencia=comp)
                            serie_j = str(reg_pos["serieJuros"]) if reg_pos.get("serieJuros") is not None else "BCB_TL"
                            ok, reg_tl, simulado = _resolver_taxa_mensal(mapa, serie_j, comp, corte_informacional, politicas)
                            if not ok or reg_tl is None:
                                seg_parcial = True
                            else:
                                pro = calcular_pro_rata(
                                    {
                                        "competencia": comp,
                                        "tlPct": reg_tl["tlPct"],
                                        "dias": str(dias_seg),
                                        "precisao": politicas["precisaoProRata"],
                                    }
                                )
                                t_ex = pro["taxaUnitariaExata"]
                                assert isinstance(t_ex, dict)
                                taxa_unit = Fraction(int(str(t_ex["n"])), int(str(t_ex["d"])))
                                fontes.append(str(reg_tl["fonte"]))
                                if simulado:
                                    avisos_seg.append(
                                        {
                                            "codigo": "A_TL_SIMULACAO_REGULAMENTAR",
                                            "mensagem": f"Taxa Legal da competencia {comp} calculada via simulacao regulamentar (FS/FI).",
                                        }
                                    )
                        elif reg_pos.get("taxaMensalPct") is not None:
                            t_pct = rat_from_decimal(reg_pos["taxaMensalPct"], permitir_negativo=False)
                            taxa_unit = (t_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                            fontes.append("TAXA_CONVENCIONADA")
                        elif reg_pos.get("serieJuros"):
                            ok, reg_j, _ = _resolver_taxa_mensal(mapa, str(reg_pos["serieJuros"]), comp, corte_informacional, politicas)
                            if not ok or reg_j is None:
                                seg_parcial = True
                            else:
                                raw_pct = (
                                    reg_j["tlPct"]
                                    if reg_j.get("tlPct") is not None
                                    else (reg_j["taxaMensalPct"] if reg_j.get("taxaMensalPct") is not None else reg_j.get("variacaoPct"))
                                )
                                t_pct = rat_from_decimal(raw_pct, permitir_negativo=False)
                                taxa_unit = (t_pct / 100) * Fraction(dias_seg, dias_mes_seg)
                                fontes.append(str(reg_j["fonte"]))
                        if not seg_parcial:
                            base_j = principal_exigivel_atual(p_cand, N)
                            juros_novos = base_j * taxa_unit
                            j_cand += juros_novos

        if seg_parcial:
            estado = "parcial"
            break

        P = p_cand
        J = j_cand
        U = u_cand
        ultima_comp_coef = nova_comp_coef
        avisos.extend(avisos_seg)

        segmentos_saida.append(
            {
                "competencia": comp,
                "dias": str(dias_seg),
                "diasMes": str(dias_mes_seg),
                "encargosSelicFinais": rat_to_json(U),
                "encargosSelicIniciais": rat_to_json(u_ini),
                "fatorCorrecao": rat_to_json(fator_corr),
                "fimIncluido": seg["fimIncluido"],
                "fontes": fontes,
                "inicioIncluido": seg["inicioIncluido"],
                "jurosFinais": rat_to_json(J),
                "jurosIniciais": rat_to_json(j_ini),
                "jurosNovos": rat_to_json(juros_novos),
                "principalFinal": rat_to_json(P),
                "principalInicial": rat_to_json(p_ini),
                "regime": regime_nome,
                "taxaJurosUnitaria": rat_to_json(taxa_unit),
            }
        )

        data_final_encargos = str(seg["fimIncluido"])
        data_final_calculada = str(seg["fimIncluido"])
        flush_eventos_ate(str(seg["fimIncluido"]))

    if estado == "completo":
        df_str = str(entrada["dataFinal"])
        tinha_evento_df = df_str in eventos_por_data and df_str not in datas_processadas
        flush_eventos_ate(df_str)
        if len(segs_brutos) == 0 or tinha_evento_df:
            data_final_calculada = df_str

    p_efetivo = principal_exigivel_atual(P, N)
    correcao_exata = p_efetivo - N
    total_exato = p_efetivo + J + U + F + H + C

    principal_rem_cent = arredondar_racional_para_inteiro(p_efetivo, 0, modo_arred)
    correcao_cent = arredondar_racional_para_inteiro(correcao_exata, 0, modo_arred)
    juros_cent = arredondar_racional_para_inteiro(J, 0, modo_arred)
    selic_cent = arredondar_racional_para_inteiro(U, 0, modo_arred)
    custas_cent = arredondar_racional_para_inteiro(C, 0, modo_arred)
    multa_cent = arredondar_racional_para_inteiro(F, 0, modo_arred)
    hon_cent = arredondar_racional_para_inteiro(H, 0, modo_arred)
    exc_cent = arredondar_racional_para_inteiro(X, 0, modo_arred)
    cap_amort_cent = arredondar_racional_para_inteiro(capital_amortizado, 0, modo_arred)
    jur_pagos_cent = arredondar_racional_para_inteiro(juros_pagos, 0, modo_arred)
    selic_pagos_cent = arredondar_racional_para_inteiro(encargos_selic_pagos, 0, modo_arred)
    custas_pagas_cent = arredondar_racional_para_inteiro(custas_pagas, 0, modo_arred)
    multa_paga_cent = arredondar_racional_para_inteiro(multa_paga, 0, modo_arred)
    hon_pagos_cent = arredondar_racional_para_inteiro(honorarios_pagos, 0, modo_arred)
    total_cent = arredondar_racional_para_inteiro(total_exato, 0, modo_arred)

    soma_rubricas = principal_rem_cent + juros_cent + selic_cent + custas_cent + multa_cent + hon_cent
    ajuste_arred = total_cent - soma_rubricas

    return {
        "avisos": avisos,
        "catalogo": {
            "id": cat_meta["id"],
            "sha256": cat_meta["sha256"],
            "versao": cat_meta["versao"],
        },
        "dataBase": entrada["dataBase"],
        "dataFinalCalculada": data_final_calculada,
        "dataFinalEncargos": data_final_encargos,
        "dataFinalSolicitada": entrada["dataFinal"],
        "entradaSha256": entrada_sha256,
        "estado": estado,
        "eventos": eventos_saida,
        "moeda": "BRL",
        "motorVersao": MOTOR_VERSAO,
        "resumo": {
            "ajusteArredondamentoCentavos": str(ajuste_arred),
            "capitalAmortizadoCentavos": str(cap_amort_cent),
            "correcaoMonetariaCentavos": str(correcao_cent),
            "custasCentavos": str(custas_cent),
            "custasPagasCentavos": str(custas_pagas_cent),
            "encargosSelicCentavos": str(selic_cent),
            "encargosSelicPagosCentavos": str(selic_pagos_cent),
            "excedenteCentavos": str(exc_cent),
            "honorariosCentavos": str(hon_cent),
            "honorariosPagosCentavos": str(hon_pagos_cent),
            "jurosPagosCentavos": str(jur_pagos_cent),
            "jurosVencidosCentavos": str(juros_cent),
            "multaCentavos": str(multa_cent),
            "multaPagaCentavos": str(multa_paga_cent),
            "pagamentosCentavos": str(pagamentos_totais),
            "principalOriginalCentavos": str(principal_original),
            "principalRemanescenteCentavos": str(principal_rem_cent),
            "totalCentavos": str(total_cent),
            "totalExatoCentavos": rat_to_json(total_exato),
        },
        "schemaVersao": SCHEMA_VERSAO,
        "segmentos": segmentos_saida,
    }
