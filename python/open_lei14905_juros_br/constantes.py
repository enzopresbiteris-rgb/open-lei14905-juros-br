"""Constantes juridicas e catalogos de referencia do pacote open-lei14905-juros-br."""

from __future__ import annotations

MOTOR_VERSAO = "1.0.0"
SCHEMA_VERSAO = "1.0.0"

DATA_PUBLICACAO_LEI_14905 = "2024-07-01"
ULTIMO_DIA_REGIME_ANTERIOR = "2024-08-29"
DATA_CORTE_LEI_14905 = "2024-08-30"
COMPETENCIA_INICIAL_TL = "2024-08"

TEMA_1368_STJ = {
    "tema": "1368",
    "orgao": "Corte Especial do STJ",
    "recursoRepresentativo": "REsp 2.199.164/PR",
    "dataJulgamento": "2025-10-15",
    "dataPublicacao": "2025-10-20",
    "dataTransitoJulgado": "2025-11-12",
    "estado": "transitado_em_julgado",
}

MODOS_ARREDONDAMENTO = ("ROUND_HALF_EVEN", "ROUND_HALF_UP")
CONVENCOES_DIAS = ("excluir_inicio_incluir_fim", "incluir_ambos", "incluir_inicio_excluir_fim")
REGIMES_PRE = (
    "selic_tema_1368",
    "historico_1pct",
    "juros_contratual_ou_titulo",
    "somente_correcao",
    "somente_juros_liquidos",
    "sem_encargos",
)
REGIMES_POS = (
    "lei_14905",
    "juros_contratual_ou_titulo",
    "somente_correcao",
    "somente_taxa_legal",
    "sem_encargos",
)
ACUMULACOES_SELIC = ("selic_soma_simples", "selic_coeficiente_fornecido")
POLITICAS_SELIC_EXCLUSIVA_JUROS = ("deduzir_ipca", "selic_integral_por_titulo")
PRECISAO_PRO_RATA = ("racional_exato", "bcb_6_pct")
POLITICAS_CORRECAO_PARCIAL = ("competencias_fechadas", "linear_dias_corridos", "tabela_coeficientes")
POLITICAS_DEFLACAO = ("permitir_deflacao", "preservar_nominal")
POLITICAS_INDICE_AUSENTE = ("erro", "ate_ultima_publicacao", "simulacao_regulamentar")
POLITICAS_TRANSICAO_SALDO = ("preservar_acessorios",)
MODOS_IMPUTACAO = (
    "art_354",
    "capital_primeiro_por_estipulacao",
    "capital_primeiro_por_quitacao",
    "alocacao_explicita",
)
NATUREZAS_PAGAMENTO = (
    "pagamento_voluntario",
    "pagamento_extrajudicial",
    "deposito_garantia",
    "levantamento_efetivo",
)
SERIES_CONHECIDAS = (
    "BCB_TL",
    "BCB_FATOR_SELIC",
    "BCB_FATOR_IPCA15",
    "BCB_SELIC_4390",
    "IBGE_IPCA",
    "IBGE_IPCA15",
    "IBGE_INPC",
    "TJSP_TABELA_PRATICA",
    "CONTRATUAL",
    "SIMULADA",
)
SERIES_CORRECAO_PERMITIDAS = (
    "IBGE_IPCA",
    "IBGE_IPCA15",
    "IBGE_INPC",
    "TJSP_TABELA_PRATICA",
    "CONTRATUAL",
    "SIMULADA",
)
SERIES_OFICIAIS = (
    "BCB_TL",
    "BCB_FATOR_SELIC",
    "BCB_FATOR_IPCA15",
    "BCB_SELIC_4390",
    "IBGE_IPCA",
    "IBGE_IPCA15",
    "IBGE_INPC",
    "TJSP_TABELA_PRATICA",
)

CATALOGO_AMOSTRA_MINIMO = {
    "id": "bcb-amostra",
    "versao": "1.0.0",
    "linhas": [
        {
            "serie": "BCB_TL",
            "mes": "2024-08",
            "fonte": "BCB:42059",
            "disponivelEm": "2024-08-30",
            "fatorSelic": "1.00907122",
            "fatorIpca15": "1.0030",
            "tlPct": "0.605306",
        }
    ],
}

CATALOGO_OFICIAL_AMOSTRA = {
    "id": "bcb-ibge-referencia-amostra",
    "versao": "1.0.0",
    "linhas": [
        {
            "serie": "BCB_TL",
            "mes": "2024-08",
            "fonte": "BCB:42059",
            "disponivelEm": "2024-08-30",
            "fatorSelic": "1.00907122",
            "fatorIpca15": "1.0030",
            "tlPct": "0.605306",
        },
        {
            "serie": "BCB_TL",
            "mes": "2024-09",
            "fonte": "BCB:42071",
            "disponivelEm": "2024-09-02",
            "fatorSelic": "1.00867512",
            "fatorIpca15": "1.0019",
            "tlPct": "0.676227",
        },
        {
            "serie": "BCB_TL",
            "mes": "2025-03",
            "fonte": "BCB:42900",
            "disponivelEm": "2025-03-05",
            "fatorSelic": "1.00985322",
            "fatorIpca15": "1.0123",
            "tlPct": "0.000000",
        },
        {
            "serie": "BCB_TL",
            "mes": "2025-09",
            "fonte": "BCB:43771",
            "disponivelEm": "2025-09-01",
            "fatorSelic": "1.01164156",
            "fatorIpca15": "0.9986",
            "tlPct": "1.305984",
        },
        {
            "serie": "IBGE_IPCA",
            "mes": "2024-08",
            "fonte": "IBGE:IPCA:2024-08",
            "disponivelEm": "2024-09-10",
            "variacaoPct": "-0.02",
        },
        {
            "serie": "IBGE_IPCA",
            "mes": "2024-09",
            "fonte": "IBGE:IPCA:2024-09",
            "disponivelEm": "2024-10-09",
            "variacaoPct": "0.44",
        },
    ],
}
