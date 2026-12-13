#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  CATALOGO_OFICIAL_AMOSTRA,
  calcularArt523,
  calcularAtualizacao,
  calcularFatorSelic,
  calcularProRata,
  calcularTaxaLegalMensal,
  imputarPagamento,
  sha256Canonico,
} from '../src/index.mjs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function parseArgs(argv) {
  let iterations = 1000;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--iterations') {
      const raw = argv[i + 1];
      if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) {
        throw new RangeError('--iterations deve ser inteiro entre 5 e 100000.');
      }
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 5 || parsed > 100_000) {
        throw new RangeError('--iterations deve ser inteiro entre 5 e 100000.');
      }
      iterations = parsed;
      i += 1;
    } else {
      throw new RangeError('Argumento nao reconhecido para o benchmark.');
    }
  }
  return { iterations, json };
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function benchSync(name, fn, iterations, warmup = 25) {
  let lastResult = null;
  for (let i = 0; i < warmup; i += 1) lastResult = fn();
  const samples = new Array(iterations);
  const t0 = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    lastResult = fn();
    samples[i] = performance.now() - start;
  }
  const totalMs = performance.now() - t0;
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const opsPerSec = totalMs > 0 ? (sorted.length / totalMs) * 1000 : 0;
  return {
    lastResult,
    metrics: {
      name,
      iterations: sorted.length,
      totalMs: round(totalMs, 3),
      opsPerSec: Math.round(opsPerSec),
      meanMs: round(sum / sorted.length, 4),
      p50Ms: round(percentile(sorted, 50), 4),
      p95Ms: round(percentile(sorted, 95), 4),
      p99Ms: round(percentile(sorted, 99), 4),
    },
  };
}

function main() {
  const { iterations, json } = parseArgs(process.argv.slice(2));
  const catSha = sha256Canonico(CATALOGO_OFICIAL_AMOSTRA);

  const entrada = {
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '100000',
    dataBase: '2024-08-28',
    dataFinal: '2024-09-30',
    primeiroDiaJuros: '2024-08-29',
    primeiroDiaCorrecao: '2024-08-30',
    convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: {
      modo: 'historico_1pct',
      serieCorrecao: null,
      serieJuros: null,
      taxaMensalPct: '1.00',
      acumulacaoSelic: null,
      fundamento: 'Benchmark sintetico de transicao',
    },
    regimePos: {
      modo: 'lei_14905',
      serieCorrecao: 'IBGE_IPCA',
      serieJuros: 'BCB_TL',
      taxaMensalPct: null,
      fundamento: 'Lei 14.905/2024 e Res. CMN 5.171/2024',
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
    pagamentos: [
      {
        id: 'pg-01',
        data: '2024-08-31',
        sequencia: '1',
        valorCentavos: '1000',
        natureza: 'pagamento_voluntario',
        imputacao: 'art_354',
        fundamento: null,
      },
    ],
    art523: {
      aplicar: true,
      dataLimitePagamento: '2024-09-30',
      prazoConfirmado: true,
      custasElegiveisCentavos: '0',
      incidenciaConfirmada: true,
    },
    catalogo: {
      id: CATALOGO_OFICIAL_AMOSTRA.id,
      versao: CATALOGO_OFICIAL_AMOSTRA.versao,
      sha256: catSha,
    },
  };

  const bTl = benchSync('taxa_legal_mensal_bcb', () => calcularTaxaLegalMensal({ fatorSelic: '1.00907122', fatorIpca15: '1.0030' }), iterations);
  assert.equal(bTl.lastResult.tlPct, '0.605306');

  const bPro = benchSync('pro_rata_die_exato', () => calcularProRata({ competencia: '2024-08', tlPct: '0.605306', dias: '2' }), iterations);
  assert.equal(bPro.lastResult.taxaProporcionalPct, '0.039052');

  const bSelic = benchSync('fator_selic_raiz_252', () => calcularFatorSelic({ taxaAnualPct: '10.40' }), Math.min(iterations, 200), 10);
  assert.equal(bSelic.lastResult.fatorDiario, '1.00039270');

  const bImp = benchSync('imputacao_art_354', () => imputarPagamento({ principalCentavos: '100000', jurosVencidosCentavos: '1000', pagamentoCentavos: '1500' }), iterations);
  assert.equal(bImp.lastResult.principalRestanteCentavos, '99500');

  const b523 = benchSync('art_523_cpc_separado', () => calcularArt523({ saldoExigivelCentavos: '60000', custasElegiveisCentavos: '0', incidenciaConfirmada: true }), iterations);
  assert.equal(b523.lastResult.totalCentavos, '72000');

  const bAtu = benchSync('atualizacao_transicao_completa', () => calcularAtualizacao(entrada, CATALOGO_OFICIAL_AMOSTRA), iterations);
  assert.equal(bAtu.lastResult.estado, 'completo');

  const report = {
    package: manifest.name,
    version: manifest.version,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    results: [bTl.metrics, bPro.metrics, bSelic.metrics, bImp.metrics, b523.metrics, bAtu.metrics],
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`${report.package}@${report.version} | Node ${report.environment.node} | ${report.environment.platform}/${report.environment.arch}`);
  console.log('| Operacao | Iteracoes | Ops/s | Media (ms) | p50 (ms) | p95 (ms) | p99 (ms) |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const row of report.results) {
    console.log(`| ${row.name} | ${row.iterations} | ${row.opsPerSec} | ${row.meanMs} | ${row.p50Ms} | ${row.p95Ms} | ${row.p99Ms} |`);
  }
}

try {
  main();
} catch (err) {
  console.error(err instanceof RangeError ? err.message : 'Falha ao executar benchmark.');
  process.exitCode = 2;
}
