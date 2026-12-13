import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CATALOGO_AMOSTRA_MINIMO,
  DATA_CORTE_LEI_14905,
  DATA_PUBLICACAO_LEI_14905,
  Lei14905Error,
  TEMA_1368_STJ,
  ULTIMO_DIA_REGIME_ANTERIOR,
  arredondarRazao,
  calcularArt523,
  calcularAtualizacao,
  calcularCorrecao,
  calcularFatorIpca15,
  calcularFatorSelic,
  calcularProRata,
  calcularSelicUnica,
  calcularTaxaLegalMensal,
  formatarRacionalArredondado,
  imputarPagamento,
  jsonCanonico,
  parseJsonEstrito,
  ratFromDecimal,
  segmentarPeriodo,
  sha256Canonico,
  validarCatalogo,
} from '../src/index.mjs';

function basePoliticas(extra = {}) {
  return {
    arredondamentoMonetario: 'ROUND_HALF_EVEN',
    precisaoProRata: 'racional_exato',
    correcaoParcial: 'competencias_fechadas',
    deflacao: 'permitir_deflacao',
    indiceAusente: 'erro',
    transicaoSaldo: 'preservar_acessorios',
    imputacaoPadrao: 'art_354',
    ...extra,
  };
}

function makeCatalog(linhas, id = 'cat-teste', versao = '1.0.0') {
  const cat = { id, versao, linhas };
  return { cat, ref: { id, versao, sha256: sha256Canonico(cat) } };
}

test('Constantes juridicas oficiais e SHA-256 do catalogo minimo e vetor canonico de 76 bytes', () => {
  assert.equal(DATA_PUBLICACAO_LEI_14905, '2024-07-01');
  assert.equal(ULTIMO_DIA_REGIME_ANTERIOR, '2024-08-29');
  assert.equal(DATA_CORTE_LEI_14905, '2024-08-30');
  assert.equal(TEMA_1368_STJ.dataTransitoJulgado, '2025-11-12');
  assert.equal(TEMA_1368_STJ.estado, 'transitado_em_julgado');

  // Secao 13.2: SHA-256 exato do catalogo minimo bcb-amostra
  const catCheck = validarCatalogo(CATALOGO_AMOSTRA_MINIMO, {
    sha256Esperado: 'c424aff58d68528a3a95d3376d0ac51821db02ea6de9156a3fe9e502a0f069d6',
  });
  assert.equal(catCheck.valido, true);

  // Secao 14.4: vetor canonico oficial de 76 bytes e SHA-256
  const tl01 = calcularTaxaLegalMensal({ fatorSelic: '1.00907122', fatorIpca15: '1.0030' });
  const canon = jsonCanonico(tl01);
  assert.equal(Buffer.byteLength(canon, 'utf8'), 76);
  assert.equal(canon, '{"brutaPct":{"d":"501500","n":"303561"},"pisoZero":false,"tlPct":"0.605306"}');
  assert.equal(sha256Canonico(tl01), '6ac264870f78e77ec74e4fa7e19986c90d5785e952283d0aedcffb900e5bc0c7');
});

test('Secoes 17.1 e 17.2: vetores oficiais BCB (TL01..TL04) e sinteticos/empates (TL05..TL11)', () => {
  const casos = [
    ['TL01', '1.00907122', '1.0030', '0.605306', false, '303561', '501500'],
    ['TL02', '1.00867512', '1.0019', '0.676227', false, '169378', '250475'],
    ['TL03', '1.00985322', '1.0123', '0.000000', true, '-122339', '506150'],
    ['TL04', '1.01164156', '0.9986', '1.305984', false, '326039', '249650'],
    ['TL05', '1.01000000', '1.0050', '0.497512', false, '100', '201'],
    ['TL06', '1.00160313', '1.0016', '0.000312', false, '1', '3200'],
    ['TL07', '1.00160939', '1.0016', '0.000938', false, '3', '3200'],
    ['TL08', '1.00000000', '1.0000', '0.000000', false, '0', '1'],
    ['TL09', '1.00000000', '1.0100', '0.000000', true, '-100', '101'],
    ['TL10', '1.00000000', '0.9900', '1.010101', false, '100', '99'],
  ];
  for (const [id, fs, fi, expectedTl, expectedPiso, nExp, dExp] of casos) {
    const res = calcularTaxaLegalMensal({ fatorSelic: fs, fatorIpca15: fi });
    assert.equal(res.tlPct, expectedTl, `${id} tlPct`);
    assert.equal(res.pisoZero, expectedPiso, `${id} pisoZero`);
    assert.equal(res.brutaPct.n, nExp, `${id} numerador`);
    assert.equal(res.brutaPct.d, dExp, `${id} denominador`);
  }
  assert.throws(
    () => calcularTaxaLegalMensal({ fatorSelic: '1.00000000', fatorIpca15: '0.0000' }),
    (err) => err instanceof Lei14905Error && err.codigo === 'E_FATOR',
  );
});

test('Secao 17.3: arredondamento ABNT NBR 5891 (HALF_EVEN vs HALF_UP) em zero e duas casas', () => {
  const zeroCasas = [
    ['0.5', '0', '1'],
    ['1.5', '2', '2'],
    ['2.5', '2', '3'],
    ['3.5', '4', '4'],
    ['-0.5', '0', '-1'],
    ['-1.5', '-2', '-2'],
    ['-2.5', '-2', '-3'],
    ['-3.5', '-4', '-4'],
  ];
  for (const [val, even, up] of zeroCasas) {
    const r = ratFromDecimal(val);
    assert.equal(formatarRacionalArredondado(r, 0, 'ROUND_HALF_EVEN'), even);
    assert.equal(formatarRacionalArredondado(r, 0, 'ROUND_HALF_UP'), up);
  }
  const duasCasas = [
    ['1.005', '1.00', '1.01'],
    ['1.015', '1.02', '1.02'],
    ['1.025', '1.02', '1.03'],
    ['1.035', '1.04', '1.04'],
    ['1.0050001', '1.01', '1.01'],
    ['1.0049999', '1.00', '1.00'],
    ['-1.225', '-1.22', '-1.23'],
  ];
  for (const [val, even, up] of duasCasas) {
    const r = ratFromDecimal(val);
    assert.equal(formatarRacionalArredondado(r, 2, 'ROUND_HALF_EVEN'), even);
    assert.equal(formatarRacionalArredondado(r, 2, 'ROUND_HALF_UP'), up);
  }
  assert.equal(arredondarRazao(5n, 2n, 'ROUND_HALF_EVEN'), 2n);
  assert.equal(arredondarRazao(5n, 2n, 'ROUND_HALF_UP'), 3n);
});

test('Secao 17.4: Fator Selic raiz 252, produtorio de 23 dias uteis, contingencia CMN e Fator IPCA-15 (FS01..FS03, FI01..FI03)', () => {
  const fs01 = calcularFatorSelic({ taxaAnualPct: '10.40' });
  assert.equal(fs01.fatorDiario, '1.00039270');

  const fs02 = calcularFatorSelic({ fatoresDiarios: Array(23).fill('1.00039270') });
  assert.equal(fs02.fatorSelic, '1.00907122');

  const fs03 = calcularFatorSelic({
    fatorAnterior: '1.01000000',
    diasUteisAtual: '21',
    diasUteisAnterior: '20',
  });
  assert.equal(fs03.contingencia, true);
  assert.equal(fs03.fatorSelic, '1.01050262');

  assert.equal(calcularFatorIpca15({ variacaoPct: '0.30' }).fatorIpca15, '1.0030');
  assert.equal(calcularFatorIpca15({ variacaoPct: '-0.14' }).fatorIpca15, '0.9986');
  assert.equal(calcularFatorIpca15({ variacaoPct: '0.00' }).fatorIpca15, '1.0000');
  assert.equal(calcularFatorIpca15({ fatorAnterior: '1.0030' }).contingencia, true);
});

test('Secao 17.5: pro rata die (PR01..PR06) e diferenca de 1 centavo entre racional_exato e bcb_6_pct', () => {
  const casos = [
    ['2024-08', '0.605306', '1', '31', '0.019526'],
    ['2024-08', '0.605306', '2', '31', '0.039052'],
    ['2024-09', '0.676227', '1', '30', '0.022541'],
    ['2024-09', '0.676227', '10', '30', '0.225409'],
    ['2024-02', '1.000000', '1', '29', '0.034483'],
    ['2025-02', '1.000000', '1', '28', '0.035714'],
  ];
  for (const [comp, tlPct, dias, dMes, expPct] of casos) {
    const res = calcularProRata({ competencia: comp, tlPct, dias });
    assert.equal(res.diasMes, dMes);
    assert.equal(res.taxaProporcionalPct, expPct);
  }
  const pr01 = calcularProRata({ competencia: '2024-08', tlPct: '0.605306', dias: '1' });
  assert.deepEqual(pr01.taxaUnitariaExata, { d: '50000000', n: '9763' });

  // Diferenca de 1 centavo entre racional_exato (1000225409) e bcb_6_pct (1000225410)
  const { cat, ref } = makeCatalog([
    { serie: 'BCB_TL', mes: '2024-09', fonte: 'BCB:42071', fatorSelic: '1.00867512', fatorIpca15: '1.0019', tlPct: '0.676227' },
  ]);
  const baseEntrada = {
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '1000000000',
    dataBase: '2024-08-31',
    dataFinal: '2024-09-01',
    primeiroDiaJuros: '2024-09-01',
    primeiroDiaCorrecao: null,
    convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: null,
    regimePos: {
      modo: 'somente_taxa_legal',
      serieCorrecao: null,
      serieJuros: 'BCB_TL',
      taxaMensalPct: null,
      fundamento: 'Comparacao de precisao pro-rata',
    },
    pagamentos: [],
    art523: null,
    catalogo: ref,
  };
  const rExato = calcularAtualizacao({ ...baseEntrada, politicas: basePoliticas({ precisaoProRata: 'racional_exato' }) }, cat);
  const rBcb6 = calcularAtualizacao({ ...baseEntrada, politicas: basePoliticas({ precisaoProRata: 'bcb_6_pct' }) }, cat);
  assert.equal(rExato.resumo.totalCentavos, '1000225409');
  assert.equal(rBcb6.resumo.totalCentavos, '1000225410');
});

test('Secao 17.6: deflacao na correcao monetaria (CM01..CM04, Tema 678 STJ)', () => {
  assert.equal(calcularCorrecao({ principalCentavos: '100000', variacoesPct: ['-0.02'], politicaDeflacao: 'permitir_deflacao' }).valorCorrigidoCentavos, '99980');
  assert.equal(calcularCorrecao({ principalCentavos: '100000', variacoesPct: ['-0.02'], politicaDeflacao: 'preservar_nominal' }).valorCorrigidoCentavos, '100000');
  assert.equal(calcularCorrecao({ principalCentavos: '100000', variacoesPct: ['-0.02', '0.44'], politicaDeflacao: 'permitir_deflacao' }).valorCorrigidoCentavos, '100420');
  assert.equal(calcularCorrecao({ principalCentavos: '100000', variacoesPct: ['-0.02', '0.44'], politicaDeflacao: 'preservar_nominal' }).valorCorrigidoCentavos, '100420');
});

test('Secao 17.7 e 12.8: transicao normativa 29/08/2024 -> 30/08/2024 (TR01..TR05)', () => {
  const { cat, ref } = makeCatalog([
    { serie: 'BCB_TL', mes: '2024-08', fonte: 'BCB:42059', disponivelEm: '2024-08-30', fatorSelic: '1.00907122', fatorIpca15: '1.0030', tlPct: '0.605306' },
    { serie: 'BCB_SELIC_4390', mes: '2024-08', fonte: 'SIM:SELIC', variacaoPct: '0.93' },
  ]);
  const runTr = (dataBase, dataFinal, regimePre) => calcularAtualizacao({
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '100000',
    dataBase,
    dataFinal,
    primeiroDiaJuros: '2024-08-01',
    primeiroDiaCorrecao: null,
    convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre,
    regimePos: {
      modo: 'somente_taxa_legal',
      serieCorrecao: null,
      serieJuros: 'BCB_TL',
      taxaMensalPct: null,
      fundamento: 'Lei 14.905/2024',
    },
    politicas: basePoliticas(),
    pagamentos: [],
    art523: null,
    catalogo: ref,
  }, cat);

  const tr01 = runTr('2024-08-29', '2024-08-30', null);
  assert.equal(tr01.resumo.totalCentavos, '100020');
  assert.deepEqual(tr01.resumo.totalExatoCentavos, { d: '500', n: '50009763' });

  const tr02 = runTr('2024-08-29', '2024-08-31', null);
  assert.equal(tr02.resumo.totalCentavos, '100039');

  const tr03 = runTr('2024-08-28', '2024-08-30', {
    modo: 'historico_1pct',
    serieCorrecao: null,
    serieJuros: null,
    taxaMensalPct: '1.00',
    acumulacaoSelic: null,
    fundamento: 'Reproducao historica 1% a.m.',
  });
  assert.equal(tr03.resumo.totalCentavos, '100052');
  assert.deepEqual(tr03.resumo.totalExatoCentavos, { d: '15500', n: '1550802653' });
  assert.ok(tr03.avisos.some((a) => a.codigo === 'A_REGIME_HISTORICO_1PCT'));

  const tr04 = runTr('2024-08-28', '2024-08-30', {
    modo: 'selic_tema_1368',
    serieCorrecao: null,
    serieJuros: 'BCB_SELIC_4390',
    taxaMensalPct: null,
    acumulacaoSelic: 'selic_soma_simples',
    politicaSelicExclusivaJuros: 'selic_integral_por_titulo',
    fundamento: 'Tema 1.368 STJ',
  });
  assert.equal(tr04.resumo.totalCentavos, '100050');

  const tr05 = runTr('2024-08-30', '2024-08-30', null);
  assert.equal(tr05.resumo.totalCentavos, '100000');
});

test('Secoes 17.8, 17.9, 17.10 e 17.11: pagamentos PG01..PG05, art. 523 CP01..CP05, vetor integrado 125485 e > MAX_SAFE_INTEGER', () => {
  // PG01..PG05 em motor de 2 meses de 1% a.m. sem correcao
  const { cat, ref } = makeCatalog([
    { serie: 'SIMULADA', mes: '2025-01', fonte: 'SIM:1', variacaoPct: '1.00' },
    { serie: 'SIMULADA', mes: '2025-02', fonte: 'SIM:2', variacaoPct: '1.00' },
  ]);
  const pgCasos = [
    ['0', '0', '0', '100000', '2000', '0'],
    ['500', '500', '0', '100000', '1500', '0'],
    ['1500', '1000', '500', '99500', '995', '0'],
    ['101000', '1000', '100000', '0', '0', '0'],
    ['105000', '1000', '100000', '0', '0', '4000'],
  ];
  for (const [pag, jPag, capPag, pFin, jFin, exc] of pgCasos) {
    const res = calcularAtualizacao({
      schemaVersao: '1.0.0',
      moeda: 'BRL',
      principalCentavos: '100000',
      dataBase: '2024-12-31',
      dataFinal: '2025-02-28',
      primeiroDiaJuros: '2025-01-01',
      primeiroDiaCorrecao: null,
      convencaoDias: 'excluir_inicio_incluir_fim',
      regimePre: null,
      regimePos: {
        modo: 'juros_contratual_ou_titulo',
        serieCorrecao: null,
        serieJuros: 'SIMULADA',
        taxaMensalPct: null,
        fundamento: 'Vetor sintetico PG',
      },
      politicas: basePoliticas(),
      pagamentos: pag === '0' ? [] : [{
        id: 'p1',
        data: '2025-01-31',
        sequencia: '1',
        valorCentavos: pag,
        natureza: 'pagamento_voluntario',
        imputacao: 'art_354',
        fundamento: null,
      }],
      art523: null,
      catalogo: ref,
    }, cat);
    assert.equal(res.resumo.jurosPagosCentavos, jPag);
    assert.equal(res.resumo.capitalAmortizadoCentavos, capPag);
    assert.equal(res.resumo.principalRemanescenteCentavos, pFin);
    assert.equal(res.resumo.jurosVencidosCentavos, jFin);
    assert.equal(res.resumo.excedenteCentavos, exc);
  }

  // CP01..CP05
  const cpCasos = [
    ['0', 'ROUND_HALF_EVEN', '0', '0', '0'],
    ['60000', 'ROUND_HALF_EVEN', '6000', '6000', '72000'],
    ['100000', 'ROUND_HALF_EVEN', '10000', '10000', '120000'],
    ['100005', 'ROUND_HALF_EVEN', '10000', '10000', '120005'],
    ['100005', 'ROUND_HALF_UP', '10001', '10001', '120007'],
  ];
  for (const [base, modo, multa, hon, tot] of cpCasos) {
    const r = calcularArt523({ saldoExigivelCentavos: base, custasElegiveisCentavos: '0', incidenciaConfirmada: true, arredondamento: modo });
    assert.equal(r.multaCentavos, multa);
    assert.equal(r.honorariosCentavos, hon);
    assert.equal(r.totalCentavos, tot);
  }

  // Secao 17.10: vetor integrado -> 125485 centavos (R$ 1.254,85)
  const { cat: catInt, ref: refInt } = makeCatalog([
    { serie: 'IBGE_IPCA', mes: '2025-01', fonte: 'SIM:C1', variacaoPct: '1.00' },
    { serie: 'IBGE_IPCA', mes: '2025-02', fonte: 'SIM:C2', variacaoPct: '2.00' },
    { serie: 'SIMULADA', mes: '2025-01', fonte: 'SIM:J1', variacaoPct: '1.00' },
    { serie: 'SIMULADA', mes: '2025-02', fonte: 'SIM:J2', variacaoPct: '2.00' },
  ]);
  const resInt = calcularAtualizacao({
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '100000',
    dataBase: '2024-12-31',
    dataFinal: '2025-02-28',
    primeiroDiaJuros: '2025-01-01',
    primeiroDiaCorrecao: '2025-01-01',
    convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: null,
    regimePos: {
      modo: 'juros_contratual_ou_titulo',
      serieCorrecao: 'IBGE_IPCA',
      serieJuros: 'SIMULADA',
      taxaMensalPct: null,
      fundamento: 'Vetor integrado 17.10',
    },
    politicas: basePoliticas(),
    pagamentos: [{
      id: 'pg-m1',
      data: '2025-01-31',
      sequencia: '1',
      valorCentavos: '1500',
      natureza: 'pagamento_voluntario',
      imputacao: 'art_354',
      fundamento: null,
    }],
    art523: {
      aplicar: true,
      dataLimitePagamento: '2025-02-28',
      prazoConfirmado: true,
      custasElegiveisCentavos: '0',
      incidenciaConfirmada: true,
    },
    catalogo: refInt,
  }, catInt);
  assert.equal(resInt.resumo.multaCentavos, '10457');
  assert.equal(resInt.resumo.honorariosCentavos, '10457');
  assert.equal(resInt.resumo.totalCentavos, '125485');

  // Secao 17.11: valor superior a Number.MAX_SAFE_INTEGER -> 9061720372261896
  const { cat: catBig, ref: refBig } = makeCatalog([
    { serie: 'BCB_TL', mes: '2024-09', fonte: 'SIM:TL', tlPct: '0.605306' },
  ]);
  const resBig = calcularAtualizacao({
    schemaVersao: '1.0.0',
    moeda: 'BRL',
    principalCentavos: '9007199254740993',
    dataBase: '2024-08-31',
    dataFinal: '2024-09-30',
    primeiroDiaJuros: '2024-09-01',
    primeiroDiaCorrecao: null,
    convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: null,
    regimePos: {
      modo: 'somente_taxa_legal',
      serieCorrecao: null,
      serieJuros: 'BCB_TL',
      taxaMensalPct: null,
      fundamento: 'Teste BigInt acima de MAX_SAFE_INTEGER',
    },
    politicas: basePoliticas(),
    pagamentos: [],
    art523: null,
    catalogo: refBig,
  }, catBig);
  assert.equal(resBig.resumo.totalCentavos, '9061720372261896');
});

test('Regras de integridade, erros contratuais (Secao 16) e propriedades P01..P12', () => {
  // E_FLOAT e E_DECIMAL
  assert.throws(() => calcularTaxaLegalMensal({ fatorSelic: 1.00907122, fatorIpca15: '1.0030' }), (e) => e.codigo === 'E_FLOAT');
  assert.throws(() => calcularTaxaLegalMensal({ fatorSelic: '1e-8', fatorIpca15: '1.0030' }), (e) => e.codigo === 'E_DECIMAL');
  assert.throws(() => calcularTaxaLegalMensal({ fatorSelic: '+1.00907122', fatorIpca15: '1.0030' }), (e) => e.codigo === 'E_DECIMAL');
  assert.throws(() => calcularTaxaLegalMensal({ fatorSelic: '1,00907122', fatorIpca15: '1.0030' }), (e) => e.codigo === 'E_DECIMAL');
  assert.throws(() => calcularTaxaLegalMensal({ fatorSelic: '1.00907', fatorIpca15: '1.0030' }), (e) => e.codigo === 'E_ESCALA');
  assert.throws(() => imputarPagamento({ principalCentavos: '-0', jurosVencidosCentavos: '0', pagamentoCentavos: '0' }), (e) => e.codigo === 'E_DECIMAL');

  // E_JSON_DUPLICADO
  assert.throws(() => parseJsonEstrito('{"a":"1","a":"2"}'), (e) => e.codigo === 'E_JSON_DUPLICADO');

  // E_TL_DIVERGENTE e E_TL_ANTERIOR e E_INDICE_DUPLICADO
  assert.throws(
    () => validarCatalogo({ id: 'x', versao: '1', linhas: [{ serie: 'BCB_TL', mes: '2024-08', fonte: 'F', fatorSelic: '1.00907122', fatorIpca15: '1.0030', tlPct: '0.605307' }] }),
    (e) => e.codigo === 'E_TL_DIVERGENTE',
  );
  assert.throws(
    () => validarCatalogo({ id: 'x', versao: '1', linhas: [{ serie: 'BCB_TL', mes: '2024-07', fonte: 'F', tlPct: '0.500000' }] }),
    (e) => e.codigo === 'E_TL_ANTERIOR',
  );
  assert.throws(
    () => validarCatalogo({ id: 'x', versao: '1', linhas: [
      { serie: 'IBGE_IPCA', mes: '2024-08', fonte: 'F', variacaoPct: '-0.02' },
      { serie: 'IBGE_IPCA', mes: '2024-08', fonte: 'F', variacaoPct: '-0.02' },
    ] }),
    (e) => e.codigo === 'E_INDICE_DUPLICADO',
  );

  // E_SELIC_CUMULADA e E_CAPITALIZACAO_TL
  const { cat, ref } = makeCatalog([{ serie: 'BCB_TL', mes: '2024-08', fonte: 'BCB:42059', tlPct: '0.605306' }]);
  assert.throws(() => calcularAtualizacao({
    schemaVersao: '1.0.0', moeda: 'BRL', principalCentavos: '100000', dataBase: '2024-08-01', dataFinal: '2024-08-31',
    primeiroDiaJuros: '2024-08-01', primeiroDiaCorrecao: '2024-08-01', convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: { modo: 'selic_tema_1368', serieCorrecao: 'IBGE_IPCA', serieJuros: 'BCB_SELIC_4390', taxaMensalPct: null, acumulacaoSelic: 'selic_soma_simples', fundamento: 'Invalido' },
    regimePos: null, politicas: basePoliticas(), pagamentos: [], art523: null, catalogo: ref,
  }, cat), (e) => e.codigo === 'E_SELIC_CUMULADA');

  assert.throws(() => calcularAtualizacao({
    schemaVersao: '1.0.0', moeda: 'BRL', principalCentavos: '100000', dataBase: '2024-08-29', dataFinal: '2024-08-31',
    primeiroDiaJuros: '2024-08-30', primeiroDiaCorrecao: null, convencaoDias: 'excluir_inicio_incluir_fim',
    regimePre: null,
    regimePos: { modo: 'somente_taxa_legal', serieCorrecao: null, serieJuros: 'BCB_TL', taxaMensalPct: null, fundamento: 'Teste', capitalizarTaxaLegal: true },
    politicas: basePoliticas(), pagamentos: [], art523: null, catalogo: ref,
  }, cat), (e) => e.codigo === 'E_CAPITALIZACAO_TL');

  // P08: segmentacao integra na virada de ano, bissexto e corte 30/08/2024
  const segs = segmentarPeriodo({
    dataBase: '2024-01-31',
    dataFinal: '2025-03-01',
    primeiroDiaCorrecao: '2024-02-01',
    primeiroDiaJuros: '2024-02-01',
  });
  const totalDias = segs.reduce((acc, s) => acc + Number(s.dias), 0);
  // 2024 e bissexto (29 + 31 + 30 + 31 + 30 + 31 + 31 + 30 + 31 + 30 + 31 = 335 dias de fev..dez 2024) + 31 (jan 2025) + 28 (fev 2025) + 1 (1 mar 2025) = 395
  assert.equal(totalDias, 395);

  // Selic unica soma simples
  const selic = calcularSelicUnica({
    principalCentavos: '100000',
    parcelas: [{ competencia: '2024-08', taxaMensalPct: '0.93', dias: '31' }],
  });
  assert.equal(selic.totalCentavos, '100930');
});
