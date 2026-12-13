#!/usr/bin/env node
import {
  CATALOGO_OFICIAL_AMOSTRA,
  calcularAtualizacao,
  calcularTaxaLegalMensal,
  sha256Canonico,
} from '../src/index.mjs';

const tlAgosto = calcularTaxaLegalMensal({
  fatorSelic: '1.00907122',
  fatorIpca15: '1.0030',
});

const catSha = sha256Canonico(CATALOGO_OFICIAL_AMOSTRA);
const atualizacao = calcularAtualizacao(
  {
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '100000',
    dataBase: '2024-08-29',
    dataFinal: '2024-08-31',
    primeiroDiaJuros: '2024-08-30',
    primeiroDiaCorrecao: null,
    convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: null,
    regimePos: {
      modo: 'somente_taxa_legal',
      serieCorrecao: null,
      serieJuros: 'BCB_TL',
      taxaMensalPct: null,
      fundamento: 'Exemplo publico sintetico Lei 14.905/2024',
    },
    politicas: {
      arredondamentoMonetario: 'ROUND_HALF_EVEN',
      precisaoProRata: 'racional_exato',
      correcaoParcial: 'competencias_fechadas',
      deflacao: 'permitir_deflacao',
      indiceAusente: 'erro',
      transicaoSaldo: 'preservar_acessorios',
      imputacaoPadrao: 'art_354',
    },
    pagamentos: [],
    art523: null,
    catalogo: {
      id: CATALOGO_OFICIAL_AMOSTRA.id,
      versao: CATALOGO_OFICIAL_AMOSTRA.versao,
      sha256: catSha,
    },
  },
  CATALOGO_OFICIAL_AMOSTRA,
);

console.log(JSON.stringify({
  tlAgosto2024: tlAgosto.tlPct,
  totalCentavos: atualizacao.resumo.totalCentavos,
  jurosCentavos: atualizacao.resumo.jurosVencidosCentavos,
  estado: atualizacao.estado,
}, null, 2));
