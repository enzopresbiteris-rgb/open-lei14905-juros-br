import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as m from '../src/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'bin', 'cli.mjs');

const D = '2024-09-01';
const F = '2024-09-30';

const reg = (modo, serieCorrecao = null, serieJuros = null, taxaMensalPct = null, extra = {}) => ({
  modo,
  serieCorrecao,
  serieJuros,
  taxaMensalPct,
  fundamento: 'X',
  ...extra,
});

const pag = (v, data = F, id = 'p', natureza = 'pagamento_voluntario', imputacao = null, extra = {}) => ({
  valorCentavos: String(v),
  data,
  id,
  natureza,
  imputacao,
  sequencia: '1',
  fundamento: 'X',
  ...extra,
});

const art523Obj = (dataLimitePagamento, c = '0') => ({
  aplicar: true,
  dataLimitePagamento,
  prazoConfirmado: true,
  incidenciaConfirmada: true,
  custasElegiveisCentavos: c,
});

const ipca = (v, mes = '2024-09', extra = {}) => ({
  serie: 'IBGE_IPCA',
  mes,
  fonte: 'X',
  variacaoPct: String(v),
  ...extra,
});

const tl = (tlPct = '1.000000', mes = '2024-09', extra = {}) => ({
  serie: 'BCB_TL',
  mes,
  fonte: 'X',
  tlPct,
  ...extra,
});

function buildCase(x = {}, linhas = [], pol = {}) {
  const cat = { id: 'c', versao: '1', linhas };
  const entrada = {
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '10000',
    dataBase: '2024-08-31',
    dataFinal: F,
    convencaoDias: 'excluir_inicio_incluir_fim',
    primeiroDiaCorrecao: null,
    primeiroDiaJuros: null,
    regimePre: null,
    regimePos: null,
    pagamentos: [],
    art523: null,
    catalogo: {
      id: 'c',
      versao: '1',
      sha256: m.sha256Canonico(cat),
    },
    politicas: {
      arredondamentoMonetario: 'ROUND_HALF_EVEN',
      precisaoProRata: 'racional_exato',
      correcaoParcial: 'competencias_fechadas',
      deflacao: 'permitir_deflacao',
      indiceAusente: 'erro',
      transicaoSaldo: 'preservar_acessorios',
      imputacaoPadrao: 'art_354',
      ...pol,
    },
    ...x,
  };
  return { entrada, cat };
}

function run(x = {}, linhas = [], pol = {}) {
  const { entrada, cat } = buildCase(x, linhas, pol);
  return m.calcularAtualizacao(entrada, cat);
}

test('C01 e A01: liquidacao pos-art.523 (multa/honorarios/custas) e custas pagas tempestivamente', () => {
  // C01: pagamento de 12000 apos art. 523 quita principal (10000) + multa (1000) + honorarios (1000)
  const c01 = run({
    art523: art523Obj('2024-09-15'),
    pagamentos: [pag(12000)],
  });
  assert.equal(c01.resumo.totalCentavos, '0');
  assert.equal(c01.resumo.excedenteCentavos, '0');
  assert.equal(c01.resumo.multaPagaCentavos, '1000');
  assert.equal(c01.resumo.honorariosPagosCentavos, '1000');

  // A01: custas de 1000 com pagamento tempestivo de 10500 na dataLimitePagamento
  const a01 = run({
    art523: art523Obj(F, '1000'),
    pagamentos: [pag(10500)],
  });
  assert.equal(a01.resumo.custasCentavos, '500');
  assert.equal(a01.resumo.custasPagasCentavos, '500');
  assert.equal(a01.resumo.multaCentavos, '50');
  assert.equal(a01.resumo.honorariosCentavos, '50');
  assert.equal(a01.resumo.totalCentavos, '600');
  assert.equal(a01.resumo.excedenteCentavos, '0');
});

test('C02 e M08: deflacao com preservar_nominal preserva piso nominal em pagamentos parciais e base de juros', () => {
  const C = { primeiroDiaCorrecao: D, regimePos: reg('somente_correcao', 'IBGE_IPCA') };
  const N = { deflacao: 'preservar_nominal' };

  const r4500 = run({ ...C, pagamentos: [pag(4500)] }, [ipca(-10)], N);
  assert.equal(r4500.resumo.totalCentavos, '5500');
  assert.equal(r4500.resumo.excedenteCentavos, '0');

  const r9000 = run({ ...C, pagamentos: [pag(9000)] }, [ipca(-10)], N);
  assert.equal(r9000.resumo.totalCentavos, '1000');
  assert.equal(r9000.resumo.excedenteCentavos, '0');

  const r10000 = run({ ...C, pagamentos: [pag(10000)] }, [ipca(-10)], N);
  assert.equal(r10000.resumo.totalCentavos, '0');
  assert.equal(r10000.resumo.excedenteCentavos, '0');

  // M08: juros sobre principal preservado (10000 * 1% = 100 -> total 10100)
  const m08 = run(
    { primeiroDiaCorrecao: D, primeiroDiaJuros: D, regimePos: reg('lei_14905') },
    [ipca(-10), tl('1.000000')],
    N,
  );
  assert.equal(m08.resumo.jurosVencidosCentavos, '100');
  assert.equal(m08.resumo.totalCentavos, '10100');
});

test('C03: segmento atomico impede contaminacao de saldo em resultado parcial', () => {
  const r = run(
    { primeiroDiaCorrecao: D, primeiroDiaJuros: D, regimePos: reg('lei_14905') },
    [ipca(10)],
    { indiceAusente: 'ate_ultima_publicacao' },
  );
  assert.equal(r.estado, 'parcial');
  assert.equal(r.dataFinalCalculada, '2024-08-31');
  assert.equal(r.segmentos.length, 0);
  assert.equal(r.resumo.totalCentavos, '10000');
});

test('A02, A03, A04, A05, A06, A07, A08 e A09: regras de Selic, TJSP, datas, fatores e regimes', () => {
  const sel = { serie: 'BCB_SELIC_4390', mes: '2024-07', fonte: 'X', variacaoPct: '1' };

  // A02: periodo exclusivo de juros sob Selic rejeita sem politica explicita, e deduz IPCA quando configurado
  const S = {
    dataBase: '2024-06-30',
    dataFinal: '2024-07-31',
    primeiroDiaJuros: '2024-07-01',
    primeiroDiaCorrecao: '2024-08-01',
    regimePre: reg('selic_tema_1368'),
  };
  assert.throws(() => run(S, [sel, ipca('0.40', '2024-07')]), (e) => e.codigo === 'E_TRANSICAO');
  const a02Ded = run(
    { ...S, regimePre: reg('selic_tema_1368', null, null, null, { politicaSelicExclusivaJuros: 'deduzir_ipca' }) },
    [sel, ipca('0.40', '2024-07')],
  );
  assert.equal(a02Ded.resumo.totalCentavos, '10060'); // (1.01/1.004 - 1) * 10000 = 59.76 -> 60

  // A03: Tabela Pratica TJSP (15/09..30/09 = 10000; 30/09..15/10 = 10013; 15/09..15/10 = 10013)
  const tabela = [
    ['2024-08', '95.912469'],
    ['2024-09', '96.094702'],
    ['2024-10', '96.219625'],
  ].map(([mes, coeficiente]) => ({ serie: 'TJSP_TABELA_PRATICA', mes, coeficiente, fonte: 'TJSP' }));
  const tab = (inicio, fim) => run(
    {
      dataBase: inicio,
      dataFinal: fim,
      primeiroDiaCorrecao: inicio,
      regimePos: reg('somente_correcao', 'TJSP_TABELA_PRATICA'),
    },
    tabela,
    { correcaoParcial: 'tabela_coeficientes' },
  );
  assert.equal(tab('2024-09-15', '2024-09-30').resumo.totalCentavos, '10000');
  assert.equal(tab('2024-09-30', '2024-10-15').resumo.totalCentavos, '10013');
  assert.equal(tab('2024-09-15', '2024-10-15').resumo.totalCentavos, '10013');

  // A04: data numerica em pagamento rejeitada com E_DATA
  assert.throws(() => run({ pagamentos: [pag(500, 7)] }), (e) => e.codigo === 'E_DATA');
  assert.throws(() => m.dataParaOrdinal(7), (e) => e.codigo === 'E_DATA');

  // A05: fator monetario nao positivo (-110%) rejeitado com E_FATOR
  assert.throws(
    () => run({ primeiroDiaCorrecao: D, regimePos: reg('somente_correcao', 'IBGE_IPCA') }, [ipca(-110)]),
    (e) => e.codigo === 'E_FATOR',
  );

  // A06: BCB_TL vedada como serieCorrecao
  assert.throws(
    () => run({ primeiroDiaCorrecao: D, primeiroDiaJuros: D, regimePos: reg('lei_14905', 'BCB_TL') }, [tl()]),
    (e) => e.codigo === 'E_TRANSICAO',
  );

  // A07: selic_tema_1368 rejeita IBGE_IPCA como serieJuros
  assert.throws(
    () => run({ ...S, primeiroDiaCorrecao: '2024-07-01', regimePre: reg('selic_tema_1368', null, 'IBGE_IPCA') }, [sel, ipca('0.40', '2024-07')]),
    (e) => e.codigo === 'E_TRANSICAO',
  );

  // A08: selic_coeficiente_fornecido aplica o coeficiente fornecido (1.05 -> 10500)
  const a08 = run(
    {
      ...S,
      primeiroDiaCorrecao: '2024-07-01',
      regimePre: reg('selic_tema_1368', null, null, null, { acumulacaoSelic: 'selic_coeficiente_fornecido' }),
    },
    [{ ...sel, coeficiente: '1.05' }],
  );
  assert.equal(a08.resumo.totalCentavos, '10500');

  // A09: regimes ativos sem serie/taxa ou nulos sao rejeitados
  assert.throws(() => run({ primeiroDiaCorrecao: D, regimePos: reg('somente_correcao') }), (e) => e.codigo === 'E_TRANSICAO');
  assert.throws(() => run({ primeiroDiaJuros: D, regimePos: reg('juros_contratual_ou_titulo') }), (e) => e.codigo === 'E_TRANSICAO');
  assert.throws(() => run({ primeiroDiaJuros: D, regimePos: null }), (e) => e.codigo === 'E_TRANSICAO');
});

test('A10, M13, B01, B02, B03, B04 e B05: JSON canonico, calendario, whitespace e funcoes isoladas', () => {
  // A10 e M13: > MAX_SAFE_INTEGER, floats, -0 e surrogate isolado rejeitados
  assert.throws(() => m.parseJsonEstrito('{"x":9007199254740993}'), (e) => e.codigo === 'E_DECIMAL');
  assert.throws(() => m.parseJsonEstrito('{"x":1.0}'), (e) => e.codigo === 'E_DECIMAL');
  assert.throws(() => m.parseJsonEstrito('{"x":1e-6}'), (e) => e.codigo === 'E_DECIMAL');
  assert.throws(() => m.parseJsonEstrito('{"x":-0}'), (e) => e.codigo === 'E_DECIMAL');
  const loneSurrJson = `"${String.fromCharCode(92)}ud800"`;
  assert.throws(() => m.parseJsonEstrito(loneSurrJson), (e) => e.codigo === 'E_SCHEMA');

  // B01: 1970-01-01 == 0
  assert.equal(m.dataParaOrdinal('1970-01-01'), 0);
  assert.equal(m.ordinalParaData(0), '1970-01-01');

  // B02: precedencia esquerda->direita em duplicadas
  assert.throws(() => m.parseJsonEstrito('{"a":1,"a":{"z":2,"z":3}}'), (e) => e.codigo === 'E_JSON_DUPLICADO' && e.campo === 'a');

  // B04: U+FEFF e U+0085 rejeitados como vazios
  assert.throws(() => m.validarCatalogo({ id: '\uFEFF', versao: '1', linhas: [] }), (e) => e.codigo === 'E_SCHEMA');
  assert.throws(() => m.validarCatalogo({ id: '\u0085', versao: '1', linhas: [] }), (e) => e.codigo === 'E_SCHEMA');

  // B05: variacoesPct e coeficientes mutuamente exclusivos; sobreposicao de parcelas Selic
  assert.throws(
    () => m.calcularCorrecao({ principalCentavos: '100', variacoesPct: [], coeficienteInicial: '1', coeficienteFinal: '2' }),
    (e) => e.codigo === 'E_SCHEMA',
  );
  assert.throws(
    () => m.calcularSelicUnica({
      principalCentavos: '100',
      parcelas: [
        { competencia: '2024-07', taxaMensalPct: '1', dias: '20' },
        { competencia: '2024-07', taxaMensalPct: '1', dias: '20' },
      ],
    }),
    (e) => e.codigo === 'E_PERIODO',
  );

  // Bonus: contingencia Selic > 23 dias uteis rejeitada
  assert.throws(
    () => m.calcularFatorSelic({ fatorAnterior: '1.01000000', diasUteisAtual: '32', diasUteisAnterior: '20' }),
    (e) => e.codigo === 'E_PERIODO',
  );

  // Bonus: M09 explicit null em funcoes isoladas rejeitado
  assert.throws(() => m.calcularCorrecao({ principalCentavos: '100', variacoesPct: ['1'], arredondamento: null }), (e) => e.codigo === 'E_ROUNDING_MODE');
  assert.throws(() => m.imputarPagamento({ principalCentavos: '100', jurosVencidosCentavos: '0', pagamentoCentavos: '0', modo: null }), (e) => e.codigo === 'E_IMPUTACAO');
  assert.throws(() => m.calcularProRata({ competencia: '2024-09', tlPct: '0.676227', dias: '10', precisao: null }), (e) => e.codigo === 'E_SCHEMA');
});

test('M01..M07, M10, M11, M12: deposito informativo, Selic paga, centavos, Unicode, alocacao, dataBase/dataFinal, simulacao e corte', () => {
  // M01: deposito_garantia informativo nao altera arredondamento bcb_6_pct
  const B = {
    principalCentavos: '100000000',
    dataFinal: '2024-09-06',
    primeiroDiaJuros: D,
    regimePos: reg('somente_taxa_legal'),
  };
  const rSemDep = run(B, [tl('0.676227')], { precisaoProRata: 'bcb_6_pct' });
  const rComDep = run(
    { ...B, pagamentos: [pag(100, '2024-09-03', 'g', 'deposito_garantia')] },
    [tl('0.676227')],
    { precisaoProRata: 'bcb_6_pct' },
  );
  assert.equal(rSemDep.resumo.totalCentavos, '100135245');
  assert.equal(rComDep.resumo.totalCentavos, '100135245');
  assert.equal(rComDep.eventos.length, 1);

  // M02: pagamento de encargos Selic contabilizado em encargosSelicPagosCentavos
  const sel = { serie: 'BCB_SELIC_4390', mes: '2024-07', fonte: 'X', variacaoPct: '1' };
  const m02 = run(
    {
      dataBase: '2024-06-30',
      dataFinal: '2024-07-31',
      primeiroDiaCorrecao: '2024-07-01',
      primeiroDiaJuros: '2024-07-01',
      regimePre: reg('selic_tema_1368'),
      pagamentos: [pag(100, '2024-07-31')],
    },
    [sel],
  );
  assert.equal(m02.eventos[0].encargosSelicPagosCentavos, '100');
  assert.equal(m02.resumo.encargosSelicPagosCentavos, '100');

  // M03: conservacao de centavos em evento de pagamento (0.5 juros + 0.5 principal -> soma == 1)
  const m03 = run({
    principalCentavos: '50',
    primeiroDiaJuros: D,
    regimePos: reg('juros_contratual_ou_titulo', null, null, '1'),
    pagamentos: [pag(1)],
  });
  const ev03 = m03.eventos[0];
  const soma03 = BigInt(ev03.capitalPagoCentavos)
    + BigInt(ev03.jurosPagosCentavos)
    + BigInt(ev03.encargosSelicPagosCentavos)
    + BigInt(ev03.custasPagasCentavos)
    + BigInt(ev03.multaPagaCentavos)
    + BigInt(ev03.honorariosPagosCentavos)
    + BigInt(ev03.excedenteCentavos);
  assert.equal(soma03, 1n);

  // M04: ordenacao Unicode deterministica (U+E000 antes de U+10000 em Node e Python)
  const m04 = run({
    principalCentavos: '100',
    primeiroDiaJuros: D,
    regimePos: reg('juros_contratual_ou_titulo', null, null, '1'),
    pagamentos: [pag(1, F, '\u{10000}'), pag(1, F, '\uE000')],
  });
  assert.equal(m04.eventos[0].id, '\uE000');
  assert.equal(m04.eventos[1].id, '\u{10000}');

  // M05: alocacao_explicita funciona de ponta a ponta
  const m05 = run({
    primeiroDiaJuros: D,
    regimePos: reg('juros_contratual_ou_titulo', null, null, '1'),
    pagamentos: [pag(100, F, 'p', 'pagamento_voluntario', 'alocacao_explicita', { alocacao: { capitalCentavos: '60', jurosCentavos: '40' } })],
  });
  assert.equal(m05.eventos[0].capitalPagoCentavos, '60');
  assert.equal(m05.eventos[0].jurosPagosCentavos, '40');

  // M06: evento na dataBase com incluir_ambos ocorre apos os juros do dia (saldo = 10)
  const m06 = run({
    dataBase: D,
    dataFinal: D,
    convencaoDias: 'incluir_ambos',
    primeiroDiaJuros: D,
    regimePos: reg('juros_contratual_ou_titulo', null, null, '3'),
    pagamentos: [pag(10000, D)],
  });
  assert.equal(m06.resumo.totalCentavos, '10');

  // M07: evento na dataFinal excluida (incluir_inicio_excluir_fim) avanca dataFinalCalculada para 2024-09-02
  const m07 = run({
    dataBase: D,
    dataFinal: '2024-09-02',
    convencaoDias: 'incluir_inicio_excluir_fim',
    pagamentos: [pag(10, '2024-09-02')],
  });
  assert.equal(m07.resumo.totalCentavos, '9990');
  assert.equal(m07.dataFinalEncargos, '2024-09-01');
  assert.equal(m07.dataFinalCalculada, '2024-09-02');

  // M10: catalogo rejeita taxaMensalPct em IBGE_IPCA e campos conflitantes em SIMULADA
  assert.throws(
    () => m.validarCatalogo({ id: 'c', versao: '1', linhas: [{ serie: 'IBGE_IPCA', mes: '2024-09', fonte: 'X', taxaMensalPct: '1' }] }),
    (e) => e.codigo === 'E_SCHEMA',
  );
  assert.throws(
    () => m.validarCatalogo({ id: 'c', versao: '1', linhas: [{ serie: 'SIMULADA', mes: '2024-09', fonte: 'X', variacaoPct: '1', tlPct: '1.000000' }] }),
    (e) => e.codigo === 'E_SCHEMA',
  );

  // M11: simulacao_regulamentar calcula TL a partir de BCB_FATOR_SELIC + BCB_FATOR_IPCA15
  const m11 = run(
    { primeiroDiaJuros: D, regimePos: reg('somente_taxa_legal') },
    [
      { serie: 'BCB_FATOR_SELIC', mes: '2024-09', fonte: 'FS', fatorSelic: '1.00867512' },
      { serie: 'BCB_FATOR_IPCA15', mes: '2024-09', fonte: 'FI', fatorIpca15: '1.0019' },
    ],
    { indiceAusente: 'simulacao_regulamentar' },
  );
  assert.equal(m11.resumo.totalCentavos, '10068');
  assert.ok(m11.avisos.some((a) => a.codigo === 'A_TL_SIMULACAO_REGULAMENTAR'));

  // M12: corteInformacional rejeita serie oficial sem disponivelEm e para como parcial sob ate_ultima_publicacao
  assert.throws(
    () => run({ primeiroDiaCorrecao: D, regimePos: reg('somente_correcao', 'IBGE_IPCA'), corteInformacional: '2024-08-31' }, [ipca(10)]),
    (e) => e.codigo === 'E_INDICE_FUTURO',
  );
  const m12Parcial = run(
    { primeiroDiaCorrecao: D, regimePos: reg('somente_correcao', 'IBGE_IPCA'), corteInformacional: '2024-09-30' },
    [ipca(10, '2024-09', { disponivelEm: '2024-10-09' })],
    { indiceAusente: 'ate_ultima_publicacao' },
  );
  assert.equal(m12Parcial.estado, 'parcial');
  assert.equal(m12Parcial.resumo.totalCentavos, '10000');
});

test('Paridade byte a byte Node vs Python nos cenarios Red-Team (C01, C02, C03, M04, erros)', () => {
  const pyCmd = process.platform === 'win32' ? ['py', ['-3']] : ['python3', []];
  const probe = spawnSync(pyCmd[0], [...pyCmd[1], '--version']);
  if (probe.status !== 0) {
    if (process.env.REQUIRE_PYTHON === '1') assert.fail('Python indisponivel com REQUIRE_PYTHON=1');
    return;
  }
  const env = { ...process.env, PYTHONPATH: join(ROOT, 'python') };
  const tmp = mkdtempSync(join(tmpdir(), 'rt-14905-'));
  try {
    const cases = [
      buildCase({ art523: art523Obj('2024-09-15'), pagamentos: [pag(12000)] }),
      buildCase(
        { primeiroDiaCorrecao: D, regimePos: reg('somente_correcao', 'IBGE_IPCA'), pagamentos: [pag(4500)] },
        [ipca(-10)],
        { deflacao: 'preservar_nominal' },
      ),
      buildCase(
        { principalCentavos: '100', primeiroDiaJuros: D, regimePos: reg('juros_contratual_ou_titulo', null, null, '1'), pagamentos: [pag(1, F, '\u{10000}'), pag(1, F, '\uE000')] },
      ),
    ];
    cases.forEach((c, idx) => {
      const ePath = join(tmp, `e${idx}.json`);
      const cPath = join(tmp, `c${idx}.json`);
      writeFileSync(ePath, JSON.stringify(c.entrada), 'utf8');
      writeFileSync(cPath, JSON.stringify(c.cat), 'utf8');
      const rNode = spawnSync(process.execPath, [CLI, 'calcular', '--input', ePath, '--catalogo', cPath, '--json-compact'], { cwd: ROOT });
      const rPy = spawnSync(pyCmd[0], [...pyCmd[1], '-m', 'open_lei14905_juros_br', 'calcular', '--input', ePath, '--catalogo', cPath, '--json-compact'], { cwd: ROOT, env });
      assert.equal(rNode.status, 0, `case ${idx} node`);
      assert.equal(rPy.status, 0, `case ${idx} py`);
      assert.equal(Buffer.compare(rNode.stdout, rPy.stdout), 0, `case ${idx} exact bytes`);
    });

    // Paridade de erro em CLI: entrada [] (bonus __main__.py:198) e > MAX_SAFE_INTEGER (A10)
    const loneSurrJson = `"${String.fromCharCode(92)}ud800"`;
    for (const bad of ['[]', '{"x":9007199254740993}', '{"a":1,"a":{"z":2,"z":3}}', loneSurrJson]) {
      const rNode = spawnSync(process.execPath, [CLI, 'canonizar', '--input', '-', '--json-compact'], { cwd: ROOT, input: Buffer.from(bad, 'utf8') });
      const rPy = spawnSync(pyCmd[0], [...pyCmd[1], '-m', 'open_lei14905_juros_br', 'canonizar', '--input', '-', '--json-compact'], { cwd: ROOT, input: Buffer.from(bad, 'utf8'), env });
      assert.equal(rNode.status, rPy.status, `bad ${bad} status`);
      assert.equal(Buffer.compare(rNode.stderr, rPy.stderr), 0, `bad ${bad} stderr bytes`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Rejeita inteiro JSON de 5000 digitos com E_DECIMAL e stdin acima de 4 MiB com E_IO', () => {
  const huge = `{"x":${'9'.repeat(5000)}}`;
  assert.throws(() => m.parseJsonEstrito(huge), (e) => e.codigo === 'E_DECIMAL');

  const bigStdin = Buffer.alloc(4 * 1024 * 1024 + 64, 0x20);
  const res = spawnSync(process.execPath, [CLI, 'canonizar', '--input', '-', '--json-compact'], {
    cwd: ROOT,
    input: bigStdin,
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr.toString('utf8'), /E_IO/);
});
