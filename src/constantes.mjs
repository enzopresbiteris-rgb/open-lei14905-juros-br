export const MOTOR_VERSAO = '1.0.0';
export const SCHEMA_VERSAO = '1.0.0';

export const DATA_PUBLICACAO_LEI_14905 = '2024-07-01';
export const ULTIMO_DIA_REGIME_ANTERIOR = '2024-08-29';
export const DATA_CORTE_LEI_14905 = '2024-08-30';
export const COMPETENCIA_INICIAL_TL = '2024-08';

export const TEMA_1368_STJ = Object.freeze({
  tema: '1368',
  orgao: 'Corte Especial do STJ',
  recursoRepresentativo: 'REsp 2.199.164/PR',
  dataJulgamento: '2025-10-15',
  dataPublicacao: '2025-10-20',
  dataTransitoJulgado: '2025-11-12',
  estado: 'transitado_em_julgado',
});

export const MODOS_ARREDONDAMENTO = Object.freeze([
  'ROUND_HALF_EVEN',
  'ROUND_HALF_UP',
]);

export const CONVENCOES_DIAS = Object.freeze([
  'excluir_inicio_incluir_fim',
  'incluir_ambos',
  'incluir_inicio_excluir_fim',
]);

export const REGIMES_PRE = Object.freeze([
  'selic_tema_1368',
  'historico_1pct',
  'juros_contratual_ou_titulo',
  'somente_correcao',
  'somente_juros_liquidos',
  'sem_encargos',
]);

export const REGIMES_POS = Object.freeze([
  'lei_14905',
  'juros_contratual_ou_titulo',
  'somente_correcao',
  'somente_taxa_legal',
  'sem_encargos',
]);

export const ACUMULACOES_SELIC = Object.freeze([
  'selic_soma_simples',
  'selic_coeficiente_fornecido',
]);

export const POLITICAS_SELIC_EXCLUSIVA_JUROS = Object.freeze([
  'deduzir_ipca',
  'selic_integral_por_titulo',
]);

export const PRECISAO_PRO_RATA = Object.freeze([
  'racional_exato',
  'bcb_6_pct',
]);

export const POLITICAS_CORRECAO_PARCIAL = Object.freeze([
  'competencias_fechadas',
  'linear_dias_corridos',
  'tabela_coeficientes',
]);

export const POLITICAS_DEFLACAO = Object.freeze([
  'permitir_deflacao',
  'preservar_nominal',
]);

export const POLITICAS_INDICE_AUSENTE = Object.freeze([
  'erro',
  'ate_ultima_publicacao',
  'simulacao_regulamentar',
]);

export const POLITICAS_TRANSICAO_SALDO = Object.freeze([
  'preservar_acessorios',
]);

export const MODOS_IMPUTACAO = Object.freeze([
  'art_354',
  'capital_primeiro_por_estipulacao',
  'capital_primeiro_por_quitacao',
  'alocacao_explicita',
]);

export const NATUREZAS_PAGAMENTO = Object.freeze([
  'pagamento_voluntario',
  'pagamento_extrajudicial',
  'deposito_garantia',
  'levantamento_efetivo',
]);

export const SERIES_CONHECIDAS = Object.freeze([
  'BCB_TL',
  'BCB_FATOR_SELIC',
  'BCB_FATOR_IPCA15',
  'BCB_SELIC_4390',
  'IBGE_IPCA',
  'IBGE_IPCA15',
  'IBGE_INPC',
  'TJSP_TABELA_PRATICA',
  'CONTRATUAL',
  'SIMULADA',
]);

export const SERIES_CORRECAO_PERMITIDAS = Object.freeze([
  'IBGE_IPCA',
  'IBGE_IPCA15',
  'IBGE_INPC',
  'TJSP_TABELA_PRATICA',
  'CONTRATUAL',
  'SIMULADA',
]);

export const SERIES_OFICIAIS = Object.freeze([
  'BCB_TL',
  'BCB_FATOR_SELIC',
  'BCB_FATOR_IPCA15',
  'BCB_SELIC_4390',
  'IBGE_IPCA',
  'IBGE_IPCA15',
  'IBGE_INPC',
  'TJSP_TABELA_PRATICA',
]);

export const CATALOGO_AMOSTRA_MINIMO = Object.freeze({
  id: 'bcb-amostra',
  versao: '1.0.0',
  linhas: Object.freeze([
    Object.freeze({
      serie: 'BCB_TL',
      mes: '2024-08',
      fonte: 'BCB:42059',
      disponivelEm: '2024-08-30',
      fatorSelic: '1.00907122',
      fatorIpca15: '1.0030',
      tlPct: '0.605306',
    }),
  ]),
});

export const CATALOGO_OFICIAL_AMOSTRA = Object.freeze({
  id: 'bcb-ibge-referencia-amostra',
  versao: '1.0.0',
  linhas: Object.freeze([
    Object.freeze({
      serie: 'BCB_TL',
      mes: '2024-08',
      fonte: 'BCB:42059',
      disponivelEm: '2024-08-30',
      fatorSelic: '1.00907122',
      fatorIpca15: '1.0030',
      tlPct: '0.605306',
    }),
    Object.freeze({
      serie: 'BCB_TL',
      mes: '2024-09',
      fonte: 'BCB:42071',
      disponivelEm: '2024-09-02',
      fatorSelic: '1.00867512',
      fatorIpca15: '1.0019',
      tlPct: '0.676227',
    }),
    Object.freeze({
      serie: 'BCB_TL',
      mes: '2025-03',
      fonte: 'BCB:42900',
      disponivelEm: '2025-03-05',
      fatorSelic: '1.00985322',
      fatorIpca15: '1.0123',
      tlPct: '0.000000',
    }),
    Object.freeze({
      serie: 'BCB_TL',
      mes: '2025-09',
      fonte: 'BCB:43771',
      disponivelEm: '2025-09-01',
      fatorSelic: '1.01164156',
      fatorIpca15: '0.9986',
      tlPct: '1.305984',
    }),
    Object.freeze({
      serie: 'IBGE_IPCA',
      mes: '2024-08',
      fonte: 'IBGE:IPCA:2024-08',
      disponivelEm: '2024-09-10',
      variacaoPct: '-0.02',
    }),
    Object.freeze({
      serie: 'IBGE_IPCA',
      mes: '2024-09',
      fonte: 'IBGE:IPCA:2024-09',
      disponivelEm: '2024-10-09',
      variacaoPct: '0.44',
    }),
  ]),
});
