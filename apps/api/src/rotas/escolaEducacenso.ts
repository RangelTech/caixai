/**
 * Educacenso (spec 91 §9.6; leiaute OFICIAL do Inep desde a spec 94): junta escola, turmas, alunos, professores e gestor
 * no leiaute do ano (core/educacenso), preenche sozinho o que o sistema já sabe, mostra o que falta pessoa por pessoa,
 * gera o arquivo de migração (ISO-8859-1) e o de identificação, e lê de volta os IDs que o Inep devolve.
 */
import {
  areaDoComponente, CHAVES_ANTIGAS_CENSO, componenteCenso, dadosCenso, doRegistro, etapaDaSerie, gerarArquivoCenso, gerarIdentificacao, latin1, LEIAUTE_CENSO, lerRetornoCenso,
  montarCenso, uuidv7, type CampoLeiaute, type EntradaCenso, type LinhaCenso, type PessoaCenso, type Valores,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { configDaEscola } from "./escola.js";

type Alvo = "escola" | "aluno" | "professor" | "turma";
/** Código da pessoa/turma na escola: estável e curto (o leiaute limita a 20, letras e números). */
export const codigoCenso = (id: string) => id.replace(/-/g, "").slice(-20).toUpperCase();
const json = <T>(t: string | null | undefined, p: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : p;
  } catch {
    return p;
  }
};
const dig = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
/** Registros que cada tipo de cadastro preenche na tela. */
const REGISTROS: Record<Alvo, string[]> = { escola: ["00", "10"], turma: ["20"], aluno: ["30", "60"], professor: ["30", "40", "50"] };
/** Campos que o sistema SEMPRE preenche (não aparecem no formulário). */
const FIXOS: Record<string, number[]> = { "00": [1, 2, 4, 5, 6], "10": [1, 2], "20": [1, 2, 3, 4, 5], "30": [1, 2, 3, 4, 6], "40": [1, 2, 3, 4], "50": [1, 2, 3, 4, 5, 6], "60": [1, 2, 3, 4, 5, 6, 7] };
/** Tabelas auxiliares que viram lista de escolha. */
const TABELA: Record<string, Record<string, string>> = { "20.24": LEIAUTE_CENSO.tabelas.etapas, "60.8": LEIAUTE_CENSO.tabelas.etapas, "30.15": LEIAUTE_CENSO.tabelas.paises };
for (let n = 9; n <= 33; n++) TABELA[`50.${n}`] = LEIAUTE_CENSO.tabelas.areas;

interface CampoTela { chave: string; nome: string; obrigatorio: boolean; tipo: string; dominio?: Record<string, string>; regra?: string }
function camposDoAlvo(alvo: Alvo): CampoTela[] {
  const out: CampoTela[] = [];
  for (const tipo of REGISTROS[alvo]) {
    const reg = LEIAUTE_CENSO.registros.find((r) => r.tipo === tipo)!;
    for (const f of reg.campos as CampoLeiaute[]) {
      if (FIXOS[tipo]!.includes(f.n) || f.tm === 0) continue;
      const chave = `${tipo}.${f.n}`;
      const dominio = f.dominio ?? TABELA[chave];
      out.push({ chave, nome: f.nome, obrigatorio: f.obg === "s", tipo: f.tipo, ...(dominio ? { dominio } : {}), ...(f.regras[0] ? { regra: f.regras[0] } : {}) });
    }
  }
  return out;
}

async function montar(tx: Tx, tenantId: string, anoId: string | null) {
  const cfg = await configDaEscola(tx, tenantId);
  const ano = anoId
    ? await tx.selectFrom("esc_ano").selectAll().where("tenant_id", "=", tenantId).where("id", "=", anoId).executeTakeFirst()
    : await tx.selectFrom("esc_ano").selectAll().where("tenant_id", "=", tenantId).where("situacao", "=", "aberto").where("apagado_em", "is", null).orderBy("inicio", "desc").executeTakeFirst();
  if (!ano) throw new ErroApi(422, "ano", "Cadastre o ano letivo antes.");
  const gravado = new Map(
    (await tx.selectFrom("esc_censo").select(["alvo", "alvo_id", "dados", "inep_id"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute())
      .map((x) => [`${x.alvo}:${x.alvo_id}`, { dados: dadosCenso(json<Record<string, string>>(x.dados, {})), inep_id: x.inep_id }]),
  );
  const de = (alvo: Alvo, id: string) => gravado.get(`${alvo}:${id}`) ?? { dados: {} as Record<string, string>, inep_id: null };

  // ---- escola (00 e 10): nome, endereço, telefone e CNPJ vêm da empresa/loja
  const tenant = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", tenantId).executeTakeFirstOrThrow();
  const loja = await tx.selectFrom("loja").select(["nome", "cnpj", "endereco_json", "telefone"]).where("tenant_id", "=", tenantId).where("ativa", "=", 1).orderBy("criado_em").executeTakeFirst();
  const end = json<{ logradouro?: string; numero?: string; complemento?: string; bairro?: string; cMun?: string; cep?: string }>(loja?.endereco_json as string | null, {});
  const fone = dig(loja?.telefone).replace(/^55(?=\d{10,11}$)/, "");
  const cnpj = dig(loja?.cnpj) || dig(tenant.documento);
  const esc = de("escola", tenantId).dados;
  const r00: Valores = {
    2: cfg.inep_codigo, 3: "1", 6: tenant.nome, 7: end.cep, 8: end.cMun, 10: end.logradouro, 11: end.numero, 12: end.complemento, 13: end.bairro,
    14: fone.length >= 10 ? fone.slice(0, 2) : null, 15: fone.length >= 10 ? fone.slice(2) : null, 48: cnpj.length === 14 ? cnpj : null,
    ...doRegistro(esc, "00"), 4: ano.inicio, 5: ano.fim,
  };
  const entrada: EntradaCenso = { escola: { ref: { alvo: "escola", id: tenantId, nome: tenant.nome }, r00, r10: doRegistro(esc, "10") }, turmas: [], pessoas: [] };

  // ---- turmas (20): horário pelo turno, etapa pela série, componentes pelas disciplinas
  const turmas = await tx.selectFrom("esc_turma as t").leftJoin("esc_serie as s", "s.id", "t.serie_id").leftJoin("esc_curso as c", "c.id", "t.curso_id")
    .select(["t.id", "t.nome", "t.turno", "s.nome as serie", "c.nivel"]).where("t.tenant_id", "=", tenantId).where("t.ano_id", "=", ano.id).where("t.apagado_em", "is", null).orderBy("t.nome").execute();
  const tempos = await tx.selectFrom("esc_tempo").select(["turno", "inicio", "fim"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const horario = (turno: string) => {
    const t = tempos.filter((x) => x.turno === turno).sort((a, b) => a.inicio.localeCompare(b.inicio));
    return t.length ? `${t[0]!.inicio.slice(0, 5)}-${t.at(-1)!.fim.slice(0, 5)}` : null;
  };
  const ids = turmas.map((t) => t.id);
  const tds = ids.length
    ? await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").leftJoin("esc_professor as p", "p.id", "td.professor_id")
      .select(["td.turma_id", "d.nome as disciplina", "p.id as prof_id", "p.nome as prof_nome", "p.email as prof_email"]).where("td.tenant_id", "=", tenantId).where("td.turma_id", "in", ids).where("td.apagado_em", "is", null).execute()
    : [];
  for (const t of turmas) {
    const h = horario(t.turno);
    const dias: Valores = h ? { 8: h, 9: h, 10: h, 11: h, 12: h, ...(cfg.sabado ? { 13: h } : {}) } : {};
    const comp: Valores = {};
    for (const x of tds.filter((x) => x.turma_id === t.id)) comp[componenteCenso(x.disciplina)] = "1";
    entrada.turmas.push({
      ref: { alvo: "turma", id: t.id, nome: t.nome }, codigo: codigoCenso(t.id),
      r20: { 5: t.nome, 6: "1", ...dias, 14: "6", 21: "0", 22: "0", 24: etapaDaSerie(t.nivel, t.serie), 28: "1", 29: "0", 66: "0", ...comp, ...doRegistro(de("turma", t.id).dados, "20") },
    });
  }

  // ---- alunos (30 + 60): CPF, e-mail e endereço do cadastro; mãe/pai pelos responsáveis
  const mats = ids.length
    ? await tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").select(["m.aluno_id", "m.turma_id", "cl.nome", "cl.documento", "cl.email", "cl.endereco_json"])
      .where("m.tenant_id", "=", tenantId).where("m.turma_id", "in", ids).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null).orderBy("cl.nome").execute()
    : [];
  const alunosIds = [...new Set(mats.map((m) => m.aluno_id))];
  const pais = alunosIds.length
    ? await tx.selectFrom("esc_responsavel as r").innerJoin("cliente as cl", "cl.id", "r.responsavel_id").select(["r.aluno_id", "r.parentesco", "cl.nome"])
      .where("r.tenant_id", "=", tenantId).where("r.aluno_id", "in", alunosIds).where("r.ativo", "=", 1).where("r.apagado_em", "is", null).execute()
    : [];
  const porAluno = new Map<string, PessoaCenso>();
  for (const m of mats) {
    let p = porAluno.get(m.aluno_id);
    if (!p) {
      const g = de("aluno", m.aluno_id);
      const e = json<{ cep?: string; cMun?: string }>(m.endereco_json as string | null, {});
      const mae = pais.find((x) => x.aluno_id === m.aluno_id && x.parentesco === "mae")?.nome;
      const pai = pais.find((x) => x.aluno_id === m.aluno_id && x.parentesco === "pai")?.nome;
      const r30: Valores = { 5: dig(m.documento).length === 11 ? dig(m.documento) : null, 9: mae, 10: pai, 52: e.cep, 53: e.cMun, 110: m.email, ...doRegistro(g.dados, "30") };
      if (!r30["8"]) r30["8"] = r30["9"] || r30["10"] ? "1" : null;
      if (!r30["15"] && ["1", "2"].includes(String(r30["14"] ?? ""))) r30["15"] = "76";
      if (!r30["51"] && ["1", "2"].includes(String(r30["14"] ?? ""))) r30["51"] = "76";
      r30["6"] = m.nome;
      if (g.inep_id) r30["4"] = g.inep_id;
      p = { ref: { alvo: "aluno", id: m.aluno_id, nome: m.nome }, codigo: codigoCenso(m.aluno_id), r30, docencias: [], matriculas: [] };
      porAluno.set(m.aluno_id, p);
    }
    p.matriculas.push({ turma: codigoCenso(m.turma_id), v: { 21: "1", ...doRegistro(de("aluno", m.aluno_id).dados, "60") } });
  }

  // ---- professores (30 + 50) e gestor (40): áreas da docência pelas disciplinas que dá em cada turma
  const profs = await tx.selectFrom("esc_professor").select(["id", "nome", "email"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("ativo", "=", 1).execute();
  const pessoasProf: PessoaCenso[] = [];
  for (const pr of profs) {
    const g = de("professor", pr.id);
    const minhas = tds.filter((x) => x.prof_id === pr.id);
    const r40 = doRegistro(g.dados, "40");
    if (!minhas.length && !r40["5"]) continue;
    const r30: Valores = { 110: pr.email, ...doRegistro(g.dados, "30") };
    if (!r30["8"]) r30["8"] = r30["9"] || r30["10"] ? "1" : "0";
    if (!r30["15"] && ["1", "2"].includes(String(r30["14"] ?? ""))) r30["15"] = "76";
    r30["6"] = pr.nome;
    if (g.inep_id) r30["4"] = g.inep_id;
    const por = new Map<string, Set<string>>();
    for (const x of minhas) por.set(x.turma_id, (por.get(x.turma_id) ?? new Set()).add(areaDoComponente(componenteCenso(x.disciplina))));
    const d50 = doRegistro(g.dados, "50");
    pessoasProf.push({
      ref: { alvo: "professor", id: pr.id, nome: pr.nome }, codigo: codigoCenso(pr.id), r30, gestor: r40["5"] ? r40 : null, matriculas: [],
      docencias: [...por].map(([turma, areas]) => ({ turma: codigoCenso(turma), v: { 7: "1", ...Object.fromEntries([...areas].slice(0, 25).map((a, i) => [String(9 + i), a])), ...d50 } })),
    });
  }
  entrada.pessoas = [...pessoasProf, ...porAluno.values()];
  return { ano, entrada, de, cfg };
}

export function registrarEscolaEducacenso({ a, rota, corpo }: Contexto) {
  const TELA = { tela: "escola" } as const;

  rota("GET", "/v1/escola/educacenso", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const { ano, entrada, de, cfg } = await montar(tx, s.tenantId, c.req.query("ano_id") ?? null);
      const { linhas, problemas } = montarCenso(entrada);
      // valores atuais (do sistema + gravados) por cadastro, no formato "rr.n", e os campos que a regra manda deixar nulos
      const cadastros = new Map<string, { alvo: Alvo; id: string; nome: string; valores: Record<string, string>; inativos: string[]; inep_id: string | null; faltam: number }>();
      const juntar = (l: LinhaCenso) => {
        const k = `${l.ref.alvo}:${l.ref.id}`;
        const x = cadastros.get(k) ?? { alvo: l.ref.alvo, id: l.ref.id, nome: l.ref.nome, valores: {}, inativos: [], inep_id: l.ref.alvo === "escola" ? null : de(l.ref.alvo, l.ref.id).inep_id, faltam: 0 };
        l.campos.forEach((v, i) => v && i > 0 && !(`${l.tipo}.${i + 1}` in x.valores) && (x.valores[`${l.tipo}.${i + 1}`] = v));
        for (const n of l.inativos ?? []) x.inativos.push(`${l.tipo}.${n}`);
        cadastros.set(k, x);
      };
      linhas.forEach(juntar);
      for (const p of problemas) {
        const x = cadastros.get(`${p.alvo}:${p.id}`);
        if (x) x.faltam++;
      }
      return {
        leiaute: { ano: LEIAUTE_CENSO.ano, versao: LEIAUTE_CENSO.versao, situacao: LEIAUTE_CENSO.situacao },
        ano: { id: ano.id, nome: ano.nome },
        inep_codigo: cfg.inep_codigo,
        problemas: problemas.map(({ grupo, ...p }) => ({ ...p, chave: p.campo ? `${p.registro}.${p.campo}` : null, ...(grupo ? { grupo: grupo.map((n) => `${p.registro}.${n}`) } : {}) })),
        resumo: `${problemas.length} pendência(s) em ${new Set(problemas.map((p) => `${p.alvo}:${p.id}`)).size} cadastro(s)`,
        pessoas: [...cadastros.values()],
        // todos os professores ativos, para escolher o(a) gestor(a) mesmo quem não dá aula
        professores: (await tx.selectFrom("esc_professor").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("ativo", "=", 1).orderBy("nome").execute())
          .map((p) => ({ ...p, cargo: de("professor", p.id).dados["40.5"] ?? null })),
        campos: { escola: camposDoAlvo("escola"), turma: camposDoAlvo("turma"), aluno: camposDoAlvo("aluno"), professor: camposDoAlvo("professor") },
      };
    }));
  });

  rota("PUT", "/v1/escola/educacenso/:alvo/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const alvo = z.enum(["escola", "aluno", "professor", "turma"]).parse(c.req.param("alvo"));
    const id = alvo === "escola" ? s.tenantId : z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, z.record(z.string().max(40), z.string().max(120).nullable()));
    const permitidos = new Set(REGISTROS[alvo]);
    const novos: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(e)) {
      const chave = /^\d{2}\.\d{1,3}$/.test(k) ? k : CHAVES_ANTIGAS_CENSO[k];
      if (!chave || !permitidos.has(chave.slice(0, 2))) throw new ErroApi(422, k, `O campo ${k} não é deste cadastro.`);
      // chave antiga (ex.: escolaridade 3/4) passa pela mesma conversão do que já estava gravado
      novos[chave] = v == null || v === "" ? null : chave === k ? v : (dadosCenso({ [k]: v })[chave] ?? v);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("esc_censo").select(["id", "dados"]).where("tenant_id", "=", s.tenantId).where("alvo", "=", alvo).where("alvo_id", "=", id).executeTakeFirst();
      const dados: Record<string, string | null> = { ...dadosCenso(json<Record<string, string>>(ja?.dados, {})) };
      Object.assign(dados, novos);
      for (const k of Object.keys(dados)) if (dados[k] === null || dados[k] === "") delete dados[k];
      if (ja) await tx.updateTable("esc_censo").set({ dados: JSON.stringify(dados), apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("esc_censo").values({ id: uuidv7(), tenant_id: s.tenantId, alvo, alvo_id: id, dados: JSON.stringify(dados), inep_id: null, ...a.controle() }).execute();
    });
    return c.json({ ok: true });
  });

  /** Arquivo de migração (Educacenso > 1ª Etapa > Migração > Importação): ISO-8859-1, nome até 20 caracteres. */
  rota("GET", "/v1/escola/educacenso/arquivo", TELA, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { ano, entrada } = await montar(tx, s.tenantId, c.req.query("ano_id") ?? null);
      const { linhas, problemas } = montarCenso(entrada);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "educacenso_arquivo", entidade: "esc_ano", entidadeId: ano.id, depois: { linhas: linhas.length, pendencias: problemas.length } });
      return { texto: gerarArquivoCenso(linhas), problemas: problemas.length };
    });
    return c.body(latin1(r.texto) as Uint8Array<ArrayBuffer>, 200, { "content-type": "text/plain; charset=iso-8859-1", "content-disposition": `attachment; filename="educacenso_${LEIAUTE_CENSO.ano}.txt"`, "x-pendencias": String(r.problemas) });
  });

  /** Arquivo de identificação (Migração > Identificação): alunos e profissionais que ainda não têm ID do Inep. */
  rota("GET", "/v1/escola/educacenso/identificacao", TELA, async (c) => {
    const s = c.get("sessao");
    const texto = await a.emTenant(s.tenantId, async (tx) => {
      const { entrada } = await montar(tx, s.tenantId, c.req.query("ano_id") ?? null);
      const sem = entrada.pessoas.filter((p) => !p.r30["4"]);
      return gerarIdentificacao(sem.map((p) => ({ codigo: p.codigo, cpf: p.r30["5"], certidao: p.r30["50"], nome: String(p.r30["6"] ?? ""), nascimento: p.r30["7"], filiacao1: p.r30["9"], filiacao2: p.r30["10"], municipio_nascimento: p.r30["16"] })));
    });
    return c.body(latin1(texto) as Uint8Array<ArrayBuffer>, 200, { "content-type": "text/plain; charset=iso-8859-1", "content-disposition": `attachment; filename="identificacao_${LEIAUTE_CENSO.ano}.txt"` });
  });

  /** Arquivo que o Educacenso devolve (retorno da identificação ou exportação): guarda o ID do Inep de cada turma e pessoa. */
  rota("POST", "/v1/escola/educacenso/retorno", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ texto: z.string().min(5).max(5_000_000) }));
    const ret = lerRetornoCenso(e.texto);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      // casa o código com qualquer turma, aluno (com matrícula) ou professor da escola, de qualquer ano
      const porCodigo = new Map<string, { alvo: Alvo; id: string }>();
      for (const t of await tx.selectFrom("esc_turma").select("id").where("tenant_id", "=", s.tenantId).execute()) porCodigo.set(`20:${codigoCenso(t.id)}`, { alvo: "turma", id: t.id });
      for (const m of await tx.selectFrom("esc_matricula").select("aluno_id").where("tenant_id", "=", s.tenantId).execute()) porCodigo.set(`30:${codigoCenso(m.aluno_id)}`, { alvo: "aluno", id: m.aluno_id });
      for (const p of await tx.selectFrom("esc_professor").select("id").where("tenant_id", "=", s.tenantId).execute()) porCodigo.set(`30:${codigoCenso(p.id)}`, { alvo: "professor", id: p.id });
      let gravados = 0;
      const sem: string[] = [];
      for (const x of ret) {
        const ref = porCodigo.get(`${x.tipo}:${x.codigo}`);
        if (!ref) {
          sem.push(x.codigo);
          continue;
        }
        const ja = await tx.selectFrom("esc_censo").select("id").where("tenant_id", "=", s.tenantId).where("alvo", "=", ref.alvo).where("alvo_id", "=", ref.id).executeTakeFirst();
        if (ja) await tx.updateTable("esc_censo").set({ inep_id: x.inep_id, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
        else await tx.insertInto("esc_censo").values({ id: uuidv7(), tenant_id: s.tenantId, alvo: ref.alvo, alvo_id: ref.id, dados: "{}", inep_id: x.inep_id, ...a.controle() }).execute();
        gravados++;
      }
      return { lidos: ret.length, gravados, sem_correspondencia: sem };
    });
    return c.json(r);
  });
}
