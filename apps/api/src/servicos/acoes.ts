/**
 * Ferramentas de AÇÃO da IA: ela faz pelo usuário (lança conta, cadastra cliente e produto, muda preço, aplica a tributação
 * da reforma, marca horário, gera link de pagamento). Mesma regra das de leitura: cada uma chama a API do Gesthor com o
 * token de quem pede, então a permissão por tela e o isolamento por empresa valem igual à tela.
 *
 * Confirmação em dois passos: sem `confirmado: true` a ferramenta NÃO grava, só devolve o resumo do que vai fazer para a IA
 * mostrar ao usuário. Depois do "sim" a IA chama de novo com `confirmado: true`.
 */
import type { FerramentaModelo } from "./ia.js";
import type { ChamarApi } from "./ferramentas.js";

const obj = (props: Record<string, unknown>, obrig: string[] = []) => ({ type: "object", properties: { ...props, confirmado: CONFIRMADO }, required: [...obrig, "confirmado"], additionalProperties: false });
const CONFIRMADO = { type: "boolean", description: "false = só mostrar o que vai ser feito (não grava). true = executar; use SÓ depois que o usuário disse sim ao resumo." };
const reaisArg = (d: string) => ({ type: "number", description: `${d} em reais (ex.: 1840.5)` });
const data = { type: "string", description: "Data no formato AAAA-MM-DD (horário de Brasília)" };

export const FERRAMENTAS_ACAO: FerramentaModelo[] = [
  {
    type: "function",
    function: {
      name: "lancar_conta_pagar",
      description: "Lança uma conta a pagar (luz, aluguel, fornecedor). Pode repetir todo mês.",
      parameters: obj({ descricao: { type: "string" }, valor: reaisArg("Valor"), vencimento: data, fornecedor: { type: "string", description: "Nome do fornecedor já cadastrado (opcional)" }, repetir_meses: { type: "integer", description: "Opcional: repetir por N meses (2 a 24)" } }, ["descricao", "valor", "vencimento"]),
    },
  },
  {
    type: "function",
    function: {
      name: "cadastrar_cliente",
      description: "Cadastra um cliente novo.",
      parameters: obj({ nome: { type: "string" }, documento: { type: "string", description: "CPF ou CNPJ (opcional)" }, telefone: { type: "string" }, email: { type: "string" } }, ["nome"]),
    },
  },
  {
    type: "function",
    function: {
      name: "cadastrar_produto",
      description: "Cadastra um produto ou serviço novo com preço (e, se souber, código de barras e NCM).",
      parameters: obj({ descricao: { type: "string" }, preco: reaisArg("Preço de venda"), tipo: { type: "string", enum: ["produto", "servico"] }, codigo_barras: { type: "string" }, ncm: { type: "string", description: "8 números" }, controla_estoque: { type: "boolean" } }, ["descricao", "preco"]),
    },
  },
  {
    type: "function",
    function: {
      name: "alterar_preco",
      description: "Muda o preço de venda de um produto já cadastrado (procura pelo nome, código ou código de barras).",
      parameters: obj({ produto: { type: "string" }, preco: reaisArg("Novo preço") }, ["produto", "preco"]),
    },
  },
  {
    type: "function",
    function: {
      name: "aplicar_tributacao_reforma",
      description: "Aplica no produto a tributação da reforma (IBS/CBS, cClassTrib) sugerida pelo NCM dele, igual ao botão 'Usar essa tributação'. Se o NCM tiver mais de uma sugestão, diga quais e pergunte qual (opcao = 1, 2...).",
      parameters: obj({ produto: { type: "string" }, opcao: { type: "integer", description: "Qual sugestão usar (1 = primeira). Opcional." } }, ["produto"]),
    },
  },
  {
    type: "function",
    function: {
      name: "marcar_agendamento",
      description: "Marca um horário na agenda (atendimento ou visita) com um profissional, para um cliente.",
      parameters: obj({ profissional: { type: "string", description: "Nome do profissional" }, dia: data, hora: { type: "string", description: "HH:MM" }, cliente_nome: { type: "string" }, telefone: { type: "string" }, servico: { type: "string", description: "Nome do serviço (opcional)" } }, ["profissional", "dia", "hora", "cliente_nome"]),
    },
  },
  {
    type: "function",
    function: {
      name: "gerar_link_pagamento",
      description: "Gera um link de pagamento (Pix ou cartão) para mandar ao cliente.",
      parameters: obj({ valor: reaisArg("Valor"), descricao: { type: "string" }, cliente: { type: "string", description: "Nome do cliente cadastrado (opcional)" } }, ["valor", "descricao"]),
    },
  },
  {
    type: "function",
    function: {
      name: "abrir_chamado_campo",
      description: "Abre um chamado de atendimento na casa do cliente (técnico em campo: internet sem sinal, instalação, manutenção) e, se disser, já agenda o dia, a janela e o técnico.",
      parameters: obj(
        {
          cliente_nome: { type: "string" }, telefone: { type: "string" }, contrato: { type: "string", description: "Número do contrato do cliente (opcional)" },
          rua: { type: "string" }, numero: { type: "string" }, bairro: { type: "string" }, cidade: { type: "string" }, referencia: { type: "string" },
          problema: { type: "string", description: "O que o cliente relatou" },
          dia: data, janela_ini: { type: "string", description: "HH:MM" }, janela_fim: { type: "string", description: "HH:MM" },
          tecnico: { type: "string", description: "Nome do técnico (opcional; sem ele vai para a fila do despacho)" },
          urgente: { type: "boolean" },
        },
        ["cliente_nome", "rua", "problema"],
      ),
    },
  },
];

export const NOMES_ACAO = new Set(FERRAMENTAS_ACAO.map((f) => f.function.name));

const br = (d: string) => d.split("-").reverse().join("/");
const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const centavos = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null);
const msg = (j: unknown) => (j && typeof j === "object" && "mensagem" in j ? String((j as { mensagem: unknown }).mensagem) : "");
const resp = (resumo: string, conteudo: Record<string, unknown>) => ({ resumo, conteudo: JSON.stringify(conteudo) });

/** Procura UM registro pelo termo; devolve o achado ou o erro pronto para o modelo. */
async function acharProduto(chamar: ChamarApi, termo: string) {
  const r = await chamar(`/v1/produtos?limite=5&q=${encodeURIComponent(termo)}`);
  const l = Array.isArray(r.json) ? (r.json as { id: string; descricao: string; preco: number; ncm: string | null }[]) : [];
  if (r.status === 403) return { erro: "Este usuário não pode mexer em produtos." };
  if (!l.length) return { erro: `Não achei produto com "${termo}".` };
  const exato = l.find((p) => p.descricao.toLowerCase() === termo.toLowerCase());
  if (!exato && l.length > 1) return { erro: "Achei mais de um produto. Pergunte qual.", opcoes: l.map((p) => p.descricao) };
  return { p: exato ?? l[0]! };
}

export async function executarAcao(nome: string, argumentosJson: string, chamar: ChamarApi): Promise<{ resumo: string; conteudo: string }> {
  let args: Record<string, unknown> = {};
  try {
    args = argumentosJson ? (JSON.parse(argumentosJson) as Record<string, unknown>) : {};
  } catch {
    return resp("pedido inválido", { erro: "Argumentos inválidos (JSON)." });
  }
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
  const confirmado = args.confirmado === true;
  /** Sem confirmação: devolve o que seria feito, sem gravar. */
  const previa = (o_que: string) => resp(`vou ${o_que} (esperando sua confirmação)`, { nao_gravado: true, vai_fazer: o_que, instrucao: "Mostre isso ao usuário e pergunte se pode fazer. Só depois do sim chame de novo com confirmado=true." });
  const falhou = (o_que: string, r: { status: number; json: unknown }) =>
    resp(`${o_que} (não deu)`, { erro: r.status === 403 ? "Este usuário não tem permissão para isso. Diga e sugira pedir ao dono." : msg(r.json) || `A operação falhou (${r.status}).` });

  switch (nome) {
    case "lancar_conta_pagar": {
      const valor = centavos(args.valor);
      if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(s("vencimento")) || s("descricao").length < 2) return resp("conta a pagar (faltam dados)", { erro: "Preciso da descrição, do valor e do vencimento." });
      let fornecedor_id: string | null = null;
      if (s("fornecedor")) {
        const f = await chamar(`/v1/fornecedores?q=${encodeURIComponent(s("fornecedor"))}`);
        const l = Array.isArray(f.json) ? (f.json as { id: string; nome: string }[]) : [];
        fornecedor_id = l[0]?.id ?? null;
      }
      const meses = typeof args.repetir_meses === "number" && args.repetir_meses >= 2 ? Math.min(24, Math.round(args.repetir_meses)) : null;
      const o_que = `lançar a conta "${s("descricao")}" de ${reais(valor / 100)} com vencimento em ${br(s("vencimento"))}${meses ? `, repetindo por ${meses} meses` : ""}${s("fornecedor") ? ` (fornecedor ${fornecedor_id ? s("fornecedor") : `${s("fornecedor")}: não achei no cadastro, vai sem fornecedor`})` : ""}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar("/v1/pagar", "POST", { descricao: s("descricao"), valor, vencimento: s("vencimento"), fornecedor_id, ...(meses ? { repetir_meses: meses } : {}) });
      if (r.status >= 400) return falhou("lançar conta a pagar", r);
      return resp(`feito: conta "${s("descricao")}" de ${reais(valor / 100)}, vence ${br(s("vencimento"))}`, { feito: true, ...((r.json as object) ?? {}) });
    }
    case "cadastrar_cliente": {
      if (s("nome").length < 2) return resp("cliente (falta o nome)", { erro: "Preciso do nome do cliente." });
      const o_que = `cadastrar o cliente ${s("nome")}${s("telefone") ? `, telefone ${s("telefone")}` : ""}${s("documento") ? `, documento ${s("documento")}` : ""}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar("/v1/clientes", "POST", { nome: s("nome"), ...(s("documento") ? { documento: s("documento") } : {}), ...(s("telefone") ? { telefone: s("telefone") } : {}), ...(s("email") ? { email: s("email") } : {}) });
      if (r.status >= 400) return falhou("cadastrar cliente", r);
      return resp(`feito: cliente ${s("nome")} cadastrado`, { feito: true });
    }
    case "cadastrar_produto": {
      const preco = centavos(args.preco);
      if (!preco || s("descricao").length < 2) return resp("produto (faltam dados)", { erro: "Preciso do nome e do preço." });
      const tipo = s("tipo") === "servico" ? "servico" : "produto";
      const ncm = s("ncm").replace(/\D/g, "");
      const o_que = `cadastrar o ${tipo === "servico" ? "serviço" : "produto"} "${s("descricao")}" a ${reais(preco / 100)}${ncm ? `, NCM ${ncm}` : ""}${s("codigo_barras") ? `, código ${s("codigo_barras")}` : ""}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar("/v1/produtos", "POST", {
        descricao: s("descricao"),
        preco,
        tipo,
        controla_estoque: tipo === "produto" && args.controla_estoque !== false,
        ...(ncm.length === 8 ? { ncm } : {}),
        ...(s("codigo_barras") ? { codigos: [s("codigo_barras").replace(/\D/g, "")] } : {}),
      });
      if (r.status >= 400) return falhou("cadastrar produto", r);
      return resp(`feito: "${s("descricao")}" cadastrado a ${reais(preco / 100)}`, { feito: true, dica: ncm.length === 8 ? "Ofereça aplicar a tributação da reforma pelo NCM (aplicar_tributacao_reforma)." : "Sem NCM a nota não sai: ofereça achar o NCM (buscar_ncm)." });
    }
    case "alterar_preco": {
      const preco = centavos(args.preco);
      if (!preco) return resp("preço (falta o valor)", { erro: "Preciso do preço novo." });
      const a = await acharProduto(chamar, s("produto"));
      if (!a.p) return resp(`produto "${s("produto")}" (não achei)`, a);
      const o_que = `mudar o preço de "${a.p.descricao}" de ${reais(a.p.preco / 100)} para ${reais(preco / 100)}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar(`/v1/produtos/${a.p.id}`, "PATCH", { preco });
      if (r.status >= 400) return falhou("mudar preço", r);
      return resp(`feito: "${a.p.descricao}" agora custa ${reais(preco / 100)}`, { feito: true });
    }
    case "aplicar_tributacao_reforma": {
      const a = await acharProduto(chamar, s("produto"));
      if (!a.p) return resp(`produto "${s("produto")}" (não achei)`, a);
      // a listagem não traz o NCM: vem do detalhe
      const det = (await chamar(`/v1/produtos/${a.p.id}`)).json as { ncm?: string | null } | null;
      const ncm = (det?.ncm ?? a.p.ncm ?? "").replace(/\D/g, "");
      if (ncm.length !== 8) return resp(`"${a.p.descricao}" sem NCM`, { erro: "O produto não tem NCM. Ofereça achar o NCM (buscar_ncm) antes." });
      const sug = ((await chamar(`/v1/fiscal/reforma?ncm=${ncm}`)).json as { sugestoes?: { cclass_trib: string; titulo: string; anexo: string; reducao_pct: number }[] } | null)?.sugestoes ?? [];
      if (!sug.length) return resp(`reforma de "${a.p.descricao}"`, { sem_reducao: true, explicacao: "O NCM não está em nenhum anexo de redução: fica na tributação integral (CST 000, cClassTrib 000001), que já é o padrão. Nada a mudar." });
      const n = typeof args.opcao === "number" ? Math.round(args.opcao) : sug.length === 1 ? 1 : 0;
      if (n < 1 || n > sug.length) return resp(`reforma de "${a.p.descricao}" (escolher)`, { escolher: sug.map((x, i) => ({ opcao: i + 1, anexo: x.anexo, titulo: x.titulo, reducao_pct: x.reducao_pct, cclass_trib: x.cclass_trib })) });
      const sg = sug[n - 1]!;
      const o_que = `aplicar em "${a.p.descricao}" a tributação da reforma: ${sg.reducao_pct >= 100 ? "alíquota zero" : `redução de ${sg.reducao_pct}%`}, Anexo ${sg.anexo} (${sg.titulo}), cClassTrib ${sg.cclass_trib}`;
      if (!confirmado) return previa(o_que);
      const m = await chamar("/v1/fiscal/modelos/reforma", "POST", { cclass_trib: sg.cclass_trib, titulo: sg.titulo.slice(0, 40) });
      if (m.status >= 400) return falhou("criar o modelo da reforma", m);
      const r = await chamar(`/v1/produtos/${a.p.id}`, "PATCH", { modelo_tributario_id: (m.json as { id: string }).id });
      if (r.status >= 400) return falhou("aplicar a tributação", r);
      return resp(`feito: "${a.p.descricao}" com cClassTrib ${sg.cclass_trib}`, { feito: true, lembrete: "Diga para confirmar com o contador." });
    }
    case "marcar_agendamento": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s("dia")) || !/^\d{2}:\d{2}$/.test(s("hora")) || s("cliente_nome").length < 2) return resp("agendamento (faltam dados)", { erro: "Preciso do dia, da hora (HH:MM) e do nome do cliente." });
      const ps = (await chamar("/v1/agenda/profissionais")).json;
      const lista = Array.isArray(ps) ? (ps as { id: string; nome: string }[]) : [];
      const alvo = s("profissional").toLowerCase();
      const prof = lista.filter((p) => p.nome.toLowerCase().includes(alvo) || alvo.includes(p.nome.toLowerCase().split(" ").slice(-1)[0]!));
      if (prof.length !== 1) return resp("agendamento (qual profissional?)", { erro: prof.length ? "Mais de um profissional com esse nome." : "Não achei esse profissional.", profissionais: lista.map((p) => p.nome) });
      let servico: { id: string; descricao: string } | null = null;
      if (s("servico")) {
        const sv = (await chamar(`/v1/produtos?limite=5&q=${encodeURIComponent(s("servico"))}`)).json;
        servico = Array.isArray(sv) ? ((sv as { id: string; descricao: string; tipo: string }[]).find((x) => x.tipo === "servico") ?? null) : null;
      }
      const o_que = `marcar ${servico ? servico.descricao : "atendimento"} para ${s("cliente_nome")} em ${br(s("dia"))} às ${s("hora")} com ${prof[0]!.nome}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar("/v1/agenda", "POST", { profissional_id: prof[0]!.id, dia: s("dia"), hora: s("hora"), cliente_nome: s("cliente_nome"), ...(s("telefone") ? { telefone: s("telefone") } : {}), ...(servico ? { servico_id: servico.id } : {}) });
      if (r.status >= 400) return falhou("marcar horário", r);
      return resp(`feito: ${s("cliente_nome")} em ${br(s("dia"))} às ${s("hora")} com ${prof[0]!.nome}`, { feito: true });
    }
    case "gerar_link_pagamento": {
      const valor = centavos(args.valor);
      if (!valor || s("descricao").length < 2) return resp("link de pagamento (faltam dados)", { erro: "Preciso do valor e da descrição." });
      let cliente_id: string | undefined;
      if (s("cliente")) {
        const c = (await chamar(`/v1/clientes?limite=3&q=${encodeURIComponent(s("cliente"))}`)).json;
        cliente_id = Array.isArray(c) ? (c as { id: string }[])[0]?.id : undefined;
      }
      const o_que = `gerar um link de pagamento de ${reais(valor / 100)} (${s("descricao")})${s("cliente") ? ` para ${s("cliente")}` : ""}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar("/v1/cobrancas", "POST", { tipo: "link", valor, descricao: s("descricao"), ...(cliente_id ? { cliente_id } : {}) });
      if (r.status >= 400) return falhou("gerar link de pagamento", r);
      const j = r.json as { link?: string; qr_code?: string; modo?: string };
      return resp(`feito: link de ${reais(valor / 100)}`, { feito: true, link: j.link ?? null, pix_copia_e_cola: j.link ? null : (j.qr_code ?? null), observacao: j.link ? "Mande o link ao cliente." : "Sem Mercado Pago conectado sai um Pix copia e cola em vez de link." });
    }
    case "abrir_chamado_campo": {
      if (s("cliente_nome").length < 2 || s("rua").length < 2 || s("problema").length < 3) return resp("chamado (faltam dados)", { erro: "Preciso do nome do cliente, do endereço (rua) e do problema." });
      const comJanela = /^\d{4}-\d{2}-\d{2}$/.test(s("dia")) && /^\d{2}:\d{2}$/.test(s("janela_ini")) && /^\d{2}:\d{2}$/.test(s("janela_fim"));
      let tecnico: { id: string; nome: string } | null = null;
      if (s("tecnico")) {
        const ts = (await chamar(`/v1/campo/tecnicos${comJanela ? `?data=${s("dia")}` : ""}`)).json;
        const lista = Array.isArray(ts) ? (ts as { id: string; nome: string }[]) : [];
        const alvo = s("tecnico").toLowerCase();
        const achados = lista.filter((t) => t.nome.toLowerCase().includes(alvo));
        if (achados.length !== 1) return resp("chamado (qual técnico?)", { erro: achados.length ? "Mais de um técnico com esse nome." : "Não achei esse técnico.", tecnicos: lista.map((t) => t.nome) });
        tecnico = achados[0]!;
      }
      const onde = [`${s("rua")}, ${s("numero") || "s/n"}`, s("bairro"), s("cidade")].filter(Boolean).join(" - ");
      const o_que = `abrir chamado para ${s("cliente_nome")} em ${onde} ("${s("problema")}")${comJanela ? ` no dia ${br(s("dia"))} das ${s("janela_ini")} às ${s("janela_fim")}` : " sem data (vai para a fila)"}${tecnico ? ` com ${tecnico.nome}` : ""}`;
      if (!confirmado) return previa(o_que);
      const r = await chamar("/v1/campo/chamados", "POST", {
        cliente_nome: s("cliente_nome"), ...(s("telefone") ? { telefone: s("telefone") } : {}), ...(s("contrato") ? { contrato: s("contrato") } : {}), problema: s("problema"),
        endereco: { logradouro: s("rua"), numero: s("numero") || "s/n", ...(s("bairro") ? { bairro: s("bairro") } : {}), ...(s("cidade") ? { cidade: s("cidade") } : {}), ...(s("referencia") ? { referencia: s("referencia") } : {}) },
        ...(comJanela ? { data: s("dia"), janela_ini: s("janela_ini"), janela_fim: s("janela_fim") } : {}), ...(tecnico ? { tecnico_id: tecnico.id } : {}), prioridade: args.urgente === true ? "urgente" : "normal",
      });
      if (r.status >= 400) return falhou("abrir chamado", r);
      const j = r.json as { numero?: number; link?: string };
      return resp(`feito: chamado nº ${j.numero} aberto`, { feito: true, numero: j.numero ?? null, link_acompanhamento: j.link ?? null });
    }
    default:
      return resp("ação desconhecida", { erro: `Ação ${nome} não existe.` });
  }
}
