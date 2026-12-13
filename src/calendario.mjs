import { CONVENCOES_DIAS, DATA_CORTE_LEI_14905 } from './constantes.mjs';
import { criarErro } from './erros.mjs';

const DATA_ISO_RE = /^([0-9]{4})-(0[1-9]|1[0-2])-([0-9]{2})$/;
const COMP_RE = /^([0-9]{4})-(0[1-9]|1[0-2])$/;

export function ehBissexto(ano) {
  return (ano % 4 === 0 && ano % 100 !== 0) || (ano % 400 === 0);
}

export function diasNoMes(ano, mes) {
  if (mes === 2) return ehBissexto(ano) ? 29 : 28;
  if (mes === 4 || mes === 6 || mes === 9 || mes === 11) return 30;
  return 31;
}

export function parseCompetencia(comp, campo = null) {
  if (typeof comp !== 'string') {
    throw criarErro('E_DATA', 'Competencia deve ser string YYYY-MM.', { campo });
  }
  const m = COMP_RE.exec(comp);
  if (!m) {
    throw criarErro('E_DATA', 'Competencia invalida. Use YYYY-MM.', { campo });
  }
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  if (ano < 1900 || ano > 2999) {
    throw criarErro('E_DATA', 'Ano de competencia fora do intervalo suportado (1900..2999).', { campo });
  }
  return { ano, mes, diasMes: diasNoMes(ano, mes) };
}

export function parseDataIso(dataStr, campo = null) {
  if (typeof dataStr !== 'string') {
    throw criarErro('E_DATA', 'Data deve ser string YYYY-MM-DD.', { campo });
  }
  const m = DATA_ISO_RE.exec(dataStr);
  if (!m) {
    throw criarErro('E_DATA', 'Formato de data invalido. Use YYYY-MM-DD.', { campo });
  }
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (ano < 1900 || ano > 2999) {
    throw criarErro('E_DATA', 'Ano fora do intervalo suportado (1900..2999).', { campo });
  }
  const maxDia = diasNoMes(ano, mes);
  if (dia < 1 || dia > maxDia) {
    throw criarErro('E_DATA', 'Data inexistente no calendario gregoriano.', { campo });
  }
  return { ano, mes, dia };
}

function ymdParaOrdinal(ano, mes, dia) {
  const y = ano - (mes <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (mes + (mes > 2 ? -3 : 9)) + 2) / 5) + dia - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

// Algoritmo civil Howard Hinnant: dias desde 1970-01-01 (epoca comum Node e Python)
export function dataParaOrdinal(dataStr, campo = null) {
  const { ano, mes, dia } = parseDataIso(dataStr, campo);
  return ymdParaOrdinal(ano, mes, dia);
}

export function ordinalParaData(ordinal) {
  if (typeof ordinal !== 'number' || !Number.isSafeInteger(ordinal)) {
    throw criarErro('E_DATA', 'Ordinal de data deve ser inteiro seguro.');
  }
  const z = ordinal + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const dia = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const mes = mp + (mp < 10 ? 3 : -9);
  const ano = y + (mes <= 2 ? 1 : 0);
  return `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

export function competenciaDeData(dataStr) {
  parseDataIso(dataStr);
  return dataStr.slice(0, 7);
}

export function primeiroDiaMesOrdinal(ano, mes) {
  return ymdParaOrdinal(ano, mes, 1);
}

export function ultimoDiaMesOrdinal(ano, mes) {
  return ymdParaOrdinal(ano, mes, diasNoMes(ano, mes));
}

export function normalizarIntervalo(dataBase, dataFinal, convencaoDias = 'excluir_inicio_incluir_fim') {
  if (!CONVENCOES_DIAS.includes(convencaoDias)) {
    throw criarErro('E_SCHEMA', 'Convencao de dias invalida.', { campo: '/convencaoDias' });
  }
  const ordBase = dataParaOrdinal(dataBase, '/dataBase');
  const ordFim = dataParaOrdinal(dataFinal, '/dataFinal');
  if (ordFim < ordBase) {
    throw criarErro('E_PERIODO', 'dataFinal nao pode ser anterior a dataBase.', { campo: '/dataFinal' });
  }
  let inicioIncluido;
  let fimExcluido;
  if (convencaoDias === 'excluir_inicio_incluir_fim') {
    inicioIncluido = ordBase + 1;
    fimExcluido = ordFim + 1;
  } else if (convencaoDias === 'incluir_ambos') {
    inicioIncluido = ordBase;
    fimExcluido = ordFim + 1;
  } else {
    inicioIncluido = ordBase;
    fimExcluido = ordFim;
  }
  return { inicioIncluido, fimExcluido };
}

export function segmentarPeriodo({
  dataBase,
  dataFinal,
  convencaoDias = 'excluir_inicio_incluir_fim',
  primeiroDiaCorrecao = null,
  primeiroDiaJuros = null,
  datasCorteExtras = [],
}) {
  const { inicioIncluido, fimExcluido } = normalizarIntervalo(dataBase, dataFinal, convencaoDias);
  if (inicioIncluido >= fimExcluido) {
    return [];
  }

  const ordCorteLei = dataParaOrdinal(DATA_CORTE_LEI_14905);
  const ordCorr = primeiroDiaCorrecao === null ? null : dataParaOrdinal(primeiroDiaCorrecao, '/primeiroDiaCorrecao');
  const ordJuros = primeiroDiaJuros === null ? null : dataParaOrdinal(primeiroDiaJuros, '/primeiroDiaJuros');

  const pontosSet = new Set([inicioIncluido, fimExcluido]);
  if (ordCorteLei > inicioIncluido && ordCorteLei < fimExcluido) {
    pontosSet.add(ordCorteLei);
  }
  if (ordCorr !== null && ordCorr > inicioIncluido && ordCorr < fimExcluido) {
    pontosSet.add(ordCorr);
  }
  if (ordJuros !== null && ordJuros > inicioIncluido && ordJuros < fimExcluido) {
    pontosSet.add(ordJuros);
  }
  for (const dataCorte of datasCorteExtras) {
    const ord = dataParaOrdinal(dataCorte) + 1;
    if (ord > inicioIncluido && ord < fimExcluido) {
      pontosSet.add(ord);
    }
  }

  let { ano, mes } = parseDataIso(ordinalParaData(inicioIncluido));
  while (true) {
    const proxAno = mes === 12 ? ano + 1 : ano;
    const proxMes = mes === 12 ? 1 : mes + 1;
    const ordProx = primeiroDiaMesOrdinal(proxAno, proxMes);
    if (ordProx >= fimExcluido) break;
    pontosSet.add(ordProx);
    ano = proxAno;
    mes = proxMes;
  }

  const pontos = [...pontosSet].sort((a, b) => a - b);
  const segmentos = [];
  for (let i = 0; i < pontos.length - 1; i += 1) {
    const ini = pontos[i];
    const fimExcl = pontos[i + 1];
    const fimIncl = fimExcl - 1;
    const iniStr = ordinalParaData(ini);
    const fimStr = ordinalParaData(fimIncl);
    const { ano: sAno, mes: sMes, dia: iniDia } = parseDataIso(iniStr);
    const { dia: fimDia } = parseDataIso(fimStr);
    const dMes = diasNoMes(sAno, sMes);
    const dias = fimExcl - ini;
    segmentos.push({
      competencia: `${String(sAno).padStart(4, '0')}-${String(sMes).padStart(2, '0')}`,
      inicioIncluido: iniStr,
      fimIncluido: fimStr,
      inicioDiaMes: iniDia,
      fimDiaMes: fimDia,
      dias: String(dias),
      diasMes: String(dMes),
      periodoLei14905: ini >= ordCorteLei,
      correcaoAtiva: ordCorr !== null && ini >= ordCorr,
      jurosAtivos: ordJuros !== null && ini >= ordJuros,
    });
  }
  return segmentos;
}
