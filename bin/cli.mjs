#!/usr/bin/env node
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import {
  Lei14905Error,
  MOTOR_VERSAO,
  SCHEMA_VERSAO,
  calcularArt523,
  calcularAtualizacao,
  calcularCorrecao,
  calcularProRata,
  calcularSelicUnica,
  calcularTaxaLegalMensal,
  criarErro,
  imputarPagamento,
  jsonCanonico,
  jsonFormatado,
  parseJsonEstrito,
  sha256Canonico,
  validarCatalogo,
  validarEntrada,
} from '../src/index.mjs';

const MAX_CLI_INPUT_BYTES = 4 * 1024 * 1024;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

const USAGE = [
  'Uso:',
  '  open-lei14905-juros-br calcular --input <arq.json|-> --catalogo <cat.json> [--json | --json-compact]',
  '  open-lei14905-juros-br taxa-legal --fator-selic <1.xxxxxxxx> --fator-ipca15 <1.xxxx> [--json | --json-compact]',
  '  open-lei14905-juros-br pro-rata --competencia <YYYY-MM> --tl-pct <0.xxxxxx> --dias <N> [--precisao racional_exato|bcb_6_pct] [--json | --json-compact]',
  '  open-lei14905-juros-br correcao --input <arq.json|-> [--json | --json-compact]',
  '  open-lei14905-juros-br selic --input <arq.json|-> [--json | --json-compact]',
  '  open-lei14905-juros-br pagamento --input <arq.json|-> [--json | --json-compact]',
  '  open-lei14905-juros-br art523 --input <arq.json|-> [--json | --json-compact]',
  '  open-lei14905-juros-br validar --input <arq.json|-> [--json | --json-compact]',
  '  open-lei14905-juros-br catalogo --catalogo <cat.json> [--sha256 <hex64>] [--json | --json-compact]',
  '  open-lei14905-juros-br canonizar --input <arq.json|-> [--json | --json-compact]',
  '  open-lei14905-juros-br versao [--json | --json-compact]',
].join('\n');

const BOOLEAN_FLAGS = new Set(['--json', '--json-compact']);

const ALLOWED_FLAGS = Object.freeze({
  calcular: new Set(['--input', '--catalogo', '--json', '--json-compact']),
  'taxa-legal': new Set(['--fator-selic', '--fator-ipca15', '--json', '--json-compact']),
  'pro-rata': new Set(['--competencia', '--tl-pct', '--dias', '--precisao', '--json', '--json-compact']),
  correcao: new Set(['--input', '--json', '--json-compact']),
  selic: new Set(['--input', '--json', '--json-compact']),
  pagamento: new Set(['--input', '--json', '--json-compact']),
  art523: new Set(['--input', '--json', '--json-compact']),
  validar: new Set(['--input', '--json', '--json-compact']),
  catalogo: new Set(['--catalogo', '--sha256', '--json', '--json-compact']),
  canonizar: new Set(['--input', '--json', '--json-compact']),
  versao: new Set(['--json', '--json-compact']),
});

function parseFlags(command, args) {
  const allowed = ALLOWED_FLAGS[command];
  const flags = new Map();
  let helpRequested = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--help' || token === '-h') {
      helpRequested = true;
      continue;
    }
    if (!token.startsWith('--')) {
      throw criarErro('E_SCHEMA', 'Argumento posicional nao reconhecido.');
    }
    if (!allowed.has(token)) {
      throw criarErro('E_SCHEMA', 'Opcao nao reconhecida para este comando.');
    }
    if (flags.has(token)) {
      throw criarErro('E_SCHEMA', 'Opcao duplicada nao e permitida.');
    }
    if (BOOLEAN_FLAGS.has(token)) {
      flags.set(token, true);
      continue;
    }
    const val = args[i + 1];
    if (val === undefined || val.startsWith('--')) {
      throw criarErro('E_SCHEMA', 'Valor ausente para uma opcao obrigatoria.');
    }
    i += 1;
    flags.set(token, val);
  }
  if (flags.has('--json') && flags.has('--json-compact')) {
    throw criarErro('E_SCHEMA', '--json e --json-compact sao mutuamente exclusivos.');
  }
  return { flags, helpRequested };
}

function readUtf8Safe(filePath) {
  if (filePath === '-') {
    const chunks = [];
    let total = 0;
    const chunkBuf = Buffer.allocUnsafe(65536);
    while (true) {
      let n;
      try {
        n = readSync(0, chunkBuf, 0, chunkBuf.length, null);
      } catch (err) {
        if (err?.code === 'EAGAIN') continue;
        throw criarErro('E_IO', 'Falha ao ler entrada padrao.');
      }
      if (n === 0) break;
      total += n;
      if (total > MAX_CLI_INPUT_BYTES) {
        throw criarErro('E_IO', 'Entrada padrao excede o limite de 4 MiB.');
      }
      chunks.push(Buffer.from(chunkBuf.subarray(0, n)));
    }
    const buf = Buffer.concat(chunks, total);
    try {
      return UTF8_DECODER.decode(buf).replace(/^\uFEFF/, '');
    } catch {
      throw criarErro('E_IO', 'Entrada padrao fora de UTF-8 valido.');
    }
  }
  let fd = null;
  try {
    fd = openSync(filePath, 'r');
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw criarErro('E_IO', 'Entrada informada nao e um arquivo regular.');
    }
    if (st.size > MAX_CLI_INPUT_BYTES) {
      throw criarErro('E_IO', 'Arquivo de entrada excede o limite maximo de 4 MiB.');
    }
    const chunks = [];
    let total = 0;
    const chunkBuf = Buffer.allocUnsafe(65536);
    while (true) {
      const n = readSync(fd, chunkBuf, 0, chunkBuf.length, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_CLI_INPUT_BYTES) {
        throw criarErro('E_IO', 'Arquivo de entrada excede o limite maximo de 4 MiB.');
      }
      chunks.push(Buffer.from(chunkBuf.subarray(0, n)));
    }
    return UTF8_DECODER.decode(Buffer.concat(chunks, total)).replace(/^\uFEFF/, '');
  } catch (err) {
    if (err instanceof Lei14905Error) throw err;
    throw criarErro('E_IO', 'Falha ao ler arquivo de entrada.');
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* noop */ }
    }
  }
}

function readJsonStrict(filePath) {
  if (!filePath) {
    throw criarErro('E_SCHEMA', 'Arquivo de entrada obrigatorio nao informado.');
  }
  return parseJsonEstrito(readUtf8Safe(filePath));
}

function emitResult(result, flags) {
  if (flags.has('--json-compact')) {
    process.stdout.write(Buffer.from(jsonCanonico(result), 'utf8'));
    return;
  }
  process.stdout.write(Buffer.from(jsonFormatado(result), 'utf8'));
}

function run(argv) {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (argv[0] === '--version') {
    process.stdout.write(`${MOTOR_VERSAO}\n`);
    return 0;
  }
  const [command, ...rest] = argv;
  if (!Object.hasOwn(ALLOWED_FLAGS, command)) {
    process.stderr.write(`Comando desconhecido.\n${USAGE}\n`);
    return 2;
  }

  try {
    const { flags, helpRequested } = parseFlags(command, rest);
    if (helpRequested) {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }

    let result;
    if (command === 'taxa-legal') {
      result = calcularTaxaLegalMensal({
        fatorSelic: flags.get('--fator-selic'),
        fatorIpca15: flags.get('--fator-ipca15'),
      });
    } else if (command === 'pro-rata') {
      const payload = {
        competencia: flags.get('--competencia'),
        tlPct: flags.get('--tl-pct'),
        dias: flags.get('--dias'),
      };
      if (flags.has('--precisao')) payload.precisao = flags.get('--precisao');
      result = calcularProRata(payload);
    } else if (command === 'correcao') {
      result = calcularCorrecao(readJsonStrict(flags.get('--input')));
    } else if (command === 'selic') {
      result = calcularSelicUnica(readJsonStrict(flags.get('--input')));
    } else if (command === 'pagamento') {
      result = imputarPagamento(readJsonStrict(flags.get('--input')));
    } else if (command === 'art523') {
      result = calcularArt523(readJsonStrict(flags.get('--input')));
    } else if (command === 'validar') {
      result = validarEntrada(readJsonStrict(flags.get('--input')));
    } else if (command === 'catalogo') {
      const cat = readJsonStrict(flags.get('--catalogo'));
      result = validarCatalogo(cat, { sha256Esperado: flags.get('--sha256') ?? null });
    } else if (command === 'canonizar') {
      const obj = readJsonStrict(flags.get('--input'));
      if (flags.has('--json-compact')) {
        process.stdout.write(Buffer.from(jsonCanonico(obj), 'utf8'));
      } else {
        process.stdout.write(Buffer.from(jsonFormatado({
          json: jsonCanonico(obj),
          sha256: sha256Canonico(obj),
        }), 'utf8'));
      }
      return 0;
    } else if (command === 'versao') {
      result = {
        motorVersao: MOTOR_VERSAO,
        pacote: 'open-lei14905-juros-br',
        schemaVersao: SCHEMA_VERSAO,
      };
    } else if (command === 'calcular') {
      const entrada = readJsonStrict(flags.get('--input'));
      const cat = readJsonStrict(flags.get('--catalogo'));
      result = calcularAtualizacao(entrada, cat);
      emitResult(result, flags);
      return result.estado === 'parcial' ? 6 : 0;
    }

    emitResult(result, flags);
    return 0;
  } catch (err) {
    if (err instanceof Lei14905Error) {
      process.stderr.write(`${jsonCanonico(err.toJSON())}\n`);
      return err.exitCode;
    }
    process.stderr.write(`${jsonCanonico({
      erro: {
        campo: null,
        codigo: 'E_INTERNO',
        competencia: null,
        mensagem: 'Falha interna ao processar os parametros informados.',
      },
    })}\n`);
    return 1;
  }
}

process.exitCode = run(process.argv.slice(2));
