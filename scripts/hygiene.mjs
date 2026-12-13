import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const longDashes = [0x2013, 0x2014].map((code) => String.fromCodePoint(code));
const contact = 'enzopresbiteris@adv.oabsp.org.br';
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_PRIVATE_TERMS_BYTES = 256 * 1024;

const policies = [
  ['caminho absoluto local', /(?:^|[^\w])(?:[a-z]:(?:\\+|\/+)|\\\\[a-z])(?=[a-z.$~])|(?:^|[\s"'(])(?:\/home\/|\/Users\/|\/mnt\/[a-z]\/)/im],
  ['mencao editorial vedada', /\bselo[ ][o]ab\b/i],
  ['arquivo local sensivel', /(?:^|\/)(?:[.]env(?:[.][^/]*)?|[^/]+[.](?:db|sqlite3?|pem|pfx|kdbx))$/i],
  ['CPF ou CNPJ formatado', /(?<![0-9])(?:[0-9]{3}[.][0-9]{3}[.][0-9]{3}-[0-9]{2}|[0-9]{2}[.][0-9]{3}[.][0-9]{3}\/[0-9]{4}-[0-9]{2})(?![0-9])/],
  ['telefone brasileiro formatado', /(?:\+55[ .-]?)?\([0-9]{2}\)[ .-]*[0-9]{4,5}[ .-][0-9]{4}\b/],
  ['indicador de chave privada', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['token de provedor', /\b(?:github_pat_[\w]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{16,}|npm_[\w]{25,})\b/],
];

const lawsuitPattern = /(?<![0-9])[0-9]{1,7}-[0-9]{2}[.][0-9]{4}[.][0-9][.]?[0-9]{2}(?:[.][0-9]{4})?(?![0-9]|\.[0-9]{4})/g;
const unformattedCpfPattern = /(?<![A-Za-z0-9_])([0-9]{11})(?![A-Za-z0-9_])/g;
const compactCnpjPattern = /(?<![A-Za-z0-9_])([0-9]{14})(?![A-Za-z0-9_])/g;

function escapeRegExpLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function loadPrivateTermsPolicies(
  filePath = process.env.PUBLICATION_PRIVATE_TERMS_FILE,
  { requireConfigured = false } = {},
) {
  if (filePath === undefined || filePath === null || (typeof filePath === 'string' && !filePath.trim())) {
    if (requireConfigured) {
      throw new Error('PUBLICATION_PRIVATE_TERMS_FILE obrigatoria nao configurada.');
    }
    return [];
  }
  if (typeof filePath !== 'string') {
    throw new Error('Caminho de PUBLICATION_PRIVATE_TERMS_FILE deve ser texto.');
  }
  const abs = resolve(filePath.trim());
  let raw;
  try {
    const st = lstatSync(abs);
    if (!st.isFile() || st.size > MAX_PRIVATE_TERMS_BYTES) {
      throw new Error('Arquivo de termos privados deve ser regular e ate 256 KiB.');
    }
    raw = decoder.decode(readFileSync(abs));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Arquivo de termos privados')) throw err;
    throw new Error('Falha ao ler arquivo configurado de termos privados.');
  }
  const extra = [];
  for (const [idx, line] of raw.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    let pattern;
    if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
      const lastSlash = trimmed.lastIndexOf('/');
      const body = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1);
      if (!body || !/^[iu]*$/.test(flags)) {
        throw new Error(`Expressao invalida na lista de termos privados (linha ${idx + 1}).`);
      }
      try {
        pattern = new RegExp(body, flags || 'i');
      } catch {
        throw new Error(`Regex invalida na lista de termos privados (linha ${idx + 1}).`);
      }
    } else {
      pattern = new RegExp(escapeRegExpLiteral(trimmed), 'i');
    }
    extra.push(['termo privado configurado', pattern]);
  }
  if (requireConfigured && extra.length === 0) {
    throw new Error('Lista obrigatoria de termos privados nao contem nenhuma regra ativa.');
  }
  return extra;
}

function isAsciiLetter(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiAlnum(code) {
  return (code >= 48 && code <= 57) || isAsciiLetter(code);
}

function isSchemeChar(code) {
  return isAsciiAlnum(code) || code === 43 || code === 45 || code === 46;
}

function isLocalEmailChar(code) {
  return isAsciiAlnum(code) || code === 46 || code === 95 || code === 37 || code === 43 || code === 45;
}

function isDomainEmailChar(code) {
  return isAsciiAlnum(code) || code === 46 || code === 45;
}

function isAuthorityDelimiter(code) {
  return (
    code <= 32
    || code === 47
    || code === 63
    || code === 35
    || code === 34
    || code === 39
    || code === 96
    || code === 41
    || code === 93
    || code === 125
    || code === 60
    || code === 62
  );
}

export function hasUrlCredentialLinear(text) {
  let idx = text.indexOf('://');
  while (idx !== -1) {
    let schemeStart = idx - 1;
    const minSchemeStart = Math.max(0, idx - 32);
    while (schemeStart >= minSchemeStart && isSchemeChar(text.charCodeAt(schemeStart))) {
      schemeStart -= 1;
    }
    schemeStart += 1;
    const validScheme = (
      schemeStart < idx
      && isAsciiLetter(text.charCodeAt(schemeStart))
      && (schemeStart === 0 || !isAsciiAlnum(text.charCodeAt(schemeStart - 1)))
    );
    if (validScheme) {
      const authStart = idx + 3;
      const authMax = Math.min(text.length, authStart + 256);
      let colonPos = -1;
      let atPos = -1;
      for (let i = authStart; i < authMax; i += 1) {
        const code = text.charCodeAt(i);
        if (isAuthorityDelimiter(code)) break;
        if (code === 64) {
          atPos = i;
          break;
        }
        if (code === 58 && colonPos === -1) colonPos = i;
      }
      if (atPos !== -1 && colonPos !== -1 && colonPos > authStart && atPos > colonPos + 1) {
        return true;
      }
    }
    idx = text.indexOf('://', idx + 3);
  }
  return false;
}

function hasUnapprovedEmailLinear(text) {
  let idx = text.indexOf('@');
  while (idx !== -1) {
    let start = idx - 1;
    const minStart = Math.max(0, idx - 64);
    while (start >= minStart && isLocalEmailChar(text.charCodeAt(start))) {
      start -= 1;
    }
    start += 1;

    let end = idx + 1;
    const maxEnd = Math.min(text.length, idx + 1 + 253);
    while (end < maxEnd && isDomainEmailChar(text.charCodeAt(end))) {
      end += 1;
    }

    let domain = text.slice(idx + 1, end);
    while (domain.endsWith('.') || domain.endsWith('-')) domain = domain.slice(0, -1);
    const local = text.slice(start, idx);

    if (
      local.length >= 1
      && local.length <= 64
      && isAsciiAlnum(local.charCodeAt(0))
      && domain.length >= 3
      && domain.includes('.')
      && !domain.includes('..')
      && !domain.startsWith('.')
      && !domain.startsWith('-')
    ) {
      const labels = domain.split('.');
      const tld = labels[labels.length - 1];
      if (/^[A-Za-z]{2,63}$/.test(tld) && labels.every((l) => l.length > 0 && !l.startsWith('-') && !l.endsWith('-'))) {
        const email = `${local}@${domain}`.toLowerCase();
        if (email !== contact && !email.endsWith('.example') && !email.endsWith('.invalid')) {
          return true;
        }
      }
    }
    idx = text.indexOf('@', idx + 1);
  }
  return false;
}

function isValidCpf(digits) {
  if (digits.length !== 11 || /^([0-9])\1{10}$/.test(digits)) return false;
  let s1 = 0;
  for (let i = 0; i < 9; i += 1) s1 += (digits.charCodeAt(i) - 48) * (10 - i);
  const d1 = (s1 * 10) % 11 === 10 ? 0 : (s1 * 10) % 11;
  if (d1 !== digits.charCodeAt(9) - 48) return false;
  let s2 = 0;
  for (let i = 0; i < 10; i += 1) s2 += (digits.charCodeAt(i) - 48) * (11 - i);
  const d2 = (s2 * 10) % 11 === 10 ? 0 : (s2 * 10) % 11;
  return d2 === digits.charCodeAt(10) - 48;
}

function isValidNumericCnpj(digits) {
  if (digits.length !== 14 || /^([0-9])\1{13}$/.test(digits)) return false;
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const p2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let s1 = 0;
  for (let i = 0; i < 12; i += 1) s1 += (digits.charCodeAt(i) - 48) * p1[i];
  const r1 = s1 % 11;
  const d1 = r1 < 2 ? 0 : 11 - r1;
  if (d1 !== digits.charCodeAt(12) - 48) return false;
  let s2 = 0;
  for (let i = 0; i < 12; i += 1) s2 += (digits.charCodeAt(i) - 48) * p2[i];
  s2 += d1 * p2[12];
  const r2 = s2 % 11;
  const d2 = r2 < 2 ? 0 : 11 - r2;
  return d2 === digits.charCodeAt(13) - 48;
}

function checkIdsAndLawsuit(text, isTest, isExample, findings) {
  for (const match of text.matchAll(unformattedCpfPattern)) {
    if (isValidCpf(match[1])) {
      findings.add('CPF nao formatado valido');
      break;
    }
  }
  for (const match of text.matchAll(compactCnpjPattern)) {
    if (isValidNumericCnpj(match[1])) {
      findings.add('CNPJ compacto valido');
      break;
    }
  }
  for (const match of text.matchAll(lawsuitPattern)) {
    const raw = match[0];
    const year = raw.includes('-') ? Number(raw.split('.')[1]) : Number(raw.slice(9, 13));
    const allowedSynthetic = (isTest || isExample) && (year >= 2090 || year === 0);
    if (!allowedSynthetic) {
      findings.add('numeracao processual fora das amostras sinteticas');
      break;
    }
  }
}

export function sanitizePathForDiagnostics(path) {
  return String(path)
    .replace(/[0-9]{6,}/g, '<num>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>');
}

export function scanPublicationText(source, path, options = {}) {
  const findings = new Set();
  const isTest = path.startsWith('test/');
  const isExample = path.startsWith('examples/');
  if (longDashes.some((character) => source.includes(character) || path.includes(character))) {
    findings.add('travessao Unicode literal');
  }
  if (/[\u201C\u201D\u2018\u2019]/u.test(source) || /[\u201C\u201D\u2018\u2019]/u.test(path)) {
    findings.add('aspas curvas tipograficas');
  }
  if (!isTest && (/\\u(?:201[34]|\{0*201[34]\})/i.test(source) || /&(?:mdash|ndash);/i.test(source))) {
    findings.add('travessao Unicode representado fora de teste');
  }
  const activePolicies = [
    ...policies,
    ...(options.privatePolicies ?? loadPrivateTermsPolicies(options.privateTermsFile)),
  ];
  for (const [label, pattern] of activePolicies) {
    if (pattern.test(path) || pattern.test(source)) findings.add(label);
  }
  if (hasUrlCredentialLinear(path) || hasUrlCredentialLinear(source)) {
    findings.add('credencial em URL');
  }
  if (hasUnapprovedEmailLinear(path) || hasUnapprovedEmailLinear(source)) {
    findings.add('endereco de e-mail fora dos contatos aprovados');
  }
  checkIdsAndLawsuit(path, isTest, isExample, findings);
  checkIdsAndLawsuit(source, isTest, isExample, findings);
  return [...findings];
}

function auditTree(argv = process.argv.slice(2)) {
  let requirePrivateTerms = false;
  for (const arg of argv) {
    if (arg === '--require-private-terms') {
      requirePrivateTerms = true;
    } else {
      console.error('Argumento nao reconhecido para scripts/hygiene.mjs.');
      process.exitCode = 2;
      return;
    }
  }
  let privatePolicies;
  try {
    privatePolicies = loadPrivateTermsPolicies(process.env.PUBLICATION_PRIVATE_TERMS_FILE, {
      requireConfigured: requirePrivateTerms,
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Falha ao carregar lista de termos privados.');
    process.exitCode = 2;
    return;
  }

  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  });
  const paths = new Set(output.split('\0').filter(Boolean));
  let errors = 0;
  for (const path of paths) {
    const absolute = resolve(root, path);
    let findings;
    try {
      if (!lstatSync(absolute).isFile()) throw new Error();
      findings = scanPublicationText(decoder.decode(readFileSync(absolute)), path, { privatePolicies });
    } catch {
      findings = ['arquivo ilegivel, nao regular ou fora de UTF-8'];
    }
    if (findings.length > 0) {
      const pathFindings = scanPublicationText('', path, { privatePolicies });
      const displayPath = pathFindings.length > 0 ? sanitizePathForDiagnostics(path) : path;
      for (const finding of findings) {
        console.error('%s: %s', displayPath, finding);
        errors += 1;
      }
    }
  }
  console.log(`Higiene da publicacao: ${paths.size} arquivos, ${privatePolicies.length} politica(s) privada(s), ${errors} ocorrencias.`);
  process.exitCode = errors > 0 ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) auditTree();
