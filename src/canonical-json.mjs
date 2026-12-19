import { createHash } from 'node:crypto';
import { criarErro } from './erros.mjs';

const ASCII_KEY_RE = /^[\x20-\x7E]+$/;
const NUMERIC_KEY_RE = /^(?:0|[1-9][0-9]*)$/;
const SAFE_INT_TOKEN_RE = /^-?(?:0|[1-9][0-9]*)$/;
const NUM_TOKEN_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const MAX_SAFE_BIGINT = 9007199254740991n;
const MAX_DEPTH = 64;

function contemSurrogateIsolado(texto) {
  for (let i = 0; i < texto.length; i += 1) {
    const code = texto.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) {
      if (i + 1 >= texto.length) return true;
      const next = texto.charCodeAt(i + 1);
      if (next < 0xDC00 || next > 0xDFFF) return true;
      i += 1;
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true;
    }
  }
  return false;
}

function ehPlanoObjeto(valor) {
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) return false;
  const proto = Object.getPrototypeOf(valor);
  return proto === Object.prototype || proto === null;
}

export function validarDominioCanonico(valor, caminho = '$') {
  if (valor === null || typeof valor === 'boolean') {
    return;
  }
  if (typeof valor === 'string') {
    if (contemSurrogateIsolado(valor)) {
      throw criarErro('E_SCHEMA', 'Substituto Unicode isolado nao e permitido no dominio canonico.', { campo: caminho });
    }
    return;
  }
  if (typeof valor === 'number') {
    if (!Number.isSafeInteger(valor) || Object.is(valor, -0)) {
      throw criarErro('E_DECIMAL', 'Numero JSON deve ser inteiro seguro ou string decimal exata.', { campo: caminho });
    }
    return;
  }
  if (typeof valor === 'undefined' || typeof valor === 'bigint' || typeof valor === 'function' || typeof valor === 'symbol') {
    throw criarErro('E_SCHEMA', 'Tipo nao serializavel no dominio canonico.', { campo: caminho });
  }
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i += 1) {
      validarDominioCanonico(valor[i], `${caminho}[${i}]`);
    }
    return;
  }
  if (!ehPlanoObjeto(valor) || typeof valor.toJSON === 'function') {
    throw criarErro('E_SCHEMA', 'Objeto com prototipo ou serializacao customizada nao e permitido.', { campo: caminho });
  }
  for (const chave of Object.keys(valor)) {
    if (!ASCII_KEY_RE.test(chave)) {
      throw criarErro('E_SCHEMA', 'Chave de objeto deve ser ASCII imprimivel.', { campo: `${caminho}.${chave}` });
    }
    if (NUMERIC_KEY_RE.test(chave)) {
      throw criarErro('E_SCHEMA', 'Chave puramente numerica nao e permitida no dominio canonico.', { campo: `${caminho}.${chave}` });
    }
    validarDominioCanonico(valor[chave], `${caminho}.${chave}`);
  }
}

function ordenarObjeto(valor) {
  if (Array.isArray(valor)) {
    return valor.map(ordenarObjeto);
  }
  if (valor !== null && typeof valor === 'object') {
    const out = {};
    const chaves = Object.keys(valor).sort();
    for (const chave of chaves) {
      Object.defineProperty(out, chave, {
        value: ordenarObjeto(valor[chave]),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return out;
  }
  return valor;
}

export function jsonCanonico(valor) {
  validarDominioCanonico(valor);
  return JSON.stringify(ordenarObjeto(valor));
}

export function jsonFormatado(valor) {
  validarDominioCanonico(valor);
  return `${JSON.stringify(ordenarObjeto(valor), null, 2)}\n`;
}

export function sha256Canonico(valor) {
  return createHash('sha256').update(jsonCanonico(valor), 'utf8').digest('hex');
}

// Parser estrito compartilhado entre Node e Python:
// - profundidade maxima 64
// - rejeita chaves duplicadas em ordem esquerda->direita, topo->base
// - rejeita -0, decimais/exponenciais JSON e inteiros fora de MAX_SAFE_INTEGER com E_DECIMAL
// - rejeita substitutos Unicode isolados com E_SCHEMA
export function parseJsonEstrito(raw) {
  if (typeof raw !== 'string') {
    throw criarErro('E_SCHEMA', 'Entrada JSON deve ser string UTF-8.');
  }
  const texto = raw;
  const n = texto.length;
  let pos = 0;

  function pularEspacos() {
    while (pos < n) {
      const c = texto.charCodeAt(pos);
      if (c === 32 || c === 9 || c === 10 || c === 13) {
        pos += 1;
      } else {
        break;
      }
    }
  }

  function lerString() {
    const start = pos;
    if (texto[pos] !== '"') {
      throw criarErro('E_SCHEMA', 'JSON invalido: string esperada.');
    }
    pos += 1;
    while (pos < n) {
      const ch = texto[pos];
      if (ch === '\\') {
        pos += 2;
        continue;
      }
      if (ch === '"') {
        pos += 1;
        let dec;
        try {
          dec = JSON.parse(texto.slice(start, pos));
        } catch {
          throw criarErro('E_SCHEMA', 'JSON invalido: sequencia de escape invalida.');
        }
        if (contemSurrogateIsolado(dec)) {
          throw criarErro('E_SCHEMA', 'Substituto Unicode isolado nao e permitido em string JSON.');
        }
        return dec;
      }
      if (texto.charCodeAt(pos) < 0x20) {
        throw criarErro('E_SCHEMA', 'JSON invalido: caractere de controle em string.');
      }
      pos += 1;
    }
    throw criarErro('E_SCHEMA', 'JSON invalido: string nao terminada.');
  }

  function lerValor(profundidade) {
    if (profundidade > MAX_DEPTH) {
      throw criarErro('E_SCHEMA', 'JSON excede profundidade maxima permitida.');
    }
    pularEspacos();
    if (pos >= n) {
      throw criarErro('E_SCHEMA', 'JSON invalido: fim inesperado.');
    }
    const ch = texto[pos];
    if (ch === '{') {
      pos += 1;
      pularEspacos();
      const seen = new Set();
      if (pos < n && texto[pos] === '}') {
        pos += 1;
        return;
      }
      while (pos < n) {
        pularEspacos();
        const key = lerString();
        if (seen.has(key)) {
          throw criarErro('E_JSON_DUPLICADO', 'Chave JSON duplicada detectada.', { campo: key });
        }
        seen.add(key);
        pularEspacos();
        if (texto[pos] !== ':') {
          throw criarErro('E_SCHEMA', 'JSON invalido: ":" esperado.');
        }
        pos += 1;
        lerValor(profundidade + 1);
        pularEspacos();
        if (texto[pos] === ',') {
          pos += 1;
          continue;
        }
        if (texto[pos] === '}') {
          pos += 1;
          return;
        }
        throw criarErro('E_SCHEMA', 'JSON invalido: "," ou "}" esperado.');
      }
      throw criarErro('E_SCHEMA', 'JSON invalido: objeto nao fechado.');
    }
    if (ch === '[') {
      pos += 1;
      pularEspacos();
      if (pos < n && texto[pos] === ']') {
        pos += 1;
        return;
      }
      while (pos < n) {
        lerValor(profundidade + 1);
        pularEspacos();
        if (texto[pos] === ',') {
          pos += 1;
          continue;
        }
        if (texto[pos] === ']') {
          pos += 1;
          return;
        }
        throw criarErro('E_SCHEMA', 'JSON invalido: "," ou "]" esperado.');
      }
      throw criarErro('E_SCHEMA', 'JSON invalido: array nao fechado.');
    }
    if (ch === '"') {
      lerString();
      return;
    }
    if (texto.startsWith('true', pos)) {
      pos += 4;
      return;
    }
    if (texto.startsWith('false', pos)) {
      pos += 5;
      return;
    }
    if (texto.startsWith('null', pos)) {
      pos += 4;
      return;
    }
    NUM_TOKEN_RE.lastIndex = pos;
    const numMatch = NUM_TOKEN_RE.exec(texto);
    if (numMatch) {
      const tok = numMatch[0];
      pos += tok.length;
      if (tok === '-0' || !SAFE_INT_TOKEN_RE.test(tok)) {
        throw criarErro('E_DECIMAL', 'Numero JSON deve ser inteiro seguro sem decimais, expoente ou -0.');
      }
      if (tok.length > 17) {
        throw criarErro('E_DECIMAL', 'Inteiro JSON excede MAX_SAFE_INTEGER; utilize string decimal exata.');
      }
      const bi = BigInt(tok);
      if (bi < -MAX_SAFE_BIGINT || bi > MAX_SAFE_BIGINT) {
        throw criarErro('E_DECIMAL', 'Inteiro JSON excede MAX_SAFE_INTEGER; utilize string decimal exata.');
      }
      return;
    }
    throw criarErro('E_SCHEMA', 'JSON invalido: token inesperado.');
  }

  lerValor(0);
  pularEspacos();
  if (pos !== n) {
    throw criarErro('E_SCHEMA', 'JSON invalido: conteudo excedente apos raiz.');
  }
  try {
    return JSON.parse(texto);
  } catch {
    throw criarErro('E_SCHEMA', 'JSON invalido.');
  }
}
