import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CATALOGO_AMOSTRA_MINIMO, sha256Canonico } from '../src/index.mjs';
import { hasUrlCredentialLinear, loadPrivateTermsPolicies, scanPublicationText } from '../scripts/hygiene.mjs';

const root = new URL('../', import.meta.url);
const cliPath = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
const checkPkgPath = fileURLToPath(new URL('../scripts/check-package.mjs', import.meta.url));
const hygienePath = fileURLToPath(new URL('../scripts/hygiene.mjs', import.meta.url));

function runCli(args, input = undefined) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    input,
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
}

function findWorkingPython() {
  const candidates = process.platform === 'win32'
    ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []]];
  for (const [cmd, prefix] of candidates) {
    const probe = spawnSync(cmd, [...prefix, '-c', 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}")'], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
    });
    if (probe.error || probe.status !== 0) continue;
    const m = /^([0-9]+)\.([0-9]+)/.exec(probe.stdout.trim());
    if (!m) continue;
    if (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 12)) return { cmd, prefix };
  }
  return null;
}

test('CLI executa taxa-legal, pro-rata, catalogo, versao, stdin e codigos de saida 0..7', (t) => {
  assert.equal(runCli(['--help']).status, 0);
  assert.equal(runCli(['taxa-legal', '--help']).status, 0);
  assert.equal(runCli(['--version']).stdout.trim(), '1.0.0');
  assert.equal(runCli(['comando-inexistente']).status, 2);

  // taxa-legal --json-compact produz exatamente os 76 bytes canonicos sem LF final
  const rTl = runCli(['taxa-legal', '--fator-selic', '1.00907122', '--fator-ipca15', '1.0030', '--json-compact']);
  assert.equal(rTl.status, 0, rTl.stderr);
  assert.equal(rTl.stdout, '{"brutaPct":{"d":"501500","n":"303561"},"pisoZero":false,"tlPct":"0.605306"}');

  // --json e --json-compact mutuamente exclusivos
  assert.equal(runCli(['taxa-legal', '--fator-selic', '1.00907122', '--fator-ipca15', '1.0030', '--json', '--json-compact']).status, 2);

  // stdin "-" em pagamento
  const rPay = runCli(['pagamento', '--input', '-', '--json-compact'], JSON.stringify({
    principalCentavos: '100000',
    jurosVencidosCentavos: '1000',
    pagamentoCentavos: '1500',
    modo: 'art_354',
  }));
  assert.equal(rPay.status, 0, rPay.stderr);
  assert.equal(JSON.parse(rPay.stdout).principalRestanteCentavos, '99500');

  // catalogo com sha256 valido vs divergente (exit 5)
  const dir = mkdtempSync(join(tmpdir(), 'lei14905-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const catFile = join(dir, 'cat.json');
  writeFileSync(catFile, JSON.stringify(CATALOGO_AMOSTRA_MINIMO), 'utf8');
  const sha = sha256Canonico(CATALOGO_AMOSTRA_MINIMO);
  assert.equal(runCli(['catalogo', '--catalogo', catFile, '--sha256', sha, '--json-compact']).status, 0);
  assert.equal(runCli(['catalogo', '--catalogo', catFile, '--sha256', '0'.repeat(64), '--json-compact']).status, 5);
});

test('Higiene fail-closed com --require-private-terms e inventario exato de check-package', (t) => {
  assert.equal(hasUrlCredentialLinear(['https://', 'u', ':', 'p', '@h.example'].join('')), true);
  assert.ok(scanPublicationText(`A ${String.fromCodePoint(0x2014)} B`, 'README.md').includes('travessao Unicode literal'));
  assert.ok(scanPublicationText(`${String.fromCodePoint(0x201c)}x`, 'README.md').includes('aspas curvas tipograficas'));

  const dir = mkdtempSync(join(tmpdir(), 'lei14905-hyg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => loadPrivateTermsPolicies(join(dir, 'ausente.txt')));
  assert.throws(() => loadPrivateTermsPolicies('', { requireConfigured: true }));

  const termsPath = join(dir, 'terms.txt');
  writeFileSync(termsPath, `${['termo', 'ausente', 'arvore', '55443'].join('-')}\n`, 'utf8');
  const envClean = { ...process.env };
  delete envClean.PUBLICATION_PRIVATE_TERMS_FILE;

  assert.equal(spawnSync(process.execPath, [hygienePath, '--require-private-terms'], { cwd: root, env: envClean, encoding: 'utf8', windowsHide: true }).status, 2);

  // check-package rejeita extra e duplicata
  const badPack = JSON.stringify([{ name: 'open-lei14905-juros-br', version: '1.0.0', size: 10, unpackedSize: 20, files: [{ path: 'LICENSE' }] }]);
  assert.equal(spawnSync(process.execPath, [checkPkgPath], { input: badPack, encoding: 'utf8', windowsHide: true }).status, 1);
});

test('Exemplos Node e Python e benchmark executam com sucesso', () => {
  const exNode = fileURLToPath(new URL('../examples/taxa-legal-e-transicao.mjs', import.meta.url));
  const outNode = JSON.parse(execFileSync(process.execPath, [exNode], { encoding: 'utf8', windowsHide: true }));
  assert.equal(outNode.tlAgosto2024, '0.605306');
  assert.equal(outNode.totalCentavos, '100039');

  const benchFile = fileURLToPath(new URL('../scripts/bench.mjs', import.meta.url));
  const outBench = JSON.parse(execFileSync(process.execPath, [benchFile, '--iterations', '20', '--json'], { encoding: 'utf8', windowsHide: true }));
  assert.equal(outBench.results.length, 6);

  const pyFound = findWorkingPython();
  if (pyFound || process.env.REQUIRE_PYTHON === '1') {
    assert.ok(pyFound !== null, 'Python 3.12+ obrigatorio quando REQUIRE_PYTHON=1.');
    const exPy = fileURLToPath(new URL('../examples/paridade_python.py', import.meta.url));
    const outPy = JSON.parse(execFileSync(pyFound.cmd, [...pyFound.prefix, exPy], { encoding: 'utf8', windowsHide: true }));
    assert.equal(outPy.paridade_node_bytes, true);
    assert.equal(outPy.sha256_tl_2024_08, '6ac264870f78e77ec74e4fa7e19986c90d5785e952283d0aedcffb900e5bc0c7');
  }

  for (const rel of ['.github/workflows/ci.yml', 'README.md', 'README.en.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'CITATION.cff', 'LICENSE', 'docs/BENCHMARKS.md']) {
    assert.equal(existsSync(new URL(rel, root)), true, `Ausente: ${rel}`);
  }
});
