import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pkgJson = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
const raw = readFileSync(0, 'utf8').replace(/^\uFEFF/, '');
const parsed = JSON.parse(raw);

if (!Array.isArray(parsed) || parsed.length !== 1) {
  console.error('Saida invalida de npm pack --json: esperado exatamente 1 manifesto.');
  process.exit(1);
}
const pack = parsed[0];
if (!pack || !Array.isArray(pack.files)) {
  console.error('Saida invalida de npm pack --json.');
  process.exit(1);
}
if (pack.name !== pkgJson.name || pack.version !== pkgJson.version) {
  console.error(`Identidade do pacote diverge de package.json: esperado ${pkgJson.name}@${pkgJson.version}, recebido ${pack.name}@${pack.version}.`);
  process.exit(1);
}

const rawPaths = pack.files.map((f) => f.path);
const uniquePaths = new Set(rawPaths);
const duplicates = rawPaths.filter((p, i) => rawPaths.indexOf(p) !== i);
const paths = [...uniquePaths].sort();
const expected = [
  'CHANGELOG.md',
  'CITATION.cff',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'README.en.md',
  'README.md',
  'SECURITY.md',
  'bin/cli.mjs',
  'docs/BENCHMARKS.md',
  'package.json',
  'python/open_lei14905_juros_br/__init__.py',
  'python/open_lei14905_juros_br/__main__.py',
  'python/open_lei14905_juros_br/calendario.py',
  'python/open_lei14905_juros_br/canonical_json.py',
  'python/open_lei14905_juros_br/catalogo.py',
  'python/open_lei14905_juros_br/constantes.py',
  'python/open_lei14905_juros_br/erros.py',
  'python/open_lei14905_juros_br/motor.py',
  'python/open_lei14905_juros_br/racional.py',
  'python/open_lei14905_juros_br/taxa_legal.py',
  'src/calendario.mjs',
  'src/canonical-json.mjs',
  'src/catalogo.mjs',
  'src/constantes.mjs',
  'src/erros.mjs',
  'src/index.mjs',
  'src/motor.mjs',
  'src/racional.mjs',
  'src/taxa-legal.mjs',
].sort();

const expectedSet = new Set(expected);
const missing = expected.filter((r) => !uniquePaths.has(r));
const unexpected = paths.filter((p) => !expectedSet.has(p));

if (missing.length > 0 || unexpected.length > 0 || duplicates.length > 0) {
  if (missing.length > 0) console.error('Arquivos obrigatorios ausentes no pacote:', missing.join(', '));
  if (unexpected.length > 0) console.error('Arquivos nao autorizados no pacote:', unexpected.join(', '));
  if (duplicates.length > 0) console.error('Arquivos duplicados no pacote:', [...new Set(duplicates)].join(', '));
  process.exit(1);
}

console.log(`${pack.name}@${pack.version}: ${paths.length} files, ${pack.size} bytes packed, ${pack.unpackedSize} bytes unpacked`);
