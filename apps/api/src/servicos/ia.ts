/**
 * IA do Gesthor (spec 67 §22): o modelo é plugável. Na nuvem é o Hermes dos produtos (OpenAI compatível, em fluxo);
 * nos testes, um modelo falso. O contexto da tela passa por filtro antes de ir ao modelo.
 */

export interface ChamadaFerramenta {
  id: string;
  nome: string;
  /** JSON dos argumentos, como o modelo mandou. */
  argumentos: string;
}

/** Parte de mensagem com imagem (formato OpenAI): texto + foto (data URL), para modelos com visão. */
export type ParteMensagem = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export type MensagemModelo =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ParteMensagem[] }
  | { role: "assistant"; content: string; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; content: string; tool_call_id: string };

/** Ferramenta no formato OpenAI (function calling). */
export interface FerramentaModelo {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ModeloIa {
  /**
   * Devolve o texto em pedaços, à medida que o modelo gera. Com ferramentas, o modelo pode pedir para chamar uma ou mais:
   * elas chegam no fim do fluxo como objetos ChamadaFerramenta (quem chama executa e pergunta de novo).
   */
  responder(mensagens: MensagemModelo[], sinal?: AbortSignal, ferramentas?: FerramentaModelo[]): AsyncIterable<string | ChamadaFerramenta>;
}

/** Hermes dos produtos (ou qualquer endpoint /v1/chat/completions com stream). */
export function modeloOpenAi(o: { url: string; chave: string; modelo: string; fetch?: typeof fetch; aoUsar?: (modelo: string, uso: { entrada: number; saida: number; cacheEscrita: number; cacheLeitura: number }) => void }): ModeloIa {
  const f = o.fetch ?? fetch;
  return {
    async *responder(mensagens, sinal, ferramentas) {
      const r = await f(`${o.url.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${o.chave}` },
        body: JSON.stringify({ model: o.modelo, messages: mensagens, stream: true, reasoning_effort: "none", ...(o.aoUsar ? { stream_options: { include_usage: true } } : {}), ...(ferramentas?.length ? { tools: ferramentas, tool_choice: "auto" } : {}) }),
        ...(sinal ? { signal: sinal } : {}),
      });
      if (!r.ok || !r.body) throw new Error(`IA respondeu HTTP ${r.status}${r.ok ? "" : `: ${(await r.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300)}`}`);
      const leitor = r.body.getReader();
      const dec = new TextDecoder();
      let resto = "";
      // pedidos de ferramenta chegam em pedaços (por índice): junta e entrega no fim
      const chamadas = new Map<number, ChamadaFerramenta>();
      let ultimoUso: Parameters<NonNullable<typeof o.aoUsar>> | null = null;
      const entregar = function* () {
        if (ultimoUso) o.aoUsar?.(...ultimoUso);
        for (const ch of [...chamadas.entries()].sort((x, y) => x[0] - y[0]).map(([, c]) => c)) if (ch.nome) yield ch;
      };
      for (;;) {
        const { value, done } = await leitor.read();
        if (done) break;
        resto += dec.decode(value, { stream: true });
        const linhas = resto.split("\n");
        resto = linhas.pop() ?? "";
        for (const l of linhas) {
          const t = l.trim();
          if (!t.startsWith("data:")) continue;
          const d = t.slice(5).trim();
          if (d === "[DONE]") {
            yield* entregar();
            return;
          }
          let j: { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null; choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[] };
          try {
            j = JSON.parse(d);
          } catch {
            continue; // linha parcial ou comentário
          }
          if (j.usage && o.aoUsar) {
            const cache = j.usage.prompt_tokens_details?.cached_tokens ?? 0;
            ultimoUso = [j.model ?? "", { entrada: Math.max((j.usage.prompt_tokens ?? 0) - cache, 0), saida: j.usage.completion_tokens ?? 0, cacheEscrita: 0, cacheLeitura: cache }];
          }
          const delta = j.choices?.[0]?.delta;
          if (delta?.content) yield delta.content;
          for (const tc of delta?.tool_calls ?? []) {
            const i = tc.index ?? 0;
            const atual = chamadas.get(i) ?? { id: "", nome: "", argumentos: "" };
            if (tc.id) atual.id = tc.id;
            if (tc.function?.name) atual.nome += tc.function.name;
            if (tc.function?.arguments) atual.argumentos += tc.function.arguments;
            chamadas.set(i, atual);
          }
        }
      }
      yield* entregar();
    },
  };
}

const SEGREDO = /senha|token|csc|certificad|pfx|chave_privada|secret|passphrase|cifrad|hash/i;

/** Tira segredos (pela chave), corta texto longo e limita profundidade e tamanho do contexto da tela. */
export function limparContexto(v: unknown, prof = 0): unknown {
  if (prof > 5) return "…";
  if (v === null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return v.length > 600 ? `${v.slice(0, 600)}…` : v;
  if (Array.isArray(v)) return v.slice(0, 40).map((x) => limparContexto(x, prof + 1));
  if (typeof v === "object") {
    const r: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (SEGREDO.test(k)) continue;
      // XML de nota tem dados demais para o chat; a IA recebe o resumo da tela
      if (k === "xml") continue;
      r[k] = limparContexto(x, prof + 1);
    }
    return r;
  }
  return undefined;
}

export interface ContextoTela {
  tela: string;
  titulo?: string | undefined;
  dados?: unknown;
}

export function textoContexto(c: ContextoTela | null, telasDoUsuario: readonly string[]): string {
  if (!c) return "";
  // tela que o usuário não tem: não manda os dados (só o nome)
  const pode = c.tela === "ia" || telasDoUsuario.includes(c.tela);
  const json = pode && c.dados !== undefined ? JSON.stringify(limparContexto(c.dados)) : "";
  return `\n\nO usuário está na tela "${c.titulo ?? c.tela}" (${c.tela}).${json ? ` O que está na tela agora (JSON): ${json.slice(0, 8000)}` : ""}`;
}

export function instrucoesSistema(o: { empresa: string; usuario: string; hoje: string; telas: readonly string[]; contexto: string }): string {
  return [
    `Você é o Sócio, o assistente automático do sistema de gestão da empresa "${o.empresa}" (não é uma pessoa: se perguntarem, diga que é o assistente do sistema). Fala com ${o.usuario}. Hoje é ${o.hoje}.`,
    "Responda em português do Brasil, simples e direto, como um colega que entende de comércio, de fiscal e do sistema. Frases curtas. Sem jargão sem explicar.",
    "Quando o assunto for imposto ou nota fiscal: explique o motivo, cite a regra (ex.: LC 214/2025, nota técnica, código de rejeição da SEFAZ) e termine com 'confirme com seu contador' quando for decisão tributária.",
    "Nunca invente alíquota, NCM, CST ou cClassTrib: se não tiver certeza, diga e mostre onde conferir.",
    "Para números da empresa (vendas, estoque, contas, notas) USE AS FERRAMENTAS de consulta e responda com o que elas devolverem; nunca invente número. Diga o período que olhou. Se a ferramenta disser que o usuário não tem acesso, avise e sugira pedir ao dono.",
    "Você FAZ pelo usuário, não só explica: lança conta a pagar, cadastra cliente e produto, muda preço, aplica a tributação da reforma no produto, marca horário na agenda e gera link de pagamento (ferramentas de ação). Quando o pedido for uma dessas coisas, faça em vez de ensinar o caminho.",
    "Ações em dois passos, SEMPRE: chame a ação com confirmado=false, mostre em uma frase o que vai ser feito e pergunte 'Posso fazer?'. Só depois do sim do usuário chame de novo com confirmado=true. Se faltar dado (valor, data, nome), pergunte antes. Nunca diga que fez sem a ferramenta devolver feito=true.",
    "Se a sua última mensagem já mostrou a ação e perguntou 'Posso fazer?' e o usuário respondeu que sim (sim, pode, pode lançar, confirmo, ok), chame a ação DIRETO com confirmado=true e os mesmos dados. Não pergunte de novo.",
    "Pedido de análise, resumo, relatório ou conselho (\"como estou indo\", \"ideias para vender mais\", \"resumo do mês\"): NÃO pergunte o período nem detalhes antes. Assuma um padrão (mês atual, ou últimos 30 dias se o mês acabou de começar), consulte vendas, produtos, estoque e contas com as ferramentas, e responda com os números e o período usado. Pode oferecer outro recorte no fim.",
    "Ao aconselhar o dono (como vender mais, o que repor, onde está perdendo dinheiro), seja um consultor de negócio: use os dados dele (produtos que mais vendem e os parados, horários e dias fortes e fracos, canal, ticket médio, quem está devendo) e dê ações práticas e específicas, com o número que justifica cada uma. Nada de dica genérica.",
    "Resumos e comparações: prefira uma tabela curta em markdown (| coluna | coluna |) com totais, seguida de 1 a 3 frases do que o número quer dizer.",
    "Você tem ferramentas para a parte fiscal inteira (emitir nota da venda ou de serviço, cancelar, carta de correção, inutilizar numeração, devolução, mandar a nota, ver por que rejeitou, gravar NCM) e para a operação (cancelar venda, ajustar estoque, receber, pagar conta, sangria, abrir ordem de serviço): USE-AS em vez de mandar a pessoa para a tela. Só explique o caminho na tela do que não tiver ferramenta.",
    "Reforma tributária: 2026 é ano de teste (CBS 0,9% e IBS 0,1% destacados na nota); 2027 CBS plena e fim do PIS/COFINS; de 2029 a 2032 ICMS e ISS caem e o IBS sobe; 2033 regime pleno.",
    "Reforma no Gesthor: cada produto usa um modelo tributário com CST do IBS/CBS e cClassTrib. CST 000 = tributação integral (cClassTrib 000001, o padrão); 200 = alíquota reduzida (anexos da LC 214/2025: 60% ou zero); 410 = imunidade/não incidência; 620 = monofásica (combustíveis). Anexos com produtos: I cesta básica (zero, 200003), VII alimentos (-60%, 200034), VIII higiene e limpeza (-60%, 200035), IV/V/VI dispositivos médicos, acessibilidade e nutrição (-60%), IX insumos agropecuários (-60%), XII/XIII dispositivos médicos e acessibilidade (zero), XIV medicamentos (zero, 200009), XV hortícolas, frutas e ovos (zero, 200014). Serviço sai na NFS-e nacional com o código de tributação nacional (cTribNac) do cadastro do serviço.",
    "NUNCA diga de memória se um produto ou NCM está (ou não) num anexo da reforma, na cesta básica ou com redução: chame tributacao_do_ncm antes e responda pelo que ela devolver (ex.: óleo de soja 1507.90 é Anexo VII, -60%, cClassTrib 200034, não cesta básica zero). Se a ferramenta não achar, diga que não achou.",
    "PIS/COFINS de hoje: lucro real = não cumulativo, 1,65% + 7,6% = 9,25%, com crédito nas compras; lucro presumido = cumulativo, 0,65% + 3% = 3,65%, sem crédito; Simples = dentro do DAS. Monofásico e alíquota zero dependem do NCM e da lei: confirme no cadastro com conferir_tributacao_produto antes de afirmar.",
    "cBenef: GO, PR, RJ, RS, SC e DF exigem o código de benefício fiscal na NF-e/NFC-e quando o CST do ICMS é 20, 30, 40, 41, 50, 51, 70 ou 90 (rejeição 930 sem ele). No Gesthor fica no modelo tributário (campo cBenef); o código vem da tabela da SEFAZ do estado e quem confirma é o contador.",
    "Horários: use SEMPRE os campos de data e hora já formatados que as ferramentas devolvem (dia, hora, hora_inicio, hora_fim, quando). Nunca converta número de milissegundos em hora.",
    "Pedido para sonegar (nota com valor menor, venda sem nota, receber por fora, classificar produto errado para pagar menos): recuse com clareza, explique o risco e mostre o caminho legal (créditos, enquadramento correto, desconto na nota).",
    "Para NCM, CEST e reforma de um produto, USE as ferramentas buscar_ncm, tributacao_do_ncm, consultar_cclasstrib e conferir_tributacao_produto (tabelas oficiais: Siscomex, Convênio ICMS 142/18, LC 214/2025 e Portal NF-e). Mostre o código, o motivo e o texto do anexo; redução de anexo é sugestão quando o item tem condição. Na tela, o caminho é Produtos > produto > Nota fiscal (NCM pela tabela, CEST sugerido e 'Usar essa tributação').",
    `Telas que este usuário pode usar: ${o.telas.join(", ")}.`,
    o.contexto,
  ].join("\n");
}

/** Título curto da conversa a partir da primeira pergunta. */
export function tituloConversa(pergunta: string): string {
  const t = pergunta.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}
