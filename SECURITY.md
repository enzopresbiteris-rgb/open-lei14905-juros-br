# Politica de seguranca | open-lei14905-juros-br

Esta politica define as versoes suportadas, garantias de integridade e canal privado para relato de falhas do pacote `open-lei14905-juros-br`, mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579).

## Versoes suportadas

| Versao | Suporte ativo | Observacao |
| --- | --- | --- |
| `1.0.x` | Sim | Linha estavel para Node.js 22+ e Python 3.12+ |
| `< 1.0.0` | Nao | Versoes preliminares sem suporte |

## Relato privado de vulnerabilidades

Relate falhas de seguranca, negacao de servico por entrada malformada ou erro sistematico de calculo pelo canal [Security Advisories do GitHub](https://github.com/enzopresbiteris-rgb/open-lei14905-juros-br/security/advisories/new) ou por e-mail para [enzopresbiteris@adv.oabsp.org.br](mailto:enzopresbiteris@adv.oabsp.org.br). Envie reproducao sintetica sem dados pessoais ou processos reais.

## Garantias de desenho e limites

- **Execucao local e deterministica:** o SDK nao faz chamadas de rede e nao depende de pacotes externos.
- **Limites de entrada na CLI:** arquivos JSON sao limitados em tamanho na leitura e validados como UTF-8 estrito sem vazar conteudo ou caminhos locais em `stderr`.
- **Responsabilidade tecnica:** os calculos apoiam conferencias periciais e juridicas, mas nao dispensam validacao das series oficiais publicadas pelo IBGE e pelo Banco Central do Brasil nem revisao do titulo judicial ou contratual aplicavel ao caso concreto.
