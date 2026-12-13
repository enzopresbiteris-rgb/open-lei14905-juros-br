import { COMPETENCIA_INICIAL_TL, SERIES_CONHECIDAS, SERIES_OFICIAIS } from './constantes.mjs';
import { parseCompetencia, parseDataIso } from './calendario.mjs';
import { sha256Canonico } from './canonical-json.mjs';
import { criarErro } from './erros.mjs';
import { RAT_UM, parseDecimalParaEscala, rat, ratAdd, ratDiv, ratFromDecimal } from './racional.mjs';
import { calcularTaxaLegalMensal } from './taxa-legal.mjs';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const EMPTY_TEXT_RE = /^[\x20\t\r\n\v\f\u0085\u00A0\uFEFF]*$/;
const CATALOGO_KEYS = new Set(['id', 'versao', 'linhas']);
const BASE_LINHA_KEYS = ['serie', 'mes', 'fonte', 'disponivelEm', 'natureza'];

const ALLOWED_KEYS_BY_SERIE = Object.freeze({
  BCB_TL: new Set([...BASE_LINHA_KEYS, 'tlPct', 'fatorSelic', 'fatorIpca15', 'diasUteis']),
  BCB_FATOR_SELIC: new Set([...BASE_LINHA_KEYS, 'fatorSelic', 'diasUteis']),
  BCB_FATOR_IPCA15: new Set([...BASE_LINHA_KEYS, 'fatorIpca15']),
  BCB_SELIC_4390: new Set([...BASE_LINHA_KEYS, 'variacaoPct', 'taxaMensalPct', 'coeficiente', 'diasUteis']),
  IBGE_IPCA: new Set([...BASE_LINHA_KEYS, 'variacaoPct']),
  IBGE_IPCA15: new Set([...BASE_LINHA_KEYS, 'variacaoPct']),
  IBGE_INPC: new Set([...BASE_LINHA_KEYS, 'variacaoPct']),
  TJSP_TABELA_PRATICA: new Set([...BASE_LINHA_KEYS, 'coeficiente']),
  CONTRATUAL: new Set([...BASE_LINHA_KEYS, 'variacaoPct', 'taxaMensalPct', 'tlPct', 'coeficiente']),
  SIMULADA: new Set([...BASE_LINHA_KEYS, 'variacaoPct', 'taxaMensalPct', 'tlPct', 'coeficiente']),
});

export function ehTextoNaoVazio(valor) {
  return typeof valor === 'string' && !EMPTY_TEXT_RE.test(valor);
}

export function validarCatalogo(catalogo, { sha256Esperado = null } = {}) {
  if (!catalogo || typeof catalogo !== 'object' || Array.isArray(catalogo)) {
    throw criarErro('E_SCHEMA', 'Catalogo deve ser objeto JSON.');
  }
  for (const k of Object.keys(catalogo)) {
    if (!CATALOGO_KEYS.has(k)) {
      throw criarErro('E_SCHEMA', 'Campo nao reconhecido no catalogo.', { campo: `/${k}` });
    }
  }
  if (!ehTextoNaoVazio(catalogo.id)) {
    throw criarErro('E_SCHEMA', 'Catalogo exige id nao vazio.', { campo: '/id' });
  }
  if (!ehTextoNaoVazio(catalogo.versao)) {
    throw criarErro('E_SCHEMA', 'Catalogo exige versao nao vazia.', { campo: '/versao' });
  }
  if (!Array.isArray(catalogo.linhas)) {
    throw criarErro('E_SCHEMA', 'Catalogo exige lista linhas.', { campo: '/linhas' });
  }

  const sha256 = sha256Canonico(catalogo);
  if (sha256Esperado !== null && sha256Esperado !== undefined) {
    if (typeof sha256Esperado !== 'string' || !SHA256_HEX_RE.test(sha256Esperado)) {
      throw criarErro('E_HASH', 'Hash SHA-256 esperado invalido.', { campo: '/catalogo/sha256' });
    }
    if (sha256 !== sha256Esperado) {
      throw criarErro('E_HASH', 'Hash SHA-256 do catalogo diverge da referencia informada.', { campo: '/catalogo/sha256' });
    }
  }

  const seen = new Set();
  const cobertura = {};

  for (let i = 0; i < catalogo.linhas.length; i += 1) {
    const linha = catalogo.linhas[i];
    const baseCampo = `/linhas[${i}]`;
    if (!linha || typeof linha !== 'object' || Array.isArray(linha)) {
      throw criarErro('E_SCHEMA', 'Linha do catalogo deve ser objeto.', { campo: baseCampo });
    }
    if (typeof linha.serie !== 'string' || !SERIES_CONHECIDAS.includes(linha.serie)) {
      throw criarErro('E_SCHEMA', 'Serie do catalogo invalida ou nao catalogada.', { campo: `${baseCampo}/serie` });
    }
    const allowedSerie = ALLOWED_KEYS_BY_SERIE[linha.serie];
    for (const k of Object.keys(linha)) {
      if (!allowedSerie.has(k)) {
        throw criarErro('E_SCHEMA', `Campo ${k} nao permitido para a serie ${linha.serie}.`, { campo: `${baseCampo}/${k}` });
      }
    }
    parseCompetencia(linha.mes, `${baseCampo}/mes`);
    if (!ehTextoNaoVazio(linha.fonte)) {
      throw criarErro('E_SCHEMA', 'Linha do catalogo exige fonte.', { campo: `${baseCampo}/fonte` });
    }
    if (Object.hasOwn(linha, 'disponivelEm') && linha.disponivelEm !== null) {
      parseDataIso(linha.disponivelEm, `${baseCampo}/disponivelEm`);
    }

    const dedupKey = `${linha.serie}\x1f${linha.mes}`;
    if (seen.has(dedupKey)) {
      throw criarErro('E_INDICE_DUPLICADO', 'Serie e competencia duplicadas no catalogo.', {
        campo: baseCampo,
        competencia: linha.mes,
      });
    }
    seen.add(dedupKey);

    if (linha.serie === 'BCB_TL') {
      if (linha.mes < COMPETENCIA_INICIAL_TL) {
        throw criarErro('E_TL_ANTERIOR', 'Taxa Legal oficial do BCB nao existe antes de 2024-08.', {
          campo: `${baseCampo}/mes`,
          competencia: linha.mes,
        });
      }
      parseDecimalParaEscala(linha.tlPct, {
        campo: `${baseCampo}/tlPct`,
        escalaFixa: 6,
        permitirNegativo: false,
      });
      const temFs = Object.hasOwn(linha, 'fatorSelic') && linha.fatorSelic !== null;
      const temFi = Object.hasOwn(linha, 'fatorIpca15') && linha.fatorIpca15 !== null;
      if (temFs) {
        const fs = parseDecimalParaEscala(linha.fatorSelic, { campo: `${baseCampo}/fatorSelic`, escalaFixa: 8, permitirNegativo: false });
        if (fs.inteiro <= 0n) throw criarErro('E_FATOR', 'fatorSelic deve ser estritamente positivo.', { campo: `${baseCampo}/fatorSelic` });
      }
      if (temFi) {
        const fi = parseDecimalParaEscala(linha.fatorIpca15, { campo: `${baseCampo}/fatorIpca15`, escalaFixa: 4, permitirNegativo: false });
        if (fi.inteiro <= 0n) throw criarErro('E_FATOR', 'fatorIpca15 deve ser estritamente positivo.', { campo: `${baseCampo}/fatorIpca15` });
      }
      if (temFs && temFi) {
        const calc = calcularTaxaLegalMensal({ fatorSelic: linha.fatorSelic, fatorIpca15: linha.fatorIpca15 });
        if (calc.tlPct !== linha.tlPct) {
          throw criarErro('E_TL_DIVERGENTE', 'tlPct publicada diverge dos fatores informados.', {
            campo: `${baseCampo}/tlPct`,
            competencia: linha.mes,
          });
        }
      }
    } else if (linha.serie === 'TJSP_TABELA_PRATICA') {
      const coef = parseDecimalParaEscala(linha.coeficiente, {
        campo: `${baseCampo}/coeficiente`,
        permitirNegativo: false,
      });
      if (coef.inteiro <= 0n) {
        throw criarErro('E_FATOR', 'Coeficiente de tabela pratica deve ser positivo.', {
          campo: `${baseCampo}/coeficiente`,
          competencia: linha.mes,
        });
      }
    } else if (linha.serie === 'BCB_FATOR_SELIC') {
      const f = parseDecimalParaEscala(linha.fatorSelic, {
        campo: `${baseCampo}/fatorSelic`,
        escalaFixa: 8,
        permitirNegativo: false,
      });
      if (f.inteiro <= 0n) {
        throw criarErro('E_FATOR', 'fatorSelic deve ser positivo.', { campo: `${baseCampo}/fatorSelic` });
      }
    } else if (linha.serie === 'BCB_FATOR_IPCA15') {
      const f = parseDecimalParaEscala(linha.fatorIpca15, {
        campo: `${baseCampo}/fatorIpca15`,
        escalaFixa: 4,
        permitirNegativo: false,
      });
      if (f.inteiro <= 0n) {
        throw criarErro('E_FATOR', 'fatorIpca15 deve ser positivo.', { campo: `${baseCampo}/fatorIpca15` });
      }
    } else if (linha.serie === 'IBGE_IPCA' || linha.serie === 'IBGE_IPCA15' || linha.serie === 'IBGE_INPC') {
      const vRat = ratFromDecimal(linha.variacaoPct, { campo: `${baseCampo}/variacaoPct`, permitirNegativo: true });
      const fator = ratAdd(RAT_UM, ratDiv(vRat, rat(100n, 1n)));
      if (fator.n <= 0n) {
        throw criarErro('E_FATOR', 'Variacao mensal produz fator nao positivo.', {
          campo: `${baseCampo}/variacaoPct`,
          competencia: linha.mes,
        });
      }
    } else if (linha.serie === 'BCB_SELIC_4390') {
      const temVar = Object.hasOwn(linha, 'variacaoPct') && linha.variacaoPct !== null;
      const temTaxa = Object.hasOwn(linha, 'taxaMensalPct') && linha.taxaMensalPct !== null;
      const temCoef = Object.hasOwn(linha, 'coeficiente') && linha.coeficiente !== null;
      if (temVar && temTaxa) {
        throw criarErro('E_SCHEMA', 'BCB_SELIC_4390 nao pode conter variacaoPct e taxaMensalPct simultaneamente.', { campo: baseCampo });
      }
      if (!temVar && !temTaxa && !temCoef) {
        throw criarErro('E_SCHEMA', 'BCB_SELIC_4390 exige variacaoPct, taxaMensalPct ou coeficiente.', { campo: baseCampo });
      }
      if (temVar) {
        parseDecimalParaEscala(linha.variacaoPct, { campo: `${baseCampo}/variacaoPct`, permitirNegativo: false });
      }
      if (temTaxa) {
        parseDecimalParaEscala(linha.taxaMensalPct, { campo: `${baseCampo}/taxaMensalPct`, permitirNegativo: false });
      }
      if (temCoef) {
        const cRat = ratFromDecimal(linha.coeficiente, { campo: `${baseCampo}/coeficiente`, permitirNegativo: false });
        if (cRat.n < cRat.d) {
          throw criarErro('E_FATOR', 'Coeficiente Selic fornecido nao pode ser inferior a 1.', { campo: `${baseCampo}/coeficiente` });
        }
      }
    } else {
      // CONTRATUAL ou SIMULADA: exige exatamente um campo financeiro nao conflitante
      const presentes = ['variacaoPct', 'taxaMensalPct', 'tlPct', 'coeficiente'].filter(
        (f) => Object.hasOwn(linha, f) && linha[f] !== null,
      );
      if (presentes.length !== 1) {
        throw criarErro('E_SCHEMA', `Serie ${linha.serie} exige exatamente um campo entre variacaoPct, taxaMensalPct, tlPct ou coeficiente.`, {
          campo: baseCampo,
          competencia: linha.mes,
        });
      }
      const campoValor = presentes[0];
      if (campoValor === 'variacaoPct') {
        const vRat = ratFromDecimal(linha.variacaoPct, { campo: `${baseCampo}/variacaoPct`, permitirNegativo: true });
        if (ratAdd(RAT_UM, ratDiv(vRat, rat(100n, 1n))).n <= 0n) {
          throw criarErro('E_FATOR', 'Variacao mensal produz fator nao positivo.', { campo: `${baseCampo}/variacaoPct` });
        }
      } else if (campoValor === 'taxaMensalPct') {
        parseDecimalParaEscala(linha.taxaMensalPct, { campo: `${baseCampo}/taxaMensalPct`, permitirNegativo: false });
      } else if (campoValor === 'tlPct') {
        parseDecimalParaEscala(linha.tlPct, { campo: `${baseCampo}/tlPct`, escalaFixa: 6, permitirNegativo: false });
      } else {
        const coef = parseDecimalParaEscala(linha.coeficiente, { campo: `${baseCampo}/coeficiente`, permitirNegativo: false });
        if (coef.inteiro <= 0n) {
          throw criarErro('E_FATOR', 'Coeficiente deve ser estritamente positivo.', { campo: `${baseCampo}/coeficiente` });
        }
      }
    }

    if (!Object.hasOwn(cobertura, linha.serie)) {
      cobertura[linha.serie] = { inicio: linha.mes, fim: linha.mes, registros: 0 };
    }
    const cov = cobertura[linha.serie];
    if (linha.mes < cov.inicio) cov.inicio = linha.mes;
    if (linha.mes > cov.fim) cov.fim = linha.mes;
    cov.registros += 1;
  }

  return {
    cobertura,
    id: catalogo.id,
    sha256,
    totalLinhas: String(catalogo.linhas.length),
    valido: true,
    versao: catalogo.versao,
  };
}

export function indexarCatalogo(catalogo) {
  const mapa = new Map();
  for (const linha of catalogo.linhas) {
    mapa.set(`${linha.serie}\x1f${linha.mes}`, linha);
  }
  return mapa;
}

export function buscarRegistroCatalogo(mapa, serie, mes, { corteInformacional = null, permitirParcialNoCorte = false } = {}) {
  const reg = mapa.get(`${serie}\x1f${mes}`) ?? null;
  if (!reg) return null;
  if (corteInformacional !== null) {
    const disp = reg.disponivelEm ?? null;
    if (SERIES_OFICIAIS.includes(serie) && disp === null) {
      throw criarErro('E_INDICE_FUTURO', 'Registro oficial sujeito a corteInformacional exige data disponivelEm.', {
        campo: '/catalogo/linhas',
        competencia: mes,
      });
    }
    if (disp !== null && disp > corteInformacional) {
      if (permitirParcialNoCorte) {
        return null;
      }
      throw criarErro('E_INDICE_FUTURO', 'Indice disponivel apenas apos o corte informacional solicitado.', {
        campo: '/catalogo/linhas',
        competencia: mes,
      });
    }
  }
  return reg;
}
