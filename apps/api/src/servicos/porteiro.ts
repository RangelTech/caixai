/**
 * Porteiro da IA (spec 86 §8): decide o caminho de cada pergunta, sem gastar modelo.
 *  - "conversa": saudação, agradecimento, despedida → a IA responde direto, sem ferramentas nem consulta (rápido).
 *  - "laco": o resto → o laço do Gesthor (ferramentas prontas, segundos).
 *  - "agente": continuação de uma conversa que já está com o agente (ele espera o "sim" ou segue a tarefa).
 * Depois do laço, `avaliarLaco` diz se a resposta precisa subir para o agente: o laço disse que fez e não fez, admitiu que
 * não consegue, ou era um pedido de ação que terminou sem ação e sem pedir confirmação.
 */

export type Caminho = "conversa" | "laco" | "agente";

const SAUDACOES = [
  "bom dia", "boa tarde", "boa noite", "tudo bem", "tudo bom", "tudo certo", "como vai", "como voce esta", "como vc esta",
  "muito obrigado", "muito obrigada", "obrigado", "obrigada", "brigado", "brigada", "valeu", "vlw", "tchau", "ate mais",
  "ate logo", "ate amanha", "falou", "blz", "beleza", "okay", "ok", "show", "top", "perfeito", "legal", "massa", "entendi",
  "certo", "ta bom", "tranquilo", "oi", "oii", "oiii", "ola", "opa", "e ai", "eai", "eae", "fala", "salve", "hello", "hi",
  "pessoal", "chefe", "amigo", "amiga", "ia", "caixai", "gesthor", "socio", "por favor", "pra voce tambem", "voce tambem", "igualmente", "e voce",
].sort((x, y) => y.length - x.length);

/** Saudação/agradecimento puro (até 8 palavras, sem pedido junto): "oi, bom dia!", "valeu, obrigado". */
export function ehConversaSimples(msg: string): boolean {
  let t = msg
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t || t.split(" ").length > 8) return false;
  for (let guarda = 0; t && guarda < 12; guarda++) {
    const s = SAUDACOES.find((x) => t === x || t.startsWith(x + " "));
    if (!s) return false;
    t = t.slice(s.length).trim();
  }
  return !t;
}

/** Pedido que exige raciocínio (comparar, planejar, imposto, diagnóstico) ou tem muita coisa junta: vai para o modelo forte. */
const DIFICIL =
  /\b(impostos?|tribut\p{L}*|cr[ée]ditos? de icms|compens[ae]|estrat[ée]gi\p{L}*|planej\p{L}*|proje[çc][ãa]o|previs[ãa]o|anal[ií]s\p{L}*|compar[ae]\p{L}*|margem|margens|lucro|lucrativ\p{L}*|vender mais|aumentar|receita|diagn[óo]stic\p{L}*|simul\p{L}*|vale a pena|melhor fornecedor|por que|por qu[êe]|cons[eu]lh\p{L}*|reforma|pensa melhor|capricha|com calma|caprich\p{L}*)(?![\p{L}])/iu;
export function ehDificil(msg: string): boolean {
  const t = msg.trim();
  if (t.length > 320) return true;
  if (t.split(/[.;\n]|\be (depois|também|tamb[ée]m)\b/i).filter((x) => (x ?? "").trim().length > 12).length >= 4) return true;
  return DIFICIL.test(t);
}

/**
 * `anterior`: a última resposta da IA nesta conversa (se veio do agente e se pediu um "sim"). Um "ok"/"certo" depois de uma
 * prévia é confirmação, não papo: segue no caminho de quem perguntou.
 */
export function classificar(msg: string, anterior: { agente: boolean; pediuOk: boolean } | null): Caminho {
  if (anterior?.agente) return "agente";
  if (anterior?.pediuOk) return "laco";
  if (ehConversaSimples(msg)) return "conversa";
  return "laco";
}

/** A resposta afirma que gravou/alterou algo. */
export const DISSE_FEZ =
  /\b(feito[!.]|pronto[!.]|cancelei|cancelad[oa] com sucesso|alterei|ajustei|lancei|lançad[oa] com sucesso|dei (a )?baixa|baixa (feita|realizada|registrada)|troquei|corrigi|registrei|atualizei|cadastrei|estornei|reabri|exclu[ií]|apaguei|mudei|gravei)/i;

/** A resposta diz claramente que NÃO mexeu ("não mexi em nada", "nada foi gravado"): não é uma afirmação de ação. */
const NEGOU_ACAO = /(n[aã]o\s+(\p{L}+\s+)?(\p{L}+ei|mexi|fiz)\b|nada foi (gravado|alterado|feito|cadastrado))/iu;

/** Afirma ter gravado algo (e não está só descrevendo o que já estava assim). */
export function disseQueFez(texto: string): boolean {
  return DISSE_FEZ.test(texto) && !NEGOU_ACAO.test(texto);
}

/** A resposta admite que não dá para fazer por ali. */
export const NAO_CONSEGUIU =
  /(n[aã]o (consigo|tenho (como|acesso|uma ferramenta|ferramenta|permiss)|é poss[ií]vel|posso (fazer|alterar|cancelar|executar|lançar|mudar|corrigir|ajustar|dar baixa))|n[aã]o h[aá] (uma )?(ferramenta|fun[cç][aã]o|op[cç][aã]o)|sem (uma )?ferramenta|fa[cç]a (isso )?(pela|na|direto na) tela|voc[eê] (pode|precisa|vai precisar) (ir|acessar|abrir|fazer (isso )?(pela|na))|pelo (menu|sistema) (em|na))/i;

/** O usuário confirmou ("sim", "pode fazer", "ok, manda"). */
export const CONFIRMA = /^(sim|s|pode|podes|ok|okay|isso|confirmo|confirmado|manda|faz|fa[çc]a|vai|bora|beleza|blz|certo|claro)\b/i;

/** A resposta pede o "sim" do usuário (prévia de uma ação). */
export const PEDE_OK = /(posso (fazer|seguir|prosseguir|confirmar|lançar|cancelar|dar|alterar|ajustar|mudar|gravar|cadastrar|corrigir)|confirma\b|confirmar\?|quer que eu|deseja que eu|pode(mos)? seguir|autoriza|est[aá] certo\?|tudo certo\?)/i;

/** Pedido de ação (imperativo do dia a dia de quem usa o sistema). */
export const PEDE_ACAO =
  /\b(cancel[ae]|estorn[ae]|reabr[ae]|corrij[ae]|corrig[ei]|muda|mude|troc[ae]|ajust[ae]|lanç[ae]|lanc[ae]|d[aáê] (a )?baixa|baix[ae] (o|a|esse|essa)|exclu[ai]|apag[ae]|remov[ae]|cadastr[ae]|registr[ae]|alter[ae]|atualiz[ae]|fecha|feche|abr[ae] (o|a|uma|um)|transfir[ae]|devolv[ae]|gera (uma |um )?(planilha|excel|relat[oó]rio|arquivo)|gere (uma |um )?(planilha|excel|relat[oó]rio|arquivo)|resolv[ae]|consert[ae]|arrum[ae])\b/i;

export type MotivoAgente = "disse_fez_sem_fazer" | "nao_conseguiu" | "acao_sem_ferramenta" | "falhou";

/**
 * O laço resolveu? `feitos` = ações que o laço gravou de verdade (resumos "feito: …"); `arquivos` = planilhas geradas.
 * Devolve o motivo para chamar o agente, ou null se a resposta do laço vale.
 */
export function avaliarLaco(o: { pergunta: string; texto: string; feitos: number; arquivos: number; previas?: number; falhou?: boolean }): MotivoAgente | null {
  if (o.falhou || !o.texto.trim()) return "falhou";
  // o laço preparou uma ação e pediu o "sim" (prévia de ferramenta de verdade, não só uma frase com interrogação): vale
  if ((o.previas ?? 0) > 0) return null;
  // "disse que fez" só conta em pedido de ação ("Pronto! Aqui está o resumo" numa consulta não é mentira)
  // pedido de ação ou o "sim" de uma prévia: dizer que fez sem gravar nada é mentira (o laço chegou a inventar valor de nota)
  if ((PEDE_ACAO.test(o.pergunta) || CONFIRMA.test(o.pergunta.trim())) && disseQueFez(o.texto) && o.feitos === 0 && o.arquivos === 0) return "disse_fez_sem_fazer";
  if (NAO_CONSEGUIU.test(o.texto) && o.feitos === 0) return "nao_conseguiu";
  // pedido de ação (ou de planilha) que terminou sem ação e sem arquivo
  if (PEDE_ACAO.test(o.pergunta) && o.feitos === 0 && o.arquivos === 0) return "acao_sem_ferramenta";
  return null;
}

/** Frase curta (para a tela) de por que o agente assumiu. */
export function textoMotivo(m: MotivoAgente): string {
  switch (m) {
    case "disse_fez_sem_fazer":
      return "A resposta rápida disse que fez, mas nada foi gravado. O agente vai fazer de verdade.";
    case "nao_conseguiu":
      return "A resposta rápida não tinha como fazer isso. O agente assumiu.";
    case "acao_sem_ferramenta":
      return "Isso precisa de várias etapas. O agente assumiu.";
    case "falhou":
      return "A resposta rápida não saiu. O agente assumiu.";
  }
}
