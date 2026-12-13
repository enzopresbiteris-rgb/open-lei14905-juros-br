const EXIT_CODE_BY_ERROR = Object.freeze({
  E_SCHEMA: 2,
  E_FLOAT: 2,
  E_DECIMAL: 2,
  E_ESCALA: 2,
  E_DATA: 2,
  E_PERIODO: 2,
  E_FATOR: 2,
  E_ROUNDING_MODE: 2,
  E_JSON_DUPLICADO: 2,
  E_PAGAMENTO_DUPLICADO: 2,
  E_INDICE_AUSENTE: 3,
  E_INDICE_FUTURO: 3,
  E_SELIC_CUMULADA: 4,
  E_CAPITALIZACAO_TL: 4,
  E_TRANSICAO: 4,
  E_TL_ANTERIOR: 4,
  E_IMPUTACAO: 4,
  E_ART523_PRAZO: 4,
  E_ART523_DUPLICADO: 4,
  E_HASH: 5,
  E_INDICE_DUPLICADO: 5,
  E_TL_DIVERGENTE: 5,
  E_IO: 7,
});

export class Lei14905Error extends Error {
  constructor(codigo, mensagem, { campo = null, competencia = null, exitCode = null } = {}) {
    super(mensagem);
    this.name = 'Lei14905Error';
    this.codigo = codigo;
    this.campo = campo;
    this.competencia = competencia;
    this.exitCode = exitCode ?? EXIT_CODE_BY_ERROR[codigo] ?? 1;
  }

  toJSON() {
    return {
      erro: {
        campo: this.campo,
        codigo: this.codigo,
        competencia: this.competencia,
        mensagem: this.message,
      },
    };
  }
}

export function criarErro(codigo, mensagem, detalhes = {}) {
  return new Lei14905Error(codigo, mensagem, detalhes);
}
