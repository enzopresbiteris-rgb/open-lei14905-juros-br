# open-lei14905-juros-br

[Leia em portugues](README.md)

An open-source, zero-dependency Node.js ESM engine with a deterministic Python standard-library mirror for exact legal-interest and monetary-correction calculations under Brazil's Law 14,905/2024, CMN Resolution 5,171/2024 (Taxa Legal), IPCA, STJ Theme 1,368 transition rules, Civil Code art. 354 payment imputation, and CPC art. 523 execution penalties. Maintained by Enzo Bakker de Presbiteris (OAB/SP 511.579).

## Quick start

Requires Node.js 22 or later. Python 3.12 or later is optional to run `python/open_lei14905_juros_br/` and the standard-library `unittest` (`pytest`-compatible) canonical JSON parity suite. Scripts under [examples/](https://github.com/enzopresbiteris-rgb/open-lei14905-juros-br/tree/main/examples) run from a repository clone.

```sh
node bin/cli.mjs taxa-legal --fator-selic 1.00907122 --fator-ipca15 1.0030 --json-compact
node examples/taxa-legal-e-transicao.mjs
python examples/paridade_python.py
npm test
npm run bench
```

## Exact legal-mathematical coverage

- **Official Taxa Legal (Civil Code art. 406 & CMN Resolution 5,171/2024):** exact rational computation of `100 * max(FS / FI - 1, 0)` with 8-decimal `Fator Selic`, 4-decimal prior-month `Fator IPCA-15`, per-month zero floor, and ABNT NBR 5891:2014 `ROUND_HALF_EVEN` rounding to 6 percentage decimals. Reproduces official BCB Communiques 42,059, 42,071, 42,900, and 43,771 bit-for-bit.
- **Exact root-252 and contingency powers:** computes `(1 + S/100)^(1/252)` and CMN 5,171 art. 3 contingency `(FS_md)^(nm/nmd)` using arbitrary-precision integer comparisons in `BigInt`/`int`, zero binary floating point.
- **Simple interest with compounded monetary correction:** enforces simple accumulation of Taxa Legal over the inflation-adjusted principal, blocking compound Taxa Legal capitalization (`E_CAPITALIZACAO_TL`).
- **2024-08-30 regime transition & STJ Theme 1,368:** splits intervals cleanly across `2024-08-29` and `2024-08-30`, supporting `selic_tema_1368` (no double counting), `historico_1pct` (with explicit warning), contractual rates, `lei_14905`, `racional_exato` vs `bcb_6_pct` pro-rata die, deflation policies (`permitir_deflacao` vs `preservar_nominal`), art. 354 CC imputation, and separate 10% fine + 10% attorney fees under art. 523 CPC.
- **Byte-for-byte Node/Python canonical JSON parity:** monetary values and factors are strict decimal/integer strings (supporting balances beyond `Number.MAX_SAFE_INTEGER`), with SHA-256 verifiable catalogs and `--json-compact` binary-exact CLI output.

## Authorship and license

Authored by Enzo Bakker de Presbiteris, Brazilian lawyer, OAB/SP 511.579 (`enzopresbiteris@adv.oabsp.org.br`). Licensed under [MIT](LICENSE). See [CITATION.cff](CITATION.cff), [docs/BENCHMARKS.md](docs/BENCHMARKS.md), [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
