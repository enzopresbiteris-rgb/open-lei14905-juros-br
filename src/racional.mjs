import { MODOS_ARREDONDAMENTO } from './constantes.mjs';
import { criarErro } from './erros.mjs';

const INTEIRO_RE = /^-?(?:0|[1-9][0-9]*)$/;
const CENTAVOS_RE = /^(?:0|[1-9][0-9]*)$/;
const DECIMAL_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export function gcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function pow10(exp) {
  if (!Number.isInteger(exp) || exp < 0 || exp > 200) {
    throw criarErro('E_ESCALA', 'Escala decimal fora do intervalo permitido.');
  }
  return 10n ** BigInt(exp);
}

export function rat(n, d = 1n) {
  if (typeof n !== 'bigint' || typeof d !== 'bigint') {
    throw criarErro('E_DECIMAL', 'Numerador e denominador devem ser inteiros BigInt.');
  }
  if (d === 0n) {
    throw criarErro('E_FATOR', 'Denominador nao pode ser zero.');
  }
  if (n === 0n) {
    return { n: 0n, d: 1n };
  }
  let num = n;
  let den = d;
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcd(num, den);
  return { n: num / g, d: den / g };
}

export const RAT_ZERO = Object.freeze({ n: 0n, d: 1n });
export const RAT_UM = Object.freeze({ n: 1n, d: 1n });

export function ratAdd(a, b) {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function ratSub(a, b) {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function ratMul(a, b) {
  return rat(a.n * b.n, a.d * b.d);
}

export function ratDiv(a, b) {
  if (b.n === 0n) {
    throw criarErro('E_FATOR', 'Divisao por zero em operacao racional.');
  }
  return rat(a.n * b.d, a.d * b.n);
}

export function ratCmp(a, b) {
  const lhs = a.n * b.d;
  const rhs = b.n * a.d;
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function ratMin(a, b) {
  return ratCmp(a, b) <= 0 ? a : b;
}

export function ratMax(a, b) {
  return ratCmp(a, b) >= 0 ? a : b;
}

export function ratToJson(r) {
  const norm = rat(r.n, r.d);
  return {
    d: norm.d.toString(),
    n: norm.n.toString(),
  };
}

export function validarInteiroStr(valor, { campo = null, permitirNegativo = true } = {}) {
  if (typeof valor === 'number') {
    throw criarErro('E_FLOAT', 'Valor numerico financeiro deve ser string exata, nunca number.', { campo });
  }
  if (typeof valor !== 'string') {
    throw criarErro('E_DECIMAL', 'Inteiro canonico deve ser string.', { campo });
  }
  if (valor === '-0') {
    throw criarErro('E_DECIMAL', 'Zero negativo nao e permitido.', { campo });
  }
  const re = permitirNegativo ? INTEIRO_RE : CENTAVOS_RE;
  if (!re.test(valor)) {
    throw criarErro('E_DECIMAL', 'Representacao inteira invalida.', { campo });
  }
  return BigInt(valor);
}

export function validarCentavosStr(valor, campo = null) {
  return validarInteiroStr(valor, { campo, permitirNegativo: false });
}

export function parseDecimalParaEscala(
  valor,
  { campo = null, escalaFixa = null, permitirNegativo = true } = {},
) {
  if (typeof valor === 'number') {
    throw criarErro('E_FLOAT', 'Valor decimal financeiro deve ser string exata, nunca number.', { campo });
  }
  if (typeof valor !== 'string') {
    throw criarErro('E_DECIMAL', 'Valor decimal deve ser string.', { campo });
  }
  if (!DECIMAL_RE.test(valor)) {
    throw criarErro('E_DECIMAL', 'String decimal fora da gramatica canonica.', { campo });
  }
  if (valor.startsWith('-')) {
    const semSinal = valor.slice(1);
    if (/^0(?:\.0+)?$/.test(semSinal)) {
      throw criarErro('E_DECIMAL', 'Zero negativo nao e permitido.', { campo });
    }
    if (!permitirNegativo) {
      throw criarErro('E_DECIMAL', 'Valor negativo nao e permitido neste campo.', { campo });
    }
  }
  const neg = valor.startsWith('-');
  const corpo = neg ? valor.slice(1) : valor;
  const dot = corpo.indexOf('.');
  const intPart = dot === -1 ? corpo : corpo.slice(0, dot);
  const fracPart = dot === -1 ? '' : corpo.slice(dot + 1);
  if (escalaFixa !== null && fracPart.length !== escalaFixa) {
    throw criarErro('E_ESCALA', `Esperadas exatamente ${escalaFixa} casas decimais.`, { campo });
  }
  const combinado = BigInt(`${intPart}${fracPart}`);
  return {
    inteiro: neg ? -combinado : combinado,
    escala: fracPart.length,
  };
}

export function ratFromDecimal(valor, opcoes = {}) {
  const { inteiro, escala } = parseDecimalParaEscala(valor, opcoes);
  return rat(inteiro, pow10(escala));
}

export function formatarInteiroEscala(valorBigInt, escala) {
  if (typeof valorBigInt !== 'bigint') {
    throw criarErro('E_DECIMAL', 'Valor deve ser BigInt.');
  }
  if (!Number.isInteger(escala) || escala < 0) {
    throw criarErro('E_ESCALA', 'Escala decimal invalida.');
  }
  if (escala === 0) {
    return valorBigInt.toString();
  }
  const neg = valorBigInt < 0n;
  const absStr = (neg ? -valorBigInt : valorBigInt).toString().padStart(escala + 1, '0');
  const intPart = absStr.slice(0, absStr.length - escala);
  const fracPart = absStr.slice(absStr.length - escala);
  const prefix = neg && valorBigInt !== 0n ? '-' : '';
  return `${prefix}${intPart}.${fracPart}`;
}

export function arredondarRazao(n, d, modo = 'ROUND_HALF_EVEN') {
  if (typeof n !== 'bigint' || typeof d !== 'bigint') {
    throw criarErro('E_DECIMAL', 'arredondarRazao exige inteiros BigInt.');
  }
  if (d <= 0n) {
    throw criarErro('E_FATOR', 'Denominador deve ser positivo em arredondarRazao.');
  }
  if (!MODOS_ARREDONDAMENTO.includes(modo)) {
    throw criarErro('E_ROUNDING_MODE', 'Modo de arredondamento invalido.');
  }
  const negativo = n < 0n;
  const a = negativo ? -n : n;
  const q = a / d;
  const r = a % d;
  const dobro = 2n * r;
  const incrementar = (
    dobro > d
    || (dobro === d && (modo === 'ROUND_HALF_UP' || q % 2n === 1n))
  );
  const resultado = q + (incrementar ? 1n : 0n);
  if (resultado === 0n) return 0n;
  return negativo ? -resultado : resultado;
}

export function arredondarRacionalParaInteiro(r, escala = 0, modo = 'ROUND_HALF_EVEN') {
  const fator = pow10(escala);
  return arredondarRazao(r.n * fator, r.d, modo);
}

export function formatarRacionalArredondado(r, escala, modo = 'ROUND_HALF_EVEN') {
  return formatarInteiroEscala(arredondarRacionalParaInteiro(r, escala, modo), escala);
}

function intFloorKthRoot(target, k) {
  if (target < 0n) {
    throw criarErro('E_FATOR', 'Radicando nao pode ser negativo.');
  }
  if (target === 0n) return 0n;
  if (k === 1n) return target;
  const bits = BigInt(target.toString(2).length);
  const approxBits = (bits + k - 1n) / k;
  let high = 1n << (approxBits + 1n);
  let low = 0n;
  while (low < high) {
    const mid = (low + high + 1n) >> 1n;
    if (mid ** k <= target) {
      low = mid;
    } else {
      high = mid - 1n;
    }
  }
  return low;
}

// Calcula R_{escala, modo}((A / B)^(numExp / denExp)) por aritmetica exata em BigInt (Secao 10.6)
export function potenciaRacionalArredondada(A, B, numExp, denExp, escala, modo = 'ROUND_HALF_EVEN') {
  if (
    typeof A !== 'bigint'
    || typeof B !== 'bigint'
    || typeof numExp !== 'bigint'
    || typeof denExp !== 'bigint'
  ) {
    throw criarErro('E_DECIMAL', 'Parametros de potencia racional devem ser BigInt.');
  }
  if (A <= 0n || B <= 0n || numExp < 0n || denExp <= 0n) {
    throw criarErro('E_FATOR', 'Fatores e expoente racional devem ser estritamente positivos.');
  }
  if (!MODOS_ARREDONDAMENTO.includes(modo)) {
    throw criarErro('E_ROUNDING_MODE', 'Modo de arredondamento invalido.');
  }
  const gExp = gcd(numExp, denExp);
  const p = numExp / gExp;
  const k = denExp / gExp;
  const Q = pow10(escala);

  if (p === 0n) {
    return Q;
  }

  const gBase = gcd(A, B);
  const aRed = A / gBase;
  const bRed = B / gBase;

  const numPow = aRed ** p;
  const denPow = bRed ** p;

  if (k === 1n) {
    return arredondarRazao(numPow * Q, denPow, modo);
  }

  const qPow = Q ** k;
  const lhsFloorTarget = (numPow * qPow) / denPow;
  let z = intFloorKthRoot(lhsFloorTarget, k);

  // Garantir que z e exatamente o maior inteiro com z^k * denPow <= numPow * qPow
  while (((z + 1n) ** k) * denPow <= numPow * qPow) {
    z += 1n;
  }
  while (z > 0n && (z ** k) * denPow > numPow * qPow) {
    z -= 1n;
  }

  const midLhs = ((2n * z + 1n) ** k) * denPow;
  const midRhs = (2n ** k) * numPow * qPow;

  if (midLhs < midRhs) {
    return z + 1n;
  }
  if (midLhs > midRhs) {
    return z;
  }
  // Empate exato
  if (modo === 'ROUND_HALF_UP' || z % 2n === 1n) {
    return z + 1n;
  }
  return z;
}
