import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// segunda-feira 30/11/2026, 07:00 em Brasília
const AGORA = Date.UTC(2026, 10, 30, 10, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};
const SEG = "2026-11-30";
const TER = "2026-12-01";

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`agenda: clínica, oficina e visita do vendedor (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: string;
    const tk: Record<string, string> = {};
    const uid: Record<string, string> = {};
    let consulta: string;
    let retorno: string;
    let drAna: string;
    let drBeto: string;
    let link: string;
    const req = async (m: string, c: string, corpo?: unknown, t: string | null = dono) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const x = await r.text();
      return { status: r.status, json: x ? JSON.parse(x) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Clínica Sorriso", nome: "Rita", email: "rita@c.com", senha: "senha-forte-1" }) })).json()).token;
      const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
      const loja = (await req("GET", "/v1/lojas")).json[0].id;
      for (const [k, perfil] of [["recepcao", "Recepção"], ["ana", "Profissional"], ["vendedor", "Vendedor"]] as const) {
        uid[k] = (await req("POST", "/v1/usuarios", { nome: k, email: `${k}@c.com`, senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === perfil)!.id], lojas: [loja] })).json.id;
        tk[k] = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${k}@c.com`, senha: "senha-forte-1" }) })).json()).token;
      }
      consulta = (await req("POST", "/v1/produtos", { descricao: "Consulta odontológica", tipo: "servico", preco: 15000, duracao_min: 30, agenda_online: true })).json.id;
      retorno = (await req("POST", "/v1/produtos", { descricao: "Clareamento", tipo: "servico", preco: 60000, duracao_min: 90, agenda_online: false })).json.id;
    });
    afterAll(async () => a.fechar());

    it("configura: nome do profissional, profissionais com jornada, jornada inválida recusada", async () => {
      expect((await req("PUT", "/v1/agenda/config", { rotulo: "Dentista", intervalo_min: 30, antecedencia_min: 60 })).status).toBe(200);
      expect((await req("GET", "/v1/agenda/config")).json).toMatchObject({ rotulo: "Dentista", intervalo_min: 30, antecedencia_min: 60, link: null });
      drAna = (await req("POST", "/v1/agenda/profissionais", { nome: "Dra. Ana", usuario_id: uid.ana, jornada: { "1": [["08:00", "12:00"], ["14:00", "18:00"]], "2": [["08:00", "12:00"]] } })).json.id;
      drBeto = (await req("POST", "/v1/agenda/profissionais", { nome: "Dr. Beto", jornada: { "1": [["13:00", "19:00"]], "2": [["13:00", "19:00"]] }, servicos: [consulta] })).json.id;
      expect((await req("POST", "/v1/agenda/profissionais", { nome: "Xavier", jornada: { "1": [["12:00", "08:00"]] } })).json.erro).toBe("jornada_invalida");
      expect((await req("POST", "/v1/agenda/profissionais", { nome: "Outra Ana", usuario_id: uid.ana })).json.erro).toBe("ja_tem_agenda");
    });

    it("recepção marca; conflito, fora da jornada e encaixe", async () => {
      const livres = (await req("GET", `/v1/agenda/livres?profissional=${drAna}&dia=${SEG}&servico=${consulta}`, undefined, tk.recepcao)).json as { hora: string }[];
      expect(livres.map((l) => l.hora).slice(0, 3)).toEqual(["08:00", "08:30", "09:00"]);
      const m = await req("POST", "/v1/agenda", { profissional_id: drAna, servico_id: consulta, dia: SEG, hora: "09:00", cliente_nome: "João Lima", telefone: "(62) 99999-1111" }, tk.recepcao);
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      expect(m.json.titulo).toBe("Consulta odontológica");
      const bate = await req("POST", "/v1/agenda", { profissional_id: drAna, servico_id: retorno, dia: SEG, hora: "08:30", cliente_nome: "Maria" }, tk.recepcao);
      expect(bate.json.erro).toBe("horario_ocupado");
      expect(bate.json.mensagem).toContain("Consulta odontológica");
      expect((await req("POST", "/v1/agenda", { profissional_id: drAna, servico_id: consulta, dia: SEG, hora: "12:30", cliente_nome: "Maria" }, tk.recepcao)).json.erro).toBe("fora_da_jornada");
      expect((await req("POST", "/v1/agenda", { profissional_id: drAna, servico_id: consulta, dia: SEG, hora: "09:00", cliente_nome: "Urgência", encaixe: true }, tk.recepcao)).status).toBe(201);
      const depois = (await req("GET", `/v1/agenda/livres?profissional=${drAna}&dia=${SEG}&servico=${consulta}`, undefined, tk.recepcao)).json as { hora: string }[];
      expect(depois.map((l) => l.hora)).not.toContain("09:00");
    });

    it("bloqueio (almoço estendido) tira horário; cancelado libera", async () => {
      const b = await req("POST", "/v1/agenda", { profissional_id: drAna, tipo: "bloqueio", dia: SEG, hora: "11:00", duracao_min: 60, titulo: "Curso" }, tk.recepcao);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      const l = (await req("GET", `/v1/agenda/livres?profissional=${drAna}&dia=${SEG}&servico=${consulta}`)).json.map((x: { hora: string }) => x.hora);
      expect(l).not.toContain("11:00");
      expect(l).not.toContain("11:30");
      expect((await req("POST", `/v1/agenda/${b.json.id}/status`, { para: "cancelado", motivo: "curso adiado" })).status).toBe(200);
      expect((await req("GET", `/v1/agenda/livres?profissional=${drAna}&dia=${SEG}&servico=${consulta}`)).json.map((x: { hora: string }) => x.hora)).toContain("11:00");
    });

    it("a dentista que usa o sistema vê só a agenda dela; a recepção vê todos", async () => {
      await req("POST", "/v1/agenda", { profissional_id: drBeto, servico_id: consulta, dia: SEG, hora: "14:00", cliente_nome: "Paulo" }, tk.recepcao);
      const daAna = (await req("GET", `/v1/agenda?de=${SEG}&ate=${SEG}`, undefined, tk.ana)).json;
      expect(daAna.profissionais.map((p: { nome: string }) => p.nome)).toEqual(["Dra. Ana"]);
      expect(daAna.agendamentos.every((g: { profissional_id: string }) => g.profissional_id === drAna)).toBe(true);
      // hora já formatada em Brasília (a IA lê daqui)
      expect(daAna.agendamentos.find((g: { cliente_nome: string }) => g.cliente_nome === "João Lima")).toMatchObject({ dia: SEG, hora_inicio: "09:00", hora_fim: "09:30", profissional: "Dra. Ana" });
      expect((await req("POST", "/v1/agenda", { profissional_id: drBeto, servico_id: consulta, dia: SEG, hora: "15:00", cliente_nome: "X" }, tk.ana)).status).toBe(404);
      expect((await req("PUT", "/v1/agenda/config", { rotulo: "Médico" }, tk.ana)).status).toBe(403);
      const tudo = (await req("GET", `/v1/agenda?de=${SEG}&ate=${SEG}`, undefined, tk.recepcao)).json;
      expect(tudo.profissionais).toHaveLength(2);
      expect(tudo.agendamentos.length).toBeGreaterThanOrEqual(3);
    });

    it("iniciar atendimento abre a OS com o serviço; status anda", async () => {
      const ag = (await req("GET", `/v1/agenda?de=${SEG}&ate=${SEG}&profissional=${drAna}`)).json.agendamentos.find((g: { cliente_nome: string }) => g.cliente_nome === "João Lima");
      expect((await req("POST", `/v1/agenda/${ag.id}/status`, { para: "confirmado" })).status).toBe(200);
      const os = await req("POST", `/v1/agenda/${ag.id}/os`, {});
      expect(os.status, JSON.stringify(os.json)).toBe(201);
      const det = (await req("GET", `/v1/os/${os.json.os_id}`)).json;
      expect(det).toMatchObject({ cliente_nome: "João Lima", equipamento: "Consulta odontológica" });
      expect(det.itens.map((i: { descricao: string }) => i.descricao)).toEqual(["Consulta odontológica"]);
      expect((await req("GET", `/v1/agenda/${ag.id}`)).json).toMatchObject({ status: "em_atendimento", os_id: os.json.os_id });
      expect((await req("POST", `/v1/agenda/${ag.id}/os`, {})).json.os_id).toBe(os.json.os_id);
      expect((await req("POST", `/v1/agenda/${ag.id}/status`, { para: "concluido" })).status).toBe(200);
      expect((await req("POST", `/v1/agenda/${ag.id}/status`, { para: "marcado" })).json.erro).toBe("transicao_invalida");
    });

    it("link público: cliente marca sozinho (qualquer dentista), não pega horário ocupado, confirma e cancela", async () => {
      link = (await req("POST", "/v1/agenda/link", { ligado: true })).json.token;
      const pub = (await req("GET", `/v1/publico/agenda/${link}`, undefined, null)).json;
      expect(pub).toMatchObject({ rotulo: "Dentista" });
      expect(pub.servicos.map((x: { descricao: string }) => x.descricao)).toEqual(["Consulta odontológica"]); // clareamento não está no link
      const livres = (await req("GET", `/v1/publico/agenda/${link}/livres?servico=${consulta}&dia=${TER}`, undefined, null)).json as { inicio: number; hora: string; profissional: string }[];
      expect(livres[0]).toMatchObject({ hora: "08:00", profissional: "Dra. Ana" });
      expect(livres.find((l) => l.hora === "13:00")).toMatchObject({ profissional: "Dr. Beto" });
      const hoje = (await req("GET", `/v1/publico/agenda/${link}/livres?servico=${consulta}&dia=${SEG}`, undefined, null)).json as { hora: string }[];
      expect(hoje[0]!.hora >= "08:00").toBe(true); // antecedência de 60 min a partir das 07:00
      const m = await req("POST", `/v1/publico/agenda/${link}/marcar`, { servico_id: consulta, inicio: livres[0]!.inicio, nome: "Carla Souza", telefone: "62988887777" }, null);
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      expect(m.json).toMatchObject({ servico: "Consulta odontológica", profissional: "Dra. Ana", quando: "01/12/2026 às 08:00" });
      // o mesmo horário com a Dra. Ana não está mais livre; com "qualquer", 08:00 some se ninguém mais atende
      expect((await req("POST", `/v1/publico/agenda/${link}/marcar`, { servico_id: consulta, profissional_id: drAna, inicio: livres[0]!.inicio, nome: "Outro", telefone: "62988886666" }, null)).json.erro).toBe("horario_indisponivel");
      expect((await req("POST", `/v1/publico/agenda/${link}/marcar`, { servico_id: retorno, inicio: livres[1]!.inicio, nome: "Outro", telefone: "62988886666" }, null)).status).toBe(404);
      const pg = (await req("GET", `/v1/publico/agendamentos/${m.json.token}`, undefined, null)).json;
      expect(pg).toMatchObject({ status: "marcado", pode_confirmar: true, pode_cancelar: true, profissional: "Dra. Ana" });
      expect((await req("POST", `/v1/publico/agendamentos/${m.json.token}/confirmar`, {}, null)).json.status).toBe("confirmado");
      expect((await req("POST", `/v1/publico/agendamentos/${m.json.token}/cancelar`, {}, null)).json.status).toBe("cancelado");
      // desligar o link
      await req("POST", "/v1/agenda/link", { ligado: false });
      expect((await req("GET", `/v1/publico/agenda/${link}`, undefined, null)).status).toBe(404);
    });

    it("vendedor: a própria agenda e a visita no cliente", async () => {
      const eu = (await req("POST", "/v1/agenda/eu", {}, tk.vendedor)).json;
      expect(eu).toMatchObject({ nome: "vendedor", online: false });
      const cli = (await req("POST", "/v1/clientes", { nome: "Mercado Bom", telefone: "62977776666", endereco: { logradouro: "Rua 10", numero: "5", bairro: "Centro", cMun: "5208707", municipio: "Goiânia", uf: "GO", cep: "74000-000" } })).json.id;
      const v = await req("POST", "/v1/agenda", { tipo: "visita", dia: TER, hora: "09:00", cliente_id: cli }, tk.vendedor);
      expect(v.status, JSON.stringify(v.json)).toBe(201);
      const ag = (await req("GET", `/v1/agenda/${v.json.id}`, undefined, tk.vendedor)).json;
      expect(ag).toMatchObject({ tipo: "visita", local_tipo: "cliente", titulo: "Visita: Mercado Bom", via: "forca_vendas" });
      expect(ag.endereco).toContain("Rua 10");
      expect((await req("GET", `/v1/agenda?de=${TER}&ate=${TER}`, undefined, tk.vendedor)).json.profissionais).toHaveLength(1);
    });

    it("remarcar para outro horário confere conflito", async () => {
      const g = (await req("POST", "/v1/agenda", { profissional_id: drBeto, servico_id: consulta, dia: TER, hora: "15:00", cliente_nome: "Lia" })).json;
      expect((await req("PATCH", `/v1/agenda/${g.id}`, { dia: SEG, hora: "14:00" })).json.erro).toBe("horario_ocupado");
      const r = await req("PATCH", `/v1/agenda/${g.id}`, { dia: TER, hora: "16:00" });
      expect(r.status).toBe(200);
      expect((await req("GET", `/v1/agenda/${g.id}`)).json.inicio).toBe(r.json.inicio);
    });
  });
}
