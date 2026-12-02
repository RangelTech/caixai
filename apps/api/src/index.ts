export { criarApp, type AppCaixai, type Guarda, type OpcoesApp, type PerifericosLocais, type ProvedorLogin, type RotaRegistrada, type Sessao } from "./app.js";
export { ErroApi } from "./erros.js";
export type { Contexto, Env, Metodo } from "./contexto.js";
export { conferirSenha, hashSenha } from "./seguranca.js";
export { servirEstaticos } from "./estaticos.js";
export { modeloOpenAi, limparContexto, type ModeloIa, type MensagemModelo } from "./servicos/ia.js";
export type { KitContingencia, OpcoesContingencia } from "./rotas/fiscal.js";
export { liberadosDaLoja } from "./rotas/recorrencia.js";
