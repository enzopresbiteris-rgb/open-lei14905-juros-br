import { PRECISAO_PRO_RATA } from './constantes.mjs';
import { criarErro } from './erros.mjs';
import { parseCompetencia } from './calendario.mjs';
import {
  RAT_UM,
  arredondarRacionalParaInteiro,
  formatarInteiroEscala,
  formatarRacionalArredondado,
  parseDecimalParaEscala,
  potenciaRacionalArredondada,
  rat,
  ratDiv,
  ratFromDecimal,
  ratMul,
  ratToJson,
  validarInteiroStr,
} from './racional.mjs';

const MAX_DIAS_UTEIS_MES = 23n;

export function calcularTaxaLegalMensal(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularTaxaLegalMensal deve ser objeto.');
  }
  const chavesPermitidas = new Set(['fatorSelic', 'fatorIpca15']);
  for (const chave of Object.keys(entrada)) {
    if (!chavesPermitidas.has(chave)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularTaxaLegalMensal.', { campo: `/${chave}` });
    }
  }
  const fs = parseDecimalParaEscala(entrada.fatorSelic, {
    campo: '/fatorSelic',
    escalaFixa: 8,
    permitirNegativo: false,
  });
  const fi = parseDecimalParaEscala(entrada.fatorIpca15, {
    campo: '/fatorIpca15',
    escalaFixa: 4,
    permitirNegativo: false,
  });
  if (fs.inteiro <= 0n) {
    throw criarErro('E_FATOR', 'fatorSelic deve ser estritamente positivo.', { campo: '/fatorSelic' });
  }
  if (fi.inteiro <= 0n) {
    throw criarErro('E_FATOR', 'fatorIpca15 deve ser estritamente positivo.', { campo: '/fatorIpca15' });
  }

  const fiScaled = fi.inteiro * 10000n;
  const brutaPct = rat(100n * (fs.inteiro - fiScaled), fiScaled);
  const pisoZero = brutaPct.n < 0n;
  const tlPct = pisoZero
    ? '0.000000'
    : formatarRacionalArredondado(brutaPct, 6, 'ROUND_HALF_EVEN');

  return {
    brutaPct: ratToJson(brutaPct),
    pisoZero,
    tlPct,
  };
}

export function calcularFatorSelicDiario(taxaAnualPct) {
  const { inteiro } = parseDecimalParaEscala(taxaAnualPct, {
    campo: '/taxaAnualPct',
    escalaFixa: 2,
    permitirNegativo: false,
  });
  const A = 10000n + inteiro;
  const B = 10000n;
  const fdScaled = potenciaRacionalArredondada(A, B, 1n, 252n, 8, 'ROUND_HALF_EVEN');
  return formatarInteiroEscala(fdScaled, 8);
}

export function calcularFatorSelic(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularFatorSelic deve ser objeto.');
  }

  if (Object.hasOwn(entrada, 'fatorAnterior') && entrada.fatorAnterior !== null && entrada.fatorAnterior !== undefined) {
    const allowed = new Set(['fatorAnterior', 'diasUteisAtual', 'diasUteisAnterior']);
    for (const k of Object.keys(entrada)) {
      if (!allowed.has(k)) {
        throw criarErro('E_SCHEMA', 'Campo nao reconhecido no modo contingencia de calcularFatorSelic.', { campo: `/${k}` });
      }
    }
    const fAnt = parseDecimalParaEscala(entrada.fatorAnterior, {
      campo: '/fatorAnterior',
      escalaFixa: 8,
      permitirNegativo: false,
    });
    if (fAnt.inteiro <= 0n) {
      throw criarErro('E_FATOR', 'fatorAnterior deve ser estritamente positivo.', { campo: '/fatorAnterior' });
    }
    const nm = validarInteiroStr(entrada.diasUteisAtual, { campo: '/diasUteisAtual', permitirNegativo: false });
    const nmd = validarInteiroStr(entrada.diasUteisAnterior, { campo: '/diasUteisAnterior', permitirNegativo: false });
    if (nm <= 0n || nmd <= 0n) {
      throw criarErro('E_FATOR', 'diasUteisAtual e diasUteisAnterior devem ser positivos.');
    }
    if (nm > MAX_DIAS_UTEIS_MES || nmd > MAX_DIAS_UTEIS_MES) {
      throw criarErro('E_PERIODO', 'diasUteisAtual e diasUteisAnterior nao podem exceder 23 dias uteis por mes.');
    }
    const scaled = potenciaRacionalArredondada(fAnt.inteiro, 100000000n, nm, nmd, 8, 'ROUND_HALF_EVEN');
    return {
      contingencia: true,
      fatorSelic: formatarInteiroEscala(scaled, 8),
    };
  }

  if (Object.hasOwn(entrada, 'taxaAnualPct') && entrada.taxaAnualPct !== null && entrada.taxaAnualPct !== undefined) {
    const allowed = new Set(['taxaAnualPct']);
    for (const k of Object.keys(entrada)) {
      if (!allowed.has(k)) {
        throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularFatorSelic.', { campo: `/${k}` });
      }
    }
    return {
      contingencia: false,
      fatorDiario: calcularFatorSelicDiario(entrada.taxaAnualPct),
    };
  }

  const allowed = new Set(['fatoresDiarios', 'taxasAnuaisPct']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularFatorSelic.', { campo: `/${k}` });
    }
  }
  const temFatores = Array.isArray(entrada.fatoresDiarios);
  const temTaxas = Array.isArray(entrada.taxasAnuaisPct);
  if (temFatores === temTaxas) {
    throw criarErro('E_SCHEMA', 'Informe exatamente fatoresDiarios, taxasAnuaisPct, taxaAnualPct ou fatorAnterior.');
  }

  const fatoresLista = temFatores
    ? entrada.fatoresDiarios
    : entrada.taxasAnuaisPct.map((taxa) => calcularFatorSelicDiario(taxa));

  if (fatoresLista.length === 0) {
    throw criarErro('E_FATOR', 'Lista de fatores diarios nao pode ser vazia.');
  }
  if (BigInt(fatoresLista.length) > MAX_DIAS_UTEIS_MES) {
    throw criarErro('E_PERIODO', 'Lista mensal de fatores diarios nao pode exceder 23 dias uteis.');
  }

  let prod = RAT_UM;
  for (let i = 0; i < fatoresLista.length; i += 1) {
    const f = parseDecimalParaEscala(fatoresLista[i], {
      campo: `/fatoresDiarios[${i}]`,
      escalaFixa: 8,
      permitirNegativo: false,
    });
    if (f.inteiro <= 0n) {
      throw criarErro('E_FATOR', 'Fator diario deve ser estritamente positivo.', { campo: `/fatoresDiarios[${i}]` });
    }
    prod = ratMul(prod, rat(f.inteiro, 100000000n));
  }

  return {
    contingencia: false,
    diasUteis: String(fatoresLista.length),
    fatorSelic: formatarRacionalArredondado(prod, 8, 'ROUND_HALF_EVEN'),
  };
}

export function calcularFatorIpca15(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularFatorIpca15 deve ser objeto.');
  }
  if (Object.hasOwn(entrada, 'fatorAnterior') && entrada.fatorAnterior !== null && entrada.fatorAnterior !== undefined) {
    const allowed = new Set(['fatorAnterior']);
    for (const k of Object.keys(entrada)) {
      if (!allowed.has(k)) {
        throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularFatorIpca15.', { campo: `/${k}` });
      }
    }
    const fAnt = parseDecimalParaEscala(entrada.fatorAnterior, {
      campo: '/fatorAnterior',
      escalaFixa: 4,
      permitirNegativo: false,
    });
    if (fAnt.inteiro <= 0n) {
      throw criarErro('E_FATOR', 'fatorAnterior deve ser estritamente positivo.', { campo: '/fatorAnterior' });
    }
    return {
      contingencia: true,
      fatorIpca15: formatarInteiroEscala(fAnt.inteiro, 4),
    };
  }
  const allowed = new Set(['variacaoPct']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularFatorIpca15.', { campo: `/${k}` });
    }
  }
  const v = parseDecimalParaEscala(entrada.variacaoPct, {
    campo: '/variacaoPct',
    escalaFixa: 2,
    permitirNegativo: true,
  });
  const scaled = 10000n + v.inteiro;
  if (scaled <= 0n) {
    throw criarErro('E_FATOR', 'Variacao produz fator IPCA-15 nao positivo.', { campo: '/variacaoPct' });
  }
  return {
    contingencia: false,
    fatorIpca15: formatarInteiroEscala(scaled, 4),
  };
}

// Ferramenta matematica generica de pro-rata mensal (aplicavel a competencias da Taxa Legal a partir de 2024-08 ou simulacoes genericas)
export function calcularProRata(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw criarErro('E_SCHEMA', 'Entrada de calcularProRata deve ser objeto.');
  }
  const allowed = new Set(['competencia', 'tlPct', 'dias', 'precisao']);
  for (const k of Object.keys(entrada)) {
    if (!allowed.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido em calcularProRata.', { campo: `/${k}` });
    }
  }
  const { diasMes } = parseCompetencia(entrada.competencia, '/competencia');
  const tlRat = ratFromDecimal(entrada.tlPct, {
    campo: '/tlPct',
    escalaFixa: 6,
    permitirNegativo: false,
  });
  const diasBig = validarInteiroStr(entrada.dias, { campo: '/dias', permitirNegativo: false });
  const diasMesBig = BigInt(diasMes);
  if (diasBig > diasMesBig) {
    throw criarErro('E_PERIODO', 'dias excede o numero de dias corridos da competencia.', {
      campo: '/dias',
      competencia: entrada.competencia,
    });
  }
  const precisao = Object.hasOwn(entrada, 'precisao') ? entrada.precisao : 'racional_exato';
  if (typeof precisao !== 'string' || !PRECISAO_PRO_RATA.includes(precisao)) {
    throw criarErro('E_SCHEMA', 'Modo de precisao pro-rata invalido.', { campo: '/precisao' });
  }

  const propPctRat = ratMul(tlRat, rat(diasBig, diasMesBig));
  const taxaProporcionalPct = formatarRacionalArredondado(propPctRat, 6, 'ROUND_HALF_EVEN');

  let taxaUnitariaExata;
  if (precisao === 'bcb_6_pct') {
    const pctArredInt = arredondarRacionalParaInteiro(propPctRat, 6, 'ROUND_HALF_EVEN');
    taxaUnitariaExata = rat(pctArredInt, 100000000n);
  } else {
    taxaUnitariaExata = ratDiv(propPctRat, rat(100n, 1n));
  }

  return {
    dias: diasBig.toString(),
    diasMes: String(diasMes),
    taxaProporcionalPct,
    taxaUnitariaExata: ratToJson(taxaUnitariaExata),
  };
}
