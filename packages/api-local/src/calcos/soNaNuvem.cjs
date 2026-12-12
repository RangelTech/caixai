// Calço genérico para módulos do Node e bibliotecas que só existem na nuvem (rede, arquivo, Postgres, e-mail...).
// Carregar e configurar não quebra (ex.: pg.types.setTypeParser no início do módulo); criar conexão/objeto ("new")
// dá erro claro. Como é CommonJS, qualquer nome importado existe.
function calco(caminho) {
  const alvo = function () {};
  return new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "__esModule") return false;
      if (prop === "then" || prop === Symbol.toPrimitive || prop === Symbol.iterator) return undefined;
      if (prop === "default") return calco(caminho);
      return calco(caminho + "." + String(prop));
    },
    apply() { return calco(caminho + "()"); },
    construct() { throw new Error(caminho + ": só na nuvem (o app repassa esta operação à nuvem)."); },
  });
}
module.exports = calco("node");
