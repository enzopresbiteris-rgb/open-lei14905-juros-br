import {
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
} from './constantes.mjs';
import {
  competenciaDeData,
  dataParaOrdinal,
  parseCompetencia,
  parseDataIso,
  segmentarPeriodo,
} from './calendario.mjs';
import { sha256Canonico } from './canonical-json.mjs';
import { buscarRegistroCatalogo, ehTextoNaoVazio, indexarCatalogo, validarCatalogo } from './catalogo.mjs';
import { criarErro } from './erros.mjs';
import {
  RAT_UM,
  RAT_ZERO,
  arredondarRacionalParaInteiro,
  arredondarRazao,
  parseDecimalParaEscala,
  rat,
  ratAdd,
  ratCmp,
  ratDiv,
  ratFromDecimal,
  ratMax,
  ratMin,
  ratMul,
  ratSub,
  ratToJson,
  validarCentavosStr,
  validarInteiroStr,
} from './racional.mjs';
import { calcularProRata, calcularTaxaLegalMensal } from './taxa-legal.mjs';

const ENTRADA_KEYS = new Set([
  'schemaVersao',
  'moeda',
  'principalCentavos',
  'dataBase',
  'dataFinal',
  'primeiroDiaJuros',
  'primeiroDiaCorrecao',
  'convencaoDias',
  'regimePre',
  'regimePos',
  'politicas',
  'pagamentos',
  'art523',
  'catalogo',
  'corteInformacional',
]);

const ENTRADA_REQUIRED_KEYS = [
  'schemaVersao',
  'moeda',
  'principalCentavos',
  'dataBase',
  'dataFinal',
  'primeiroDiaJuros',
  'primeiroDiaCorrecao',
  'convencaoDias',
  'regimePre',
  'regimePos',
  'politicas',
  'pagamentos',
  'art523',
  'catalogo',
];

const REGIME_PRE_KEYS = new Set([
  'modo',
  'serieCorrecao',
  'serieJuros',
  'taxaMensalPct',
  'acumulacaoSelic',
  'politicaSelicExclusivaJuros',
  'fundamento',
]);
const REGIME_POS_KEYS = new Set([
  'modo',
  'serieCorrecao',
  'serieJuros',
  'taxaMensalPct',
  'fundamento',
  'capitalizarTaxaLegal',
]);
const POLITICAS_KEYS = new Set([
  'arredondamentoMonetario',
  'precisaoProRata',
  'correcaoParcial',
  'deflacao',
  'indiceAusente',
  'transicaoSaldo',
  'imputacaoPadrao',
]);
const PAGAMENTO_KEYS = new Set(['id', 'data', 'sequencia', 'valorCentavos', 'natureza', 'imputacao', 'alocacao', 'fundamento']);
const ALOCACAO_EVENTO_KEYS = new Set([
  'capitalCentavos',
  'jurosCentavos',
  'encargosSelicCentavos',
  'custasCentavos',
  'multaCentavos',
  'honorariosCentavos',
]);
const ART523_KEYS = new Set(['aplicar', 'dataLimitePagamento', 'prazoConfirmado', 'custasElegiveisCentavos', 'incidenciaConfirmada']);
const REF_CATALOGO_KEYS = new Set(['id', 'versao', 'sha256']);

function verificarObjetoEstreito(obj, allowedKeys, campo) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw criarErro('E_SCHEMA', 'Objeto JSON esperado.', { campo });
  }
  for (const k of Object.keys(obj)) {
    if (!allowedKeys.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido no contrato.', { campo: `${campo}/${k}` });
    }
  }
}

function compararUnicode(a, b) {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function obterCampoOpcional(obj, key, defaultValue) {
  return Object.hasOwn(obj, key) ? obj[key] : defaultValue;
}

function reconciliarRubricasCentavos(totalInt, paresExatos) {
  const itens = paresExatos.map(([nome, r], idx) => {
    const q = r.n / r.d;
    const rem = rat(r.n % r.d, r.d);
    return { nome, idx, q, rem };
  });
  let soma = 0n;
  for (const it of itens) soma += it.q;
  const diff = Number(totalInt - soma);
  if (diff > 0) {
    const ordenados = [...itens].sort((a, b) => {
      const cmp = ratCmp(b.rem, a.rem);
      if (cmp !== 0) return cmp;
      return a.idx - b.idx;
    });
    for (let i = 0; i < diff && i < ordenados.length; i += 1) {
      ordenados[i].q += 1n;
    }
  }
  const mapa = {};
  for (const it of itens) {
    mapa[it.nome] = it.q.toString();
  }
  return mapa;
}

export function calcularCorrecao(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularCorrecao deve ser objeto.');
  }
  const allowed = new Set(['principalCentavos', 'variacoesPct', 'coeficienteInicial', 'coeficienteFinal', 'politicaDeflacao', 'arredondamento']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularCorrecao.', { campo: `/${k}` });
    }
  }
  const principal = validarCentavosStr(entrada.principalCentavos, '/principalCentavos');
  const politicaDeflacao = obterCampoOpcional(entrada, 'politicaDeflacao', 'permitir_deflacao');
  if (typeof politicaDeflacao !== 'string' || !POLITICAS_DEFLACAO.includes(politicaDeflacao)) {
    throw criarErro('E_SCHEMA', 'politicaDeflacao invalida.', { campo: '/politicaDeflacao' });
  }
  const arredondamento = obterCampoOpcional(entrada, 'arredondamento', 'ROUND_HALF_EVEN');
  if (typeof arredondamento !== 'string' || !MODOS_ARREDONDAMENTO.includes(arredondamento)) {
    throw criarErro('E_ROUNDING_MODE', 'Modo de arredondamento invalido.', { campo: '/arredondamento' });
  }

  const temVar = Object.hasOwn(entrada, 'variacoesPct') && entrada.variacoesPct !== null;
  const temCoef = (Object.hasOwn(entrada, 'coeficienteInicial') && entrada.coeficienteInicial !== null)
    || (Object.hasOwn(entrada, 'coeficienteFinal') && entrada.coeficienteFinal !== null);

  if (temVar && temCoef) {
    throw criarErro('E_SCHEMA', 'variacoesPct e coeficienteInicial/coeficienteFinal sao mutuamente exclusivos.');
  }

  let fatorAcumulado = RAT_UM;
  if (temVar) {
    if (!Array.isArray(entrada.variacoesPct)) {
      throw criarErro('E_SCHEMA', 'variacoesPct deve ser lista.', { campo: '/variacoesPct' });
    }
    for (let i = 0; i < entrada.variacoesPct.length; i += 1) {
      const vRat = ratFromDecimal(entrada.variacoesPct[i], { campo: `/variacoesPct[${i}]`, permitirNegativo: true });
      const fatorMes = ratAdd(RAT_UM, ratDiv(vRat, rat(100n, 1n)));
      if (fatorMes.n <= 0n) {
        throw criarErro('E_FATOR', 'Variacao mensal produz fator nao positivo.', { campo: `/variacoesPct[${i}]` });
      }
      fatorAcumulado = ratMul(fatorAcumulado, fatorMes);
    }
  } else if (temCoef) {
    if (!Object.hasOwn(entrada, 'coeficienteInicial') || !Object.hasOwn(entrada, 'coeficienteFinal')) {
      throw criarErro('E_SCHEMA', 'Informe ambos coeficienteInicial e coeficienteFinal.');
    }
    const cIni = ratFromDecimal(entrada.coeficienteInicial, { campo: '/coeficienteInicial', permitirNegativo: false });
    const cFim = ratFromDecimal(entrada.coeficienteFinal, { campo: '/coeficienteFinal', permitirNegativo: false });
    if (cIni.n <= 0n || cFim.n <= 0n) {
      throw criarErro('E_FATOR', 'Coeficientes devem ser estritamente positivos.');
    }
    fatorAcumulado = ratDiv(cFim, cIni);
  } else {
    throw criarErro('E_SCHEMA', 'Informe variacoesPct ou par coeficienteInicial/coeficienteFinal.');
  }

  const fatorEfetivo = politicaDeflacao === 'preservar_nominal' && ratCmp(fatorAcumulado, RAT_UM) < 0
    ? RAT_UM
    : fatorAcumulado;
  const valorExato = ratMul(rat(principal, 1n), fatorEfetivo);
  const valorCorrigidoCentavos = arredondarRacionalParaInteiro(valorExato, 0, arredondamento);
  const correcaoCentavos = valorCorrigidoCentavos - principal;

  return {
    correcaoCentavos: correcaoCentavos.toString(),
    fatorAcumulado: ratToJson(fatorAcumulado),
    fatorEfetivo: ratToJson(fatorEfetivo),
    principalOriginalCentavos: principal.toString(),
    valorCorrigidoCentavos: valorCorrigidoCentavos.toString(),
    valorExatoCentavos: ratToJson(valorExato),
  };
}

export function calcularSelicUnica(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularSelicUnica deve ser objeto.');
  }
  const allowed = new Set(['principalCentavos', 'parcelas', 'arredondamento']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularSelicUnica.', { campo: `/${k}` });
    }
  }
  const principal = validarCentavosStr(entrada.principalCentavos, '/principalCentavos');
  const arredondamento = obterCampoOpcional(entrada, 'arredondamento', 'ROUND_HALF_EVEN');
  if (typeof arredondamento !== 'string' || !MODOS_ARREDONDAMENTO.includes(arredondamento)) {
    throw criarErro('E_ROUNDING_MODE', 'Modo de arredondamento invalido.', { campo: '/arredondamento' });
  }
  if (!Array.isArray(entrada.parcelas)) {
    throw criarErro('E_SCHEMA', 'parcelas deve ser lista.', { campo: '/parcelas' });
  }
  const diasAcumPorComp = new Map();
  let somaUnitaria = RAT_ZERO;
  for (let i = 0; i < entrada.parcelas.length; i += 1) {
    const p = entrada.parcelas[i];
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw criarErro('E_SCHEMA', 'Parcela Selic deve ser objeto.', { campo: `/parcelas[${i}]` });
    }
    for (const k of Object.keys(p)) {
      if (!['competencia', 'taxaMensalPct', 'dias'].includes(k)) {
        throw criarErro('E_SCHEMA', 'Campo nao reconhecido na parcela Selic.', { campo: `/parcelas[${i}]/${k}` });
      }
    }
    const { diasMes } = parseCompetencia(p.competencia, `/parcelas[${i}]/competencia`);
    const taxaPct = ratFromDecimal(p.taxaMensalPct, { campo: `/parcelas[${i}]/taxaMensalPct`, permitirNegativo: false });
    const diasRaw = Object.hasOwn(p, 'dias') ? p.dias : String(diasMes);
    const dias = validarInteiroStr(diasRaw, { campo: `/parcelas[${i}]/dias`, permitirNegativo: false });
    const prevDias = diasAcumPorComp.get(p.competencia) ?? 0n;
    const totalComp = prevDias + dias;
    if (totalComp > BigInt(diasMes)) {
      throw criarErro('E_PERIODO', 'Soma de dias excede os dias da competencia.', { campo: `/parcelas[${i}]/dias`, competencia: p.competencia });
    }
    diasAcumPorComp.set(p.competencia, totalComp);
    const unitaria = ratMul(ratDiv(taxaPct, rat(100n, 1n)), rat(dias, BigInt(diasMes)));
    somaUnitaria = ratAdd(somaUnitaria, unitaria);
  }
  const pRat = rat(principal, 1n);
  const encargosExatos = ratMul(pRat, somaUnitaria);
  const totalExato = ratAdd(pRat, encargosExatos);
  const totalCentavos = arredondarRacionalParaInteiro(totalExato, 0, arredondamento);
  const encargosCentavos = totalCentavos - principal;
  return {
    encargosSelicCentavos: encargosCentavos.toString(),
    principalOriginalCentavos: principal.toString(),
    taxaAcumuladaUnitaria: ratToJson(somaUnitaria),
    totalCentavos: totalCentavos.toString(),
    totalExatoCentavos: ratToJson(totalExato),
  };
}

export function imputarPagamento(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de imputarPagamento deve ser objeto.');
  }
  const allowed = new Set(['principalCentavos', 'jurosVencidosCentavos', 'pagamentoCentavos', 'modo', 'fundamento', 'alocacao']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em imputarPagamento.', { campo: `/${k}` });
    }
  }
  const principal = validarCentavosStr(entrada.principalCentavos, '/principalCentavos');
  const juros = validarCentavosStr(entrada.jurosVencidosCentavos, '/jurosVencidosCentavos');
  const pagamento = validarCentavosStr(entrada.pagamentoCentavos, '/pagamentoCentavos');
  const modo = obterCampoOpcional(entrada, 'modo', 'art_354');
  if (typeof modo !== 'string' || !MODOS_IMPUTACAO.includes(modo)) {
    throw criarErro('E_IMPUTACAO', 'Modo de imputacao invalido.', { campo: '/modo' });
  }
  if (modo !== 'art_354' && !ehTextoNaoVazio(entrada.fundamento)) {
    throw criarErro('E_IMPUTACAO', 'Modos de imputacao distintos do art. 354 CC exigem fundamento explicito.', { campo: '/fundamento' });
  }

  let jurosPagos = 0n;
  let capitalPago = 0n;
  if (modo === 'art_354') {
    jurosPagos = pagamento < juros ? pagamento : juros;
    const resto = pagamento - jurosPagos;
    capitalPago = resto < principal ? resto : principal;
  } else if (modo === 'capital_primeiro_por_estipulacao' || modo === 'capital_primeiro_por_quitacao') {
    capitalPago = pagamento < principal ? pagamento : principal;
    const resto = pagamento - capitalPago;
    jurosPagos = resto < juros ? resto : juros;
  } else {
    if (!entrada.alocacao || typeof entrada.alocacao !== 'object' || Array.isArray(entrada.alocacao)) {
      throw criarErro('E_IMPUTACAO', 'alocacao_explicita exige objeto alocacao.', { campo: '/alocacao' });
    }
    for (const k of Object.keys(entrada.alocacao)) {
      if (k !== 'jurosCentavos' && k !== 'capitalCentavos') {
        throw criarErro('E_SCHEMA', 'Campo nao reconhecido em alocacao.', { campo: `/alocacao/${k}` });
      }
    }
    jurosPagos = validarCentavosStr(entrada.alocacao.jurosCentavos, '/alocacao/jurosCentavos');
    capitalPago = validarCentavosStr(entrada.alocacao.capitalCentavos, '/alocacao/capitalCentavos');
    if (jurosPagos > juros || capitalPago > principal || jurosPagos + capitalPago > pagamento) {
      throw criarErro('E_IMPUTACAO', 'Alocacao explicita excede saldo devido ou valor pago.', { campo: '/alocacao' });
    }
  }

  const excedente = pagamento - jurosPagos - capitalPago;
  return {
    capitalPagoCentavos: capitalPago.toString(),
    excedenteCentavos: excedente.toString(),
    jurosPagosCentavos: jurosPagos.toString(),
    jurosRestantesCentavos: (juros - jurosPagos).toString(),
    principalRestanteCentavos: (principal - capitalPago).toString(),
  };
}

export function calcularArt523(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularArt523 deve ser objeto.');
  }
  const allowed = new Set(['saldoExigivelCentavos', 'custasElegiveisCentavos', 'incidenciaConfirmada', 'arredondamento']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularArt523.', { campo: `/${k}` });
    }
  }
  if (entrada.incidenciaConfirmada !== true) {
    throw criarErro('E_ART523_PRAZO', 'Incidencia do art. 523 par. 1o CPC exige incidenciaConfirmada=true.', { campo: '/incidenciaConfirmada' });
  }
  const saldo = validarCentavosStr(entrada.saldoExigivelCentavos, '/saldoExigivelCentavos');
  const custasRaw = obterCampoOpcional(entrada, 'custasElegiveisCentavos', '0');
  const custas = validarCentavosStr(custasRaw, '/custasElegiveisCentavos');
  const arredondamento = obterCampoOpcional(entrada, 'arredondamento', 'ROUND_HALF_EVEN');
  if (typeof arredondamento !== 'string' || !MODOS_ARREDONDAMENTO.includes(arredondamento)) {
    throw criarErro('E_ROUNDING_MODE', 'Modo de arredondamento invalido.', { campo: '/arredondamento' });
  }

  const base = saldo + custas;
  const multa = arredondarRazao(base * 10n, 100n, arredondamento);
  const honorarios = arredondarRazao(base * 10n, 100n, arredondamento);
  const total = base + multa + honorarios;
  return {
    baseCentavos: base.toString(),
    honorariosCentavos: honorarios.toString(),
    multaCentavos: multa.toString(),
    totalCentavos: total.toString(),
  };
}

export function validarEntrada(entrada) {
  verificarObjetoEstreito(entrada, ENTRADA_KEYS, '');
  for (const reqKey of ENTRADA_REQUIRED_KEYS) {
    if (!Object.hasOwn(entrada, reqKey)) {
      throw criarErro('E_SCHEMA', `Campo obrigatorio ausente: ${reqKey}.`, { campo: `/${reqKey}` });
    }
  }
  if (entrada.schemaVersao !== SCHEMA_VERSAO) {
    throw criarErro('E_SCHEMA', 'schemaVersao suportada e 1.0.0.', { campo: '/schemaVersao' });
  }
  if (entrada.moeda !== 'BRL') {
    throw criarErro('E_SCHEMA', 'moeda suportada e BRL.', { campo: '/moeda' });
  }
  validarCentavosStr(entrada.principalCentavos, '/principalCentavos');
  const ordBase = dataParaOrdinal(entrada.dataBase, '/dataBase');
  const ordFim = dataParaOrdinal(entrada.dataFinal, '/dataFinal');
  if (ordFim < ordBase) {
    throw criarErro('E_PERIODO', 'dataFinal nao pode ser anterior a dataBase.', { campo: '/dataFinal' });
  }
  if (entrada.primeiroDiaJuros !== null) {
    parseDataIso(entrada.primeiroDiaJuros, '/primeiroDiaJuros');
  }
  if (entrada.primeiroDiaCorrecao !== null) {
    parseDataIso(entrada.primeiroDiaCorrecao, '/primeiroDiaCorrecao');
  }
  if (Object.hasOwn(entrada, 'corteInformacional') && entrada.corteInformacional !== null) {
    parseDataIso(entrada.corteInformacional, '/corteInformacional');
  }
  if (!CONVENCOES_DIAS.includes(entrada.convencaoDias)) {
    throw criarErro('E_SCHEMA', 'convencaoDias invalida.', { campo: '/convencaoDias' });
  }

  if (entrada.regimePre !== null) {
    const rp = entrada.regimePre;
    verificarObjetoEstreito(rp, REGIME_PRE_KEYS, '/regimePre');
    if (!REGIMES_PRE.includes(rp.modo)) {
      throw criarErro('E_TRANSICAO', 'Modo de regimePre invalido.', { campo: '/regimePre/modo' });
    }
    if (!ehTextoNaoVazio(rp.fundamento)) {
      throw criarErro('E_TRANSICAO', 'regimePre exige fundamento explicito.', { campo: '/regimePre/fundamento' });
    }
    const serieCorr = rp.serieCorrecao ?? null;
    const serieJur = rp.serieJuros ?? null;
    const taxaMensal = rp.taxaMensalPct ?? null;
    const polSelicExcl = rp.politicaSelicExclusivaJuros ?? null;

    if (serieJur === 'BCB_TL') {
      throw criarErro('E_TL_ANTERIOR', 'Taxa Legal oficial do BCB nao pode ser usada em regimePre.', { campo: '/regimePre/serieJuros' });
    }
    if (serieCorr !== null) {
      if (!SERIES_CONHECIDAS.includes(serieCorr)) {
        throw criarErro('E_SCHEMA', 'serieCorrecao desconhecida em regimePre.', { campo: '/regimePre/serieCorrecao' });
      }
      if (!SERIES_CORRECAO_PERMITIDAS.includes(serieCorr)) {
        throw criarErro('E_TRANSICAO', `Serie ${serieCorr} nao pode ser utilizada como correcao monetaria.`, { campo: '/regimePre/serieCorrecao' });
      }
    }
    if (serieJur !== null && !SERIES_CONHECIDAS.includes(serieJur)) {
      throw criarErro('E_SCHEMA', 'serieJuros desconhecida em regimePre.', { campo: '/regimePre/serieJuros' });
    }
    if (taxaMensal !== null) {
      parseDecimalParaEscala(taxaMensal, { campo: '/regimePre/taxaMensalPct', permitirNegativo: false });
    }
    if (polSelicExcl !== null && !POLITICAS_SELIC_EXCLUSIVA_JUROS.includes(polSelicExcl)) {
      throw criarErro('E_SCHEMA', 'politicaSelicExclusivaJuros invalida.', { campo: '/regimePre/politicaSelicExclusivaJuros' });
    }
    if (rp.modo === 'selic_tema_1368') {
      if (serieCorr !== null) {
        throw criarErro('E_SELIC_CUMULADA', 'Vedada cumular correcao monetaria com Selic unica no periodo anterior.', { campo: '/regimePre/serieCorrecao' });
      }
      if (taxaMensal !== null) {
        throw criarErro('E_SELIC_CUMULADA', 'Vedada cumular taxa de juros mensal com Selic unica no periodo anterior.', { campo: '/regimePre/taxaMensalPct' });
      }
      if (serieJur !== null && serieJur !== 'BCB_SELIC_4390') {
        throw criarErro('E_TRANSICAO', 'Regime selic_tema_1368 aceita apenas BCB_SELIC_4390 como serieJuros.', { campo: '/regimePre/serieJuros' });
      }
      const acum = rp.acumulacaoSelic ?? 'selic_soma_simples';
      if (!ACUMULACOES_SELIC.includes(acum)) {
        throw criarErro('E_SCHEMA', 'acumulacaoSelic invalida.', { campo: '/regimePre/acumulacaoSelic' });
      }
    } else if (rp.modo === 'historico_1pct') {
      if (taxaMensal !== null && ratCmp(ratFromDecimal(taxaMensal, { permitirNegativo: false }), RAT_UM) !== 0) {
        throw criarErro('E_TRANSICAO', 'Modo historico_1pct exige taxaMensalPct igual a 1% a.m. ou nula.', { campo: '/regimePre/taxaMensalPct' });
      }
    } else if (rp.modo === 'somente_correcao') {
      if (serieCorr === null) {
        throw criarErro('E_TRANSICAO', 'Modo somente_correcao exige serieCorrecao explicita.', { campo: '/regimePre/serieCorrecao' });
      }
    } else if (rp.modo === 'juros_contratual_ou_titulo' || rp.modo === 'somente_juros_liquidos') {
      if (taxaMensal === null && serieJur === null) {
        throw criarErro('E_TRANSICAO', `Modo ${rp.modo} exige taxaMensalPct ou serieJuros.`, { campo: '/regimePre' });
      }
    }
  }

  if (entrada.regimePos !== null) {
    const rpos = entrada.regimePos;
    verificarObjetoEstreito(rpos, REGIME_POS_KEYS, '/regimePos');
    if (!REGIMES_POS.includes(rpos.modo)) {
      throw criarErro('E_TRANSICAO', 'Modo de regimePos invalido.', { campo: '/regimePos/modo' });
    }
    if (rpos.capitalizarTaxaLegal === true) {
      throw criarErro('E_CAPITALIZACAO_TL', 'Vedada capitalizacao composta da Taxa Legal (art. 6o Res. CMN 5.171/2024).', { campo: '/regimePos/capitalizarTaxaLegal' });
    }
    if (!ehTextoNaoVazio(rpos.fundamento)) {
      throw criarErro('E_TRANSICAO', 'regimePos exige fundamento explicito.', { campo: '/regimePos/fundamento' });
    }
    const serieCorr = rpos.serieCorrecao ?? null;
    const serieJur = rpos.serieJuros ?? null;
    const taxaMensal = rpos.taxaMensalPct ?? null;

    if (serieCorr !== null) {
      if (!SERIES_CONHECIDAS.includes(serieCorr)) {
        throw criarErro('E_SCHEMA', 'serieCorrecao desconhecida em regimePos.', { campo: '/regimePos/serieCorrecao' });
      }
      if (!SERIES_CORRECAO_PERMITIDAS.includes(serieCorr)) {
        throw criarErro('E_TRANSICAO', `Serie ${serieCorr} nao pode ser utilizada como correcao monetaria.`, { campo: '/regimePos/serieCorrecao' });
      }
    }
    if (serieJur !== null && !SERIES_CONHECIDAS.includes(serieJur)) {
      throw criarErro('E_SCHEMA', 'serieJuros desconhecida em regimePos.', { campo: '/regimePos/serieJuros' });
    }
    if (taxaMensal !== null) {
      parseDecimalParaEscala(taxaMensal, { campo: '/regimePos/taxaMensalPct', permitirNegativo: false });
    }
    if (rpos.modo === 'lei_14905' || rpos.modo === 'somente_taxa_legal') {
      if (serieJur !== null && serieJur !== 'BCB_TL' && serieJur !== 'SIMULADA') {
        throw criarErro('E_TRANSICAO', `Modo ${rpos.modo} aceita apenas BCB_TL ou SIMULADA como serieJuros.`, { campo: '/regimePos/serieJuros' });
      }
    } else if (rpos.modo === 'somente_correcao') {
      if (serieCorr === null) {
        throw criarErro('E_TRANSICAO', 'Modo somente_correcao exige serieCorrecao explicita.', { campo: '/regimePos/serieCorrecao' });
      }
    } else if (rpos.modo === 'juros_contratual_ou_titulo') {
      if (taxaMensal === null && serieJur === null) {
        throw criarErro('E_TRANSICAO', 'Modo juros_contratual_ou_titulo exige taxaMensalPct ou serieJuros.', { campo: '/regimePos' });
      }
    }
  }

  verificarObjetoEstreito(entrada.politicas, POLITICAS_KEYS, '/politicas');
  if (!MODOS_ARREDONDAMENTO.includes(entrada.politicas.arredondamentoMonetario)) {
    throw criarErro('E_ROUNDING_MODE', 'arredondamentoMonetario invalido.', { campo: '/politicas/arredondamentoMonetario' });
  }
  if (!PRECISAO_PRO_RATA.includes(entrada.politicas.precisaoProRata)) {
    throw criarErro('E_SCHEMA', 'precisaoProRata invalida.', { campo: '/politicas/precisaoProRata' });
  }
  if (!POLITICAS_CORRECAO_PARCIAL.includes(entrada.politicas.correcaoParcial)) {
    throw criarErro('E_SCHEMA', 'correcaoParcial invalida.', { campo: '/politicas/correcaoParcial' });
  }
  if (!POLITICAS_DEFLACAO.includes(entrada.politicas.deflacao)) {
    throw criarErro('E_SCHEMA', 'deflacao invalida.', { campo: '/politicas/deflacao' });
  }
  if (!POLITICAS_INDICE_AUSENTE.includes(entrada.politicas.indiceAusente)) {
    throw criarErro('E_SCHEMA', 'indiceAusente invalida.', { campo: '/politicas/indiceAusente' });
  }
  if (!POLITICAS_TRANSICAO_SALDO.includes(entrada.politicas.transicaoSaldo)) {
    throw criarErro('E_SCHEMA', 'transicaoSaldo invalida.', { campo: '/politicas/transicaoSaldo' });
  }
  if (!['art_354', 'alocacao_explicita'].includes(entrada.politicas.imputacaoPadrao)) {
    throw criarErro('E_IMPUTACAO', 'imputacaoPadrao invalida.', { campo: '/politicas/imputacaoPadrao' });
  }

  if (!Array.isArray(entrada.pagamentos)) {
    throw criarErro('E_SCHEMA', 'pagamentos deve ser lista.', { campo: '/pagamentos' });
  }
  const seenPayIds = new Set();
  for (let i = 0; i < entrada.pagamentos.length; i += 1) {
    const p = entrada.pagamentos[i];
    const base = `/pagamentos[${i}]`;
    verificarObjetoEstreito(p, PAGAMENTO_KEYS, base);
    if (!ehTextoNaoVazio(p.id)) {
      throw criarErro('E_SCHEMA', 'Pagamento exige id nao vazio.', { campo: `${base}/id` });
    }
    if (p.id === 'art523') {
      throw criarErro('E_SCHEMA', 'Identificador art523 e reservado ao evento legal do art. 523 CPC.', { campo: `${base}/id` });
    }
    if (seenPayIds.has(p.id)) {
      throw criarErro('E_PAGAMENTO_DUPLICADO', 'Identificador de pagamento duplicado.', { campo: `${base}/id` });
    }
    seenPayIds.add(p.id);
    const ordP = dataParaOrdinal(p.data, `${base}/data`);
    if (ordP < ordBase || ordP > ordFim) {
      throw criarErro('E_PERIODO', 'Data de pagamento fora do intervalo [dataBase, dataFinal].', { campo: `${base}/data` });
    }
    validarInteiroStr(p.sequencia, { campo: `${base}/sequencia`, permitirNegativo: false });
    validarCentavosStr(p.valorCentavos, `${base}/valorCentavos`);
    if (!NATUREZAS_PAGAMENTO.includes(p.natureza)) {
      throw criarErro('E_SCHEMA', 'Natureza de pagamento invalida.', { campo: `${base}/natureza` });
    }
    const imp = p.imputacao ?? null;
    if (imp !== null && !MODOS_IMPUTACAO.includes(imp)) {
      throw criarErro('E_IMPUTACAO', 'Modo de imputacao do pagamento invalido.', { campo: `${base}/imputacao` });
    }
    const modoEfetivo = imp ?? entrada.politicas.imputacaoPadrao;
    if (imp !== null && imp !== 'art_354' && !ehTextoNaoVazio(p.fundamento)) {
      throw criarErro('E_IMPUTACAO', 'Imputacao excepcional no pagamento exige fundamento.', { campo: `${base}/fundamento` });
    }
    if (p.natureza !== 'deposito_garantia' && modoEfetivo === 'alocacao_explicita') {
      if (!p.alocacao || typeof p.alocacao !== 'object' || Array.isArray(p.alocacao)) {
        throw criarErro('E_IMPUTACAO', 'alocacao_explicita exige objeto alocacao no pagamento.', { campo: `${base}/alocacao` });
      }
      verificarObjetoEstreito(p.alocacao, ALOCACAO_EVENTO_KEYS, `${base}/alocacao`);
      for (const rk of Object.keys(p.alocacao)) {
        validarCentavosStr(p.alocacao[rk], `${base}/alocacao/${rk}`);
      }
    } else if (Object.hasOwn(p, 'alocacao') && p.alocacao !== null) {
      verificarObjetoEstreito(p.alocacao, ALOCACAO_EVENTO_KEYS, `${base}/alocacao`);
      for (const rk of Object.keys(p.alocacao)) {
        validarCentavosStr(p.alocacao[rk], `${base}/alocacao/${rk}`);
      }
    }
  }

  if (entrada.art523 !== null) {
    verificarObjetoEstreito(entrada.art523, ART523_KEYS, '/art523');
    if (typeof entrada.art523.aplicar !== 'boolean') {
      throw criarErro('E_SCHEMA', 'art523.aplicar deve ser booleano.', { campo: '/art523/aplicar' });
    }
    if (entrada.art523.aplicar) {
      if (entrada.art523.prazoConfirmado !== true || entrada.art523.incidenciaConfirmada !== true) {
        throw criarErro('E_ART523_PRAZO', 'art. 523 exige prazoConfirmado=true e incidenciaConfirmada=true.', { campo: '/art523' });
      }
      const ordLim = dataParaOrdinal(entrada.art523.dataLimitePagamento, '/art523/dataLimitePagamento');
      if (ordLim < ordBase || ordLim > ordFim) {
        throw criarErro('E_PERIODO', 'dataLimitePagamento fora do intervalo [dataBase, dataFinal].', { campo: '/art523/dataLimitePagamento' });
      }
      validarCentavosStr(entrada.art523.custasElegiveisCentavos, '/art523/custasElegiveisCentavos');
    }
  }

  verificarObjetoEstreito(entrada.catalogo, REF_CATALOGO_KEYS, '/catalogo');
  if (!ehTextoNaoVazio(entrada.catalogo.id)) {
    throw criarErro('E_SCHEMA', 'Referencia de catalogo exige id.', { campo: '/catalogo/id' });
  }
  if (!ehTextoNaoVazio(entrada.catalogo.versao)) {
    throw criarErro('E_SCHEMA', 'Referencia de catalogo exige versao.', { campo: '/catalogo/versao' });
  }
  if (typeof entrada.catalogo.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entrada.catalogo.sha256)) {
    throw criarErro('E_HASH', 'Referencia de catalogo exige sha256 hexadecimal de 64 caracteres.', { campo: '/catalogo/sha256' });
  }

  return { valido: true };
}

function resolverTaxaMensal(mapa, serie, comp, corteInformacional, politicas) {
  const permitirParcialNoCorte = politicas.indiceAusente === 'ate_ultima_publicacao';
  const reg = buscarRegistroCatalogo(mapa, serie, comp, { corteInformacional, permitirParcialNoCorte });
  if (reg) {
    return { encontrado: true, registro: reg, simulado: false };
  }
  if (politicas.indiceAusente === 'simulacao_regulamentar' && serie === 'BCB_TL') {
    const regFs = buscarRegistroCatalogo(mapa, 'BCB_FATOR_SELIC', comp, { corteInformacional });
    const regFi = buscarRegistroCatalogo(mapa, 'BCB_FATOR_IPCA15', comp, { corteInformacional });
    if (regFs && regFi) {
      const calc = calcularTaxaLegalMensal({ fatorSelic: regFs.fatorSelic, fatorIpca15: regFi.fatorIpca15 });
      return {
        encontrado: true,
        simulado: true,
        registro: {
          serie: 'BCB_TL',
          mes: comp,
          fonte: `SIM_REG:${regFs.fonte}+${regFi.fonte}`,
          tlPct: calc.tlPct,
        },
      };
    }
  }
  if (politicas.indiceAusente === 'ate_ultima_publicacao') {
    return { encontrado: false, parcial: true, registro: null, simulado: false };
  }
  throw criarErro('E_INDICE_AUSENTE', `Serie ${serie} ausente para a competencia ${comp}.`, {
    campo: '/catalogo/linhas',
    competencia: comp,
  });
}

function fatorCorrecaoSegmento(seg, mapa, serieCorrecao, corteInformacional, politicas, ultimaCompCoef) {
  if (!serieCorrecao) {
    return { fator: RAT_UM, fontes: [], parcial: false, novaCompCoef: ultimaCompCoef };
  }
  if (politicas.correcaoParcial === 'competencias_fechadas') {
    if (seg.fimDiaMes !== Number(seg.diasMes)) {
      return { fator: RAT_UM, fontes: [], parcial: false, novaCompCoef: ultimaCompCoef };
    }
    const res = resolverTaxaMensal(mapa, serieCorrecao, seg.competencia, corteInformacional, politicas);
    if (!res.encontrado) return { fator: RAT_UM, fontes: [], parcial: true, novaCompCoef: ultimaCompCoef };
    if (res.registro.variacaoPct === undefined || res.registro.variacaoPct === null) {
      throw criarErro('E_SCHEMA', `Serie ${serieCorrecao} exige variacaoPct para correcao monetaria.`, { competencia: seg.competencia });
    }
    const varRat = ratFromDecimal(res.registro.variacaoPct, { permitirNegativo: true });
    const fator = ratAdd(RAT_UM, ratDiv(varRat, rat(100n, 1n)));
    if (fator.n <= 0n) {
      throw criarErro('E_FATOR', 'Variacao mensal produz fator de correcao nao positivo.', { competencia: seg.competencia });
    }
    return { fator, fontes: [res.registro.fonte], parcial: false, novaCompCoef: ultimaCompCoef };
  }
  if (politicas.correcaoParcial === 'linear_dias_corridos') {
    const res = resolverTaxaMensal(mapa, serieCorrecao, seg.competencia, corteInformacional, politicas);
    if (!res.encontrado) return { fator: RAT_UM, fontes: [], parcial: true, novaCompCoef: ultimaCompCoef };
    if (res.registro.variacaoPct === undefined || res.registro.variacaoPct === null) {
      throw criarErro('E_SCHEMA', `Serie ${serieCorrecao} exige variacaoPct para correcao linear.`, { competencia: seg.competencia });
    }
    const varRat = ratFromDecimal(res.registro.variacaoPct, { permitirNegativo: true });
    const iUnit = ratDiv(varRat, rat(100n, 1n));
    const dMes = BigInt(seg.diasMes);
    const a = BigInt(seg.inicioDiaMes - 1);
    const b = BigInt(seg.fimDiaMes);
    const fA = ratAdd(RAT_UM, ratMul(iUnit, rat(a, dMes)));
    const fB = ratAdd(RAT_UM, ratMul(iUnit, rat(b, dMes)));
    if (fA.n <= 0n || fB.n <= 0n) {
      throw criarErro('E_FATOR', 'Variacao linear produz fator intermediario nao positivo.', { competencia: seg.competencia });
    }
    return { fator: ratDiv(fB, fA), fontes: [res.registro.fonte], parcial: false, novaCompCoef: ultimaCompCoef };
  }
  // tabela_coeficientes (metodologia oficial Tabela Pratica TJSP: Coef(comp_atual) / Coef(comp_anterior_aplicada))
  const compBase = ultimaCompCoef ?? seg.competencia;
  if (seg.competencia === compBase) {
    return { fator: RAT_UM, fontes: [], parcial: false, novaCompCoef: compBase };
  }
  const resAtual = resolverTaxaMensal(mapa, serieCorrecao, seg.competencia, corteInformacional, politicas);
  if (!resAtual.encontrado) return { fator: RAT_UM, fontes: [], parcial: true, novaCompCoef: ultimaCompCoef };
  const resAnt = resolverTaxaMensal(mapa, serieCorrecao, compBase, corteInformacional, politicas);
  if (!resAnt.encontrado) return { fator: RAT_UM, fontes: [], parcial: true, novaCompCoef: ultimaCompCoef };
  const cAtual = ratFromDecimal(resAtual.registro.coeficiente, { permitirNegativo: false });
  const cAnt = ratFromDecimal(resAnt.registro.coeficiente, { permitirNegativo: false });
  if (cAtual.n <= 0n || cAnt.n <= 0n) {
    throw criarErro('E_FATOR', 'Coeficientes de tabela pratica devem ser estritamente positivos.', { competencia: seg.competencia });
  }
  return {
    fator: ratDiv(cAtual, cAnt),
    fontes: [resAnt.registro.fonte, resAtual.registro.fonte],
    parcial: false,
    novaCompCoef: seg.competencia,
  };
}

export function calcularAtualizacao(entrada, catalogo) {
  validarEntrada(entrada);
  const catMeta = validarCatalogo(catalogo, { sha256Esperado: entrada.catalogo.sha256 });
  if (catMeta.id !== entrada.catalogo.id || catMeta.versao !== entrada.catalogo.versao) {
    throw criarErro('E_HASH', 'Identificador ou versao do catalogo diverge da referencia na entrada.', { campo: '/catalogo' });
  }

  const entradaSha256 = sha256Canonico(entrada);
  const mapa = indexarCatalogo(catalogo);
  const corteInformacional = entrada.corteInformacional ?? null;
  const politicas = entrada.politicas;
  const modoArred = politicas.arredondamentoMonetario;
  const avisos = [];

  if (entrada.regimePre && entrada.regimePre.modo === 'historico_1pct') {
    avisos.push({
      codigo: 'A_REGIME_HISTORICO_1PCT',
      mensagem: 'Modo historico de 1% a.m. diverge do perfil jurisprudencial geral do Tema 1.368 do STJ (Selic).',
    });
  }

  // Datas de eventos financeiros reais (deposito_garantia informativo NAO segmenta juros)
  const datasCorteExtras = [];
  for (const p of entrada.pagamentos) {
    if (p.natureza !== 'deposito_garantia') {
      datasCorteExtras.push(p.data);
    }
  }
  if (entrada.art523 && entrada.art523.aplicar) {
    datasCorteExtras.push(entrada.art523.dataLimitePagamento);
  }

  const segsBrutos = segmentarPeriodo({
    dataBase: entrada.dataBase,
    dataFinal: entrada.dataFinal,
    convencaoDias: entrada.convencaoDias,
    primeiroDiaCorrecao: entrada.primeiroDiaCorrecao,
    primeiroDiaJuros: entrada.primeiroDiaJuros,
    datasCorteExtras,
  });

  // Organizar eventos por data na ordem canonica (prioridade, sequencia, id Unicode)
  // prioridade 0: custas exigiveis antes da satisfacao voluntaria na dataLimitePagamento
  // prioridade 1: pagamentos (voluntarios / extrajudiciais / levantamentos) e depositos informativos
  // prioridade 2: incidencia art. 523 par. 1o sobre o saldo remanescente
  const eventosPorData = new Map();
  const adicionarEvento = (data, ev) => {
    if (!eventosPorData.has(data)) eventosPorData.set(data, []);
    eventosPorData.get(data).push(ev);
  };

  if (entrada.art523 && entrada.art523.aplicar) {
    const custasInicial = validarCentavosStr(entrada.art523.custasElegiveisCentavos);
    if (custasInicial > 0n) {
      adicionarEvento(entrada.art523.dataLimitePagamento, {
        data: entrada.art523.dataLimitePagamento,
        prioridade: 0,
        sequencia: 0n,
        id: '__custas_art523__',
        tipo: 'custas_art523',
        dados: { custasBig: custasInicial },
      });
    }
    adicionarEvento(entrada.art523.dataLimitePagamento, {
      data: entrada.art523.dataLimitePagamento,
      prioridade: 2,
      sequencia: 0n,
      id: 'art523',
      tipo: 'art523',
      dados: entrada.art523,
    });
  }

  for (const p of entrada.pagamentos) {
    adicionarEvento(p.data, {
      data: p.data,
      prioridade: 1,
      sequencia: BigInt(p.sequencia),
      id: p.id,
      tipo: 'pagamento',
      dados: p,
    });
  }

  for (const lista of eventosPorData.values()) {
    lista.sort((a, b) => (
      a.prioridade - b.prioridade
      || (a.sequencia < b.sequencia ? -1 : (a.sequencia > b.sequencia ? 1 : 0))
      || compararUnicode(a.id, b.id)
    ));
  }

  const datasEventosOrdenadas = [...eventosPorData.keys()].sort();

  const principalOriginal = validarCentavosStr(entrada.principalCentavos, '/principalCentavos');
  let N = rat(principalOriginal, 1n);
  let P = rat(principalOriginal, 1n);
  let J = RAT_ZERO;
  let U = RAT_ZERO;
  let F = RAT_ZERO;
  let H = RAT_ZERO;
  let C = RAT_ZERO;
  let X = RAT_ZERO;

  let pagamentosTotais = 0n;
  let capitalAmortizado = RAT_ZERO;
  let jurosPagos = RAT_ZERO;
  let encargosSelicPagos = RAT_ZERO;
  let custasPagas = RAT_ZERO;
  let multaPaga = RAT_ZERO;
  let honorariosPagos = RAT_ZERO;
  let art523Aplicado = false;
  let quitadoPorPagamento = false;

  const principalExigivelAtual = (pVal, nVal) => (
    politicas.deflacao === 'preservar_nominal' && ratCmp(pVal, nVal) < 0 ? nVal : pVal
  );

  // Competencia inicial para tabela_coeficientes (TJSP Tabela Pratica)
  let ultimaCompCoef = null;
  if (entrada.primeiroDiaCorrecao !== null) {
    const cBase = competenciaDeData(entrada.dataBase);
    const cCorr = competenciaDeData(entrada.primeiroDiaCorrecao);
    ultimaCompCoef = cCorr > cBase ? cCorr : cBase;
  }

  const segmentosSaida = [];
  const eventosSaida = [];
  let estado = 'completo';
  let dataFinalCalculada = entrada.dataBase;
  let dataFinalEncargos = entrada.dataBase;

  const datasEventosProcessadas = new Set();

  function processarEventosDaData(dataStr) {
    if (datasEventosProcessadas.has(dataStr)) return;
    datasEventosProcessadas.add(dataStr);
    const lista = eventosPorData.get(dataStr);
    if (!lista) return;
    for (const ev of lista) {
      if (ev.tipo === 'custas_art523') {
        C = ratAdd(C, rat(ev.dados.custasBig, 1n));
      } else if (ev.tipo === 'pagamento') {
        const p = ev.dados;
        const valBig = validarCentavosStr(p.valorCentavos);
        if (p.natureza === 'deposito_garantia') {
          eventosSaida.push({
            capitalPagoCentavos: '0',
            custasPagasCentavos: '0',
            data: p.data,
            encargosSelicPagosCentavos: '0',
            excedenteCentavos: '0',
            honorariosPagosCentavos: '0',
            id: p.id,
            jurosPagosCentavos: '0',
            multaPagaCentavos: '0',
            natureza: p.natureza,
            tipo: 'deposito_garantia_informativo',
            valorCentavos: valBig.toString(),
          });
          avisos.push({
            codigo: 'A_DEPOSITO_GARANTIA',
            mensagem: `Deposito em garantia (${p.id}) mantido apenas como informativo (STJ Tema 677).`,
          });
          continue;
        }
        pagamentosTotais += valBig;
        const valRat = rat(valBig, 1n);
        const modoImp = p.imputacao ?? politicas.imputacaoPadrao;
        const pExig = principalExigivelAtual(P, N);
        let vJ = RAT_ZERO;
        let vU = RAT_ZERO;
        let vP = RAT_ZERO;
        let vC = RAT_ZERO;
        let vF = RAT_ZERO;
        let vH = RAT_ZERO;
        let ordemReconciliacao;

        if (modoImp === 'art_354') {
          let rem = valRat;
          vJ = ratMin(rem, J); rem = ratSub(rem, vJ);
          vU = ratMin(rem, U); rem = ratSub(rem, vU);
          vP = ratMin(rem, pExig); rem = ratSub(rem, vP);
          vC = ratMin(rem, C); rem = ratSub(rem, vC);
          vF = ratMin(rem, F); rem = ratSub(rem, vF);
          vH = ratMin(rem, H);
          ordemReconciliacao = [
            ['juros', vJ],
            ['selic', vU],
            ['capital', vP],
            ['custas', vC],
            ['multa', vF],
            ['honorarios', vH],
          ];
        } else if (modoImp === 'capital_primeiro_por_estipulacao' || modoImp === 'capital_primeiro_por_quitacao') {
          let rem = valRat;
          vP = ratMin(rem, pExig); rem = ratSub(rem, vP);
          vJ = ratMin(rem, J); rem = ratSub(rem, vJ);
          vU = ratMin(rem, U); rem = ratSub(rem, vU);
          vC = ratMin(rem, C); rem = ratSub(rem, vC);
          vF = ratMin(rem, F); rem = ratSub(rem, vF);
          vH = ratMin(rem, H);
          ordemReconciliacao = [
            ['capital', vP],
            ['juros', vJ],
            ['selic', vU],
            ['custas', vC],
            ['multa', vF],
            ['honorarios', vH],
          ];
        } else {
          const aloc = p.alocacao;
          if (!aloc || typeof aloc !== 'object') {
            throw criarErro('E_IMPUTACAO', 'alocacao_explicita exige objeto alocacao no pagamento.', { campo: '/pagamentos' });
          }
          vP = rat(validarCentavosStr(aloc.capitalCentavos ?? '0'), 1n);
          vJ = rat(validarCentavosStr(aloc.jurosCentavos ?? '0'), 1n);
          vU = rat(validarCentavosStr(aloc.encargosSelicCentavos ?? '0'), 1n);
          vC = rat(validarCentavosStr(aloc.custasCentavos ?? '0'), 1n);
          vF = rat(validarCentavosStr(aloc.multaCentavos ?? '0'), 1n);
          vH = rat(validarCentavosStr(aloc.honorariosCentavos ?? '0'), 1n);
          const somaAloc = ratAdd(ratAdd(ratAdd(ratAdd(ratAdd(vP, vJ), vU), vC), vF), vH);
          if (
            ratCmp(vP, pExig) > 0
            || ratCmp(vJ, J) > 0
            || ratCmp(vU, U) > 0
            || ratCmp(vC, C) > 0
            || ratCmp(vF, F) > 0
            || ratCmp(vH, H) > 0
            || ratCmp(somaAloc, valRat) > 0
          ) {
            throw criarErro('E_IMPUTACAO', 'Alocacao explicita excede saldo exigivel da rubrica ou valor pago.', { campo: '/pagamentos' });
          }
          ordemReconciliacao = [
            ['juros', vJ],
            ['selic', vU],
            ['capital', vP],
            ['custas', vC],
            ['multa', vF],
            ['honorarios', vH],
          ];
        }

        const pagoAlocado = ratAdd(ratAdd(ratAdd(ratAdd(ratAdd(vJ, vU), vP), vC), vF), vH);
        const exc = ratSub(valRat, pagoAlocado);

        // Reduzir N e P proporcionalmente sobre pExig (preserva piso nominal sob deflacao - C02)
        if (pExig.n > 0n && vP.n > 0n) {
          const fracaoRestante = ratMax(RAT_ZERO, ratSub(RAT_UM, ratDiv(vP, pExig)));
          N = ratMul(N, fracaoRestante);
          P = ratMul(P, fracaoRestante);
        }
        J = ratSub(J, vJ);
        U = ratSub(U, vU);
        C = ratSub(C, vC);
        F = ratSub(F, vF);
        H = ratSub(H, vH);
        X = ratAdd(X, exc);

        jurosPagos = ratAdd(jurosPagos, vJ);
        encargosSelicPagos = ratAdd(encargosSelicPagos, vU);
        capitalAmortizado = ratAdd(capitalAmortizado, vP);
        custasPagas = ratAdd(custasPagas, vC);
        multaPaga = ratAdd(multaPaga, vF);
        honorariosPagos = ratAdd(honorariosPagos, vH);

        if (P.n === 0n && N.n === 0n && J.n === 0n && U.n === 0n && C.n === 0n && F.n === 0n && H.n === 0n) {
          quitadoPorPagamento = true;
        }

        const rec = reconciliarRubricasCentavos(valBig, [...ordemReconciliacao, ['excedente', exc]]);
        eventosSaida.push({
          capitalPagoCentavos: rec.capital,
          custasPagasCentavos: rec.custas,
          data: p.data,
          encargosSelicPagosCentavos: rec.selic,
          excedenteCentavos: rec.excedente,
          honorariosPagosCentavos: rec.honorarios,
          id: p.id,
          jurosPagosCentavos: rec.juros,
          multaPagaCentavos: rec.multa,
          natureza: p.natureza,
          tipo: 'pagamento',
          valorCentavos: valBig.toString(),
        });
      } else if (ev.tipo === 'art523') {
        if (art523Aplicado) {
          throw criarErro('E_ART523_DUPLICADO', 'Multa e honorarios do art. 523 CPC nao podem incidir duas vezes.');
        }
        art523Aplicado = true;
        const pEfetivo = principalExigivelAtual(P, N);
        const saldoExato = ratAdd(ratAdd(pEfetivo, J), U);
        const saldoLiq = arredondarRacionalParaInteiro(saldoExato, 0, modoArred);
        const custasRem = arredondarRacionalParaInteiro(C, 0, modoArred);
        const res523 = calcularArt523({
          saldoExigivelCentavos: saldoLiq.toString(),
          custasElegiveisCentavos: custasRem.toString(),
          incidenciaConfirmada: true,
          arredondamento: modoArred,
        });
        F = ratAdd(F, rat(BigInt(res523.multaCentavos), 1n));
        H = ratAdd(H, rat(BigInt(res523.honorariosCentavos), 1n));
        eventosSaida.push({
          baseCentavos: res523.baseCentavos,
          custasCentavos: custasRem.toString(),
          data: ev.data,
          honorariosCentavos: res523.honorariosCentavos,
          id: 'art523',
          multaCentavos: res523.multaCentavos,
          tipo: 'art523',
        });
      }
    }
  }

  function flushEventosAte(dataLimiteStr) {
    for (const dEv of datasEventosOrdenadas) {
      if (dEv <= dataLimiteStr && !datasEventosProcessadas.has(dEv)) {
        processarEventosDaData(dEv);
      }
    }
  }

  // M06: somente processa eventos na dataBase antes dos segmentos se dataBase estiver EXCLUIDA do periodo de encargos
  if (entrada.convencaoDias === 'excluir_inicio_incluir_fim' && eventosPorData.has(entrada.dataBase)) {
    processarEventosDaData(entrada.dataBase);
  }

  for (const seg of segsBrutos) {
    const pIni = P;
    const jIni = J;
    const uIni = U;

    // Estado candidato atomico (C03): nada e gravado em P, J, U ate conclusao integral do segmento
    let pCand = P;
    let jCand = J;
    let uCand = U;
    let fatorCorr = RAT_UM;
    let taxaUnit = RAT_ZERO;
    let jurosNovos = RAT_ZERO;
    let fontes = [];
    let regimeNome = 'sem_encargos';
    let novaCompCoef = ultimaCompCoef;
    let segParcial = false;
    const avisosSeg = [];

    // Apos quitacao integral por pagamento, saldo e zero e nao exige novos indices futuros
    const saldoZeroQuitado = quitadoPorPagamento && pCand.n === 0n && N.n === 0n && jCand.n === 0n && uCand.n === 0n;

    if (!seg.periodoLei14905) {
      const regPre = entrada.regimePre;
      if ((seg.correcaoAtiva || seg.jurosAtivos) && regPre === null) {
        throw criarErro('E_TRANSICAO', 'Periodo anterior a 2024-08-30 com encargos ativos exige regimePre explicito ou modo sem_encargos.', {
          campo: '/regimePre',
          competencia: seg.competencia,
        });
      }
      if (regPre && regPre.modo !== 'sem_encargos') {
        regimeNome = regPre.modo;
        if (!saldoZeroQuitado) {
          if (regPre.modo === 'selic_tema_1368') {
            const acumSelic = regPre.acumulacaoSelic ?? 'selic_soma_simples';
            if (seg.correcaoAtiva && seg.jurosAtivos) {
              const serieSelic = regPre.serieJuros ?? 'BCB_SELIC_4390';
              const resSelic = resolverTaxaMensal(mapa, serieSelic, seg.competencia, corteInformacional, politicas);
              if (!resSelic.encontrado) {
                segParcial = true;
              } else {
                if (acumSelic === 'selic_coeficiente_fornecido') {
                  if (resSelic.registro.coeficiente === undefined || resSelic.registro.coeficiente === null) {
                    throw criarErro('E_SCHEMA', 'acumulacaoSelic=selic_coeficiente_fornecido exige coeficiente na serie BCB_SELIC_4390.', {
                      competencia: seg.competencia,
                    });
                  }
                  const cRat = ratFromDecimal(resSelic.registro.coeficiente, { permitirNegativo: false });
                  if (ratCmp(cRat, RAT_UM) < 0) {
                    throw criarErro('E_FATOR', 'Coeficiente Selic fornecido nao pode ser inferior a 1.', { competencia: seg.competencia });
                  }
                  taxaUnit = ratMul(ratSub(cRat, RAT_UM), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                } else {
                  const rawSel = resSelic.registro.variacaoPct ?? resSelic.registro.taxaMensalPct;
                  if (rawSel === undefined || rawSel === null) {
                    throw criarErro('E_SCHEMA', 'Serie BCB_SELIC_4390 exige variacaoPct ou taxaMensalPct para selic_soma_simples.', {
                      competencia: seg.competencia,
                    });
                  }
                  const tPct = ratFromDecimal(rawSel, { permitirNegativo: false });
                  taxaUnit = ratMul(ratDiv(tPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                }
                const baseSelic = principalExigivelAtual(pCand, N);
                const acrescimo = ratMul(baseSelic, taxaUnit);
                uCand = ratAdd(uCand, acrescimo);
                jurosNovos = acrescimo;
                fontes.push(resSelic.registro.fonte);
              }
            } else if (seg.correcaoAtiva && !seg.jurosAtivos) {
              const serieCorr = regPre.serieCorrecao ?? 'IBGE_IPCA';
              const rCorr = fatorCorrecaoSegmento(seg, mapa, serieCorr, corteInformacional, politicas, ultimaCompCoef);
              if (rCorr.parcial) {
                segParcial = true;
              } else {
                fatorCorr = rCorr.fator;
                novaCompCoef = rCorr.novaCompCoef;
                fontes.push(...rCorr.fontes);
                pCand = ratMul(pCand, fatorCorr);
                jCand = ratMul(jCand, fatorCorr);
                uCand = ratMul(uCand, fatorCorr);
              }
            } else if (!seg.correcaoAtiva && seg.jurosAtivos) {
              // A02: periodo exclusivo de juros sob Selic exige politica explicita
              const polExcl = regPre.politicaSelicExclusivaJuros ?? null;
              if (polExcl === null) {
                throw criarErro(
                  'E_TRANSICAO',
                  'Periodo exclusivo de juros sob selic_tema_1368 (sem correcao ativa) exige politicaSelicExclusivaJuros (deduzir_ipca ou selic_integral_por_titulo).',
                  { campo: '/regimePre/politicaSelicExclusivaJuros', competencia: seg.competencia },
                );
              }
              const serieSelic = regPre.serieJuros ?? 'BCB_SELIC_4390';
              const resSelic = resolverTaxaMensal(mapa, serieSelic, seg.competencia, corteInformacional, politicas);
              if (!resSelic.encontrado) {
                segParcial = true;
              } else if (polExcl === 'deduzir_ipca') {
                const resIpca = resolverTaxaMensal(mapa, 'IBGE_IPCA', seg.competencia, corteInformacional, politicas);
                if (!resIpca.encontrado) {
                  segParcial = true;
                } else {
                  const sPct = ratFromDecimal(resSelic.registro.variacaoPct ?? resSelic.registro.taxaMensalPct, { permitirNegativo: false });
                  const iPct = ratFromDecimal(resIpca.registro.variacaoPct, { permitirNegativo: true });
                  const fS = ratAdd(RAT_UM, ratDiv(sPct, rat(100n, 1n)));
                  const fI = ratAdd(RAT_UM, ratDiv(iPct, rat(100n, 1n)));
                  const realMes = ratMax(RAT_ZERO, ratSub(ratDiv(fS, fI), RAT_UM));
                  taxaUnit = ratMul(realMes, rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                  const baseJ = principalExigivelAtual(pCand, N);
                  jurosNovos = ratMul(baseJ, taxaUnit);
                  jCand = ratAdd(jCand, jurosNovos);
                  fontes.push(resSelic.registro.fonte, resIpca.registro.fonte);
                }
              } else {
                const sPct = ratFromDecimal(resSelic.registro.variacaoPct ?? resSelic.registro.taxaMensalPct, { permitirNegativo: false });
                taxaUnit = ratMul(ratDiv(sPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                const baseJ = principalExigivelAtual(pCand, N);
                const acrescimo = ratMul(baseJ, taxaUnit);
                uCand = ratAdd(uCand, acrescimo);
                jurosNovos = acrescimo;
                fontes.push(resSelic.registro.fonte);
                avisosSeg.push({
                  codigo: 'A_SELIC_INTEGRAL_SEM_CORRECAO',
                  mensagem: `Selic integral aplicada em periodo exclusivo de juros (${seg.competencia}) por estipulacao explicita.`,
                });
              }
            }
          } else {
            if (seg.correcaoAtiva && regPre.modo !== 'somente_juros_liquidos' && regPre.serieCorrecao) {
              const rCorr = fatorCorrecaoSegmento(seg, mapa, regPre.serieCorrecao, corteInformacional, politicas, ultimaCompCoef);
              if (rCorr.parcial) {
                segParcial = true;
              } else {
                fatorCorr = rCorr.fator;
                novaCompCoef = rCorr.novaCompCoef;
                fontes.push(...rCorr.fontes);
                pCand = ratMul(pCand, fatorCorr);
                jCand = ratMul(jCand, fatorCorr);
                uCand = ratMul(uCand, fatorCorr);
              }
            }
            if (!segParcial && seg.jurosAtivos && regPre.modo !== 'somente_correcao') {
              if (regPre.modo === 'historico_1pct') {
                const tPct = ratFromDecimal(regPre.taxaMensalPct ?? '1.00', { permitirNegativo: false });
                taxaUnit = ratMul(ratDiv(tPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                fontes.push('CTN:161:1PCT');
              } else if ((regPre.taxaMensalPct ?? null) !== null) {
                const tPct = ratFromDecimal(regPre.taxaMensalPct, { permitirNegativo: false });
                taxaUnit = ratMul(ratDiv(tPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                fontes.push('TAXA_CONVENCIONADA');
              } else if (regPre.serieJuros) {
                const resJ = resolverTaxaMensal(mapa, regPre.serieJuros, seg.competencia, corteInformacional, politicas);
                if (!resJ.encontrado) {
                  segParcial = true;
                } else {
                  const rawJ = resJ.registro.taxaMensalPct ?? resJ.registro.variacaoPct;
                  const tPct = ratFromDecimal(rawJ, { permitirNegativo: false });
                  taxaUnit = ratMul(ratDiv(tPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                  fontes.push(resJ.registro.fonte);
                }
              }
              if (!segParcial) {
                const baseJ = principalExigivelAtual(pCand, N);
                jurosNovos = ratMul(baseJ, taxaUnit);
                jCand = ratAdd(jCand, jurosNovos);
              }
            }
          }
        }
      }
    } else {
      const regPos = entrada.regimePos;
      if ((seg.correcaoAtiva || seg.jurosAtivos) && regPos === null) {
        throw criarErro('E_TRANSICAO', 'Periodo a partir de 2024-08-30 com encargos ativos exige regimePos explicito ou modo sem_encargos.', {
          campo: '/regimePos',
          competencia: seg.competencia,
        });
      }
      if (regPos && regPos.modo !== 'sem_encargos') {
        regimeNome = regPos.modo;
        if (!saldoZeroQuitado) {
          if (seg.correcaoAtiva && regPos.modo !== 'somente_taxa_legal') {
            const serieCorr = regPos.serieCorrecao ?? (regPos.modo === 'lei_14905' ? 'IBGE_IPCA' : null);
            if (serieCorr) {
              const rCorr = fatorCorrecaoSegmento(seg, mapa, serieCorr, corteInformacional, politicas, ultimaCompCoef);
              if (rCorr.parcial) {
                segParcial = true;
              } else {
                fatorCorr = rCorr.fator;
                novaCompCoef = rCorr.novaCompCoef;
                fontes.push(...rCorr.fontes);
                pCand = ratMul(pCand, fatorCorr);
                jCand = ratMul(jCand, fatorCorr);
                uCand = ratMul(uCand, fatorCorr);
              }
            }
          }
          if (!segParcial && seg.jurosAtivos && regPos.modo !== 'somente_correcao') {
            if (regPos.modo === 'lei_14905' || regPos.modo === 'somente_taxa_legal') {
              if (seg.competencia < COMPETENCIA_INICIAL_TL) {
                throw criarErro('E_TL_ANTERIOR', 'Taxa Legal solicitada para competencia anterior a 2024-08.', {
                  competencia: seg.competencia,
                });
              }
              const serieJ = regPos.serieJuros ?? 'BCB_TL';
              const resTl = resolverTaxaMensal(mapa, serieJ, seg.competencia, corteInformacional, politicas);
              if (!resTl.encontrado) {
                segParcial = true;
              } else {
                const pro = calcularProRata({
                  competencia: seg.competencia,
                  tlPct: resTl.registro.tlPct,
                  dias: seg.dias,
                  precisao: politicas.precisaoProRata,
                });
                taxaUnit = rat(BigInt(pro.taxaUnitariaExata.n), BigInt(pro.taxaUnitariaExata.d));
                fontes.push(resTl.registro.fonte);
                if (resTl.simulado) {
                  avisosSeg.push({
                    codigo: 'A_TL_SIMULACAO_REGULAMENTAR',
                    mensagem: `Taxa Legal da competencia ${seg.competencia} calculada via simulacao regulamentar (FS/FI).`,
                  });
                }
              }
            } else if ((regPos.taxaMensalPct ?? null) !== null) {
              const tPct = ratFromDecimal(regPos.taxaMensalPct, { permitirNegativo: false });
              taxaUnit = ratMul(ratDiv(tPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
              fontes.push('TAXA_CONVENCIONADA');
            } else if (regPos.serieJuros) {
              const resJ = resolverTaxaMensal(mapa, regPos.serieJuros, seg.competencia, corteInformacional, politicas);
              if (!resJ.encontrado) {
                segParcial = true;
              } else {
                const rawPct = resJ.registro.tlPct ?? resJ.registro.taxaMensalPct ?? resJ.registro.variacaoPct;
                const tPct = ratFromDecimal(rawPct, { permitirNegativo: false });
                taxaUnit = ratMul(ratDiv(tPct, rat(100n, 1n)), rat(BigInt(seg.dias), BigInt(seg.diasMes)));
                fontes.push(resJ.registro.fonte);
              }
            }
            if (!segParcial) {
              const baseJ = principalExigivelAtual(pCand, N);
              jurosNovos = ratMul(baseJ, taxaUnit);
              jCand = ratAdd(jCand, jurosNovos);
            }
          }
        }
      }
    }

    if (segParcial) {
      estado = 'parcial';
      break;
    }

    // Commit atomico do segmento (C03)
    P = pCand;
    J = jCand;
    U = uCand;
    ultimaCompCoef = novaCompCoef;
    avisos.push(...avisosSeg);

    segmentosSaida.push({
      competencia: seg.competencia,
      dias: seg.dias,
      diasMes: seg.diasMes,
      encargosSelicFinais: ratToJson(U),
      encargosSelicIniciais: ratToJson(uIni),
      fatorCorrecao: ratToJson(fatorCorr),
      fimIncluido: seg.fimIncluido,
      fontes,
      inicioIncluido: seg.inicioIncluido,
      jurosFinais: ratToJson(J),
      jurosIniciais: ratToJson(jIni),
      jurosNovos: ratToJson(jurosNovos),
      principalFinal: ratToJson(P),
      principalInicial: ratToJson(pIni),
      regime: regimeNome,
      taxaJurosUnitaria: ratToJson(taxaUnit),
    });

    dataFinalEncargos = seg.fimIncluido;
    dataFinalCalculada = seg.fimIncluido;

    // Processar eventos ocorridos ate o fechamento do segmento (inclui depositos informativos sem partir o segmento)
    flushEventosAte(seg.fimIncluido);
  }

  // Se calculo completo, contabilizar eventos restantes ate entrada.dataFinal (inclui caso sem segmentos e dataFinal excluida - M07)
  if (estado === 'completo') {
    const tinhaEventoDataFinal = eventosPorData.has(entrada.dataFinal) && !datasEventosProcessadas.has(entrada.dataFinal);
    flushEventosAte(entrada.dataFinal);
    if (segsBrutos.length === 0 || tinhaEventoDataFinal) {
      dataFinalCalculada = entrada.dataFinal;
    }
  }

  const pEfetivo = principalExigivelAtual(P, N);
  const correcaoExata = ratSub(pEfetivo, N);
  const totalExato = ratAdd(ratAdd(ratAdd(ratAdd(ratAdd(pEfetivo, J), U), F), H), C);

  const principalRemCent = arredondarRacionalParaInteiro(pEfetivo, 0, modoArred);
  const correcaoCent = arredondarRacionalParaInteiro(correcaoExata, 0, modoArred);
  const jurosCent = arredondarRacionalParaInteiro(J, 0, modoArred);
  const selicCent = arredondarRacionalParaInteiro(U, 0, modoArred);
  const custasCent = arredondarRacionalParaInteiro(C, 0, modoArred);
  const multaCent = arredondarRacionalParaInteiro(F, 0, modoArred);
  const honCent = arredondarRacionalParaInteiro(H, 0, modoArred);
  const excCent = arredondarRacionalParaInteiro(X, 0, modoArred);
  const capAmortCent = arredondarRacionalParaInteiro(capitalAmortizado, 0, modoArred);
  const jurPagosCent = arredondarRacionalParaInteiro(jurosPagos, 0, modoArred);
  const selicPagosCent = arredondarRacionalParaInteiro(encargosSelicPagos, 0, modoArred);
  const custasPagasCent = arredondarRacionalParaInteiro(custasPagas, 0, modoArred);
  const multaPagaCent = arredondarRacionalParaInteiro(multaPaga, 0, modoArred);
  const honPagosCent = arredondarRacionalParaInteiro(honorariosPagos, 0, modoArred);
  const totalCent = arredondarRacionalParaInteiro(totalExato, 0, modoArred);

  const somaRubricas = principalRemCent + jurosCent + selicCent + custasCent + multaCent + honCent;
  const ajusteArred = totalCent - somaRubricas;

  return {
    avisos,
    catalogo: {
      id: catMeta.id,
      sha256: catMeta.sha256,
      versao: catMeta.versao,
    },
    dataBase: entrada.dataBase,
    dataFinalCalculada,
    dataFinalEncargos,
    dataFinalSolicitada: entrada.dataFinal,
    entradaSha256,
    estado,
    eventos: eventosSaida,
    moeda: 'BRL',
    motorVersao: MOTOR_VERSAO,
    resumo: {
      ajusteArredondamentoCentavos: ajusteArred.toString(),
      capitalAmortizadoCentavos: capAmortCent.toString(),
      correcaoMonetariaCentavos: correcaoCent.toString(),
      custasCentavos: custasCent.toString(),
      custasPagasCentavos: custasPagasCent.toString(),
      encargosSelicCentavos: selicCent.toString(),
      encargosSelicPagosCentavos: selicPagosCent.toString(),
      excedenteCentavos: excCent.toString(),
      honorariosCentavos: honCent.toString(),
      honorariosPagosCentavos: honPagosCent.toString(),
      jurosPagosCentavos: jurPagosCent.toString(),
      jurosVencidosCentavos: jurosCent.toString(),
      multaCentavos: multaCent.toString(),
      multaPagaCentavos: multaPagaCent.toString(),
      pagamentosCentavos: pagamentosTotais.toString(),
      principalOriginalCentavos: principalOriginal.toString(),
      principalRemanescenteCentavos: principalRemCent.toString(),
      totalCentavos: totalCent.toString(),
      totalExatoCentavos: ratToJson(totalExato),
    },
    schemaVersao: SCHEMA_VERSAO,
    segmentos: segmentosSaida,
  };
}
