import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileCheck2, KeyRound, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { api, baixarGet, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Selo } from "../ui/base";

/**
 * Diploma digital (spec 91 §9.7): dados do MEC da faculdade e do curso, a documentação acadêmica de cada formando,
 * a assinatura dos dirigentes com o certificado A3 deste computador (só no app instalado) e o fechamento com o e-CNPJ.
 */

interface Config { ies: Record<string, unknown>; cursos: { id: string; nome: string; mec: Record<string, unknown> }[]; tem_certificado: boolean }
interface Diploma { id: string; aluno: string; curso: string; estado: string; assinantes: string[]; codigo_validacao: string | null }
interface Mat { aluno_id: string; aluno: string; turma_id: string }
interface CertLocal { thumbprint: string; titular: string; emissor: string; valido_ate: string; pem: string }

const msg = (e: unknown) => (e instanceof ErroApi ? e.message : e instanceof Error ? e.message : e ? "Algo deu errado." : null);
const ESTADO: Record<string, string> = { rascunho: "gerado", assinando: "dirigentes assinando", assinado: "fechado pela faculdade", enviado: "enviado à registradora", registrado: "registrado" };
const ATOS = ["Portaria", "Resolução", "Decreto", "Parecer", "Deliberação", "Ato Próprio"];
const sel = "h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px]";
const paraB64 = (f: File) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.readAsDataURL(f); });

function Endereco({ v, on }: { v: Record<string, string>; on: (x: Record<string, string>) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {[["logradouro", "Logradouro"], ["numero", "Número"], ["bairro", "Bairro"], ["codigo_municipio", "Município (IBGE)"], ["municipio", "Município"], ["uf", "UF"], ["cep", "CEP"]].map(([k, r]) => <Campo key={k} rotulo={r!} value={v[k!] ?? ""} onChange={(e) => on({ ...v, [k!]: e.target.value })} />)}
    </div>
  );
}
function AtoCampos({ rotulo, v, on }: { rotulo: string; v: Record<string, string>; on: (x: Record<string, string>) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="grid gap-1 text-sm font-medium">{rotulo}<select className={sel} value={v.tipo ?? "Portaria"} onChange={(e) => on({ ...v, tipo: e.target.value })}>{ATOS.map((a) => <option key={a}>{a}</option>)}</select></label>
      <Campo rotulo="Número" value={v.numero ?? ""} onChange={(e) => on({ ...v, numero: e.target.value })} />
      <Campo rotulo="Data" type="date" value={v.data ?? ""} onChange={(e) => on({ ...v, data: e.target.value })} />
    </div>
  );
}

export function DiplomaTela() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["escola", "diploma", "config"], queryFn: () => api<Config>("GET", "/v1/escola/diploma/config") });
  const diplomas = useQuery({ queryKey: ["escola", "diplomas"], queryFn: () => api<Diploma[]>("GET", "/v1/escola/diplomas") });
  const recarregar = () => void qc.invalidateQueries({ queryKey: ["escola"] });
  if (!cfg.data) return <Cartao className="text-zinc-500">Carregando…</Cartao>;
  if (!cfg.data.cursos.length) return <Cartao className="text-[15px] text-zinc-600">O diploma digital é para curso superior. Cadastre o curso com o nível "superior" em Cadastros.</Cartao>;
  return (
    <div className="grid gap-6">
      <Cartao className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 size-5 text-zinc-500" aria-hidden />
        <p className="text-[15px] text-zinc-700">A faculdade gera a documentação acadêmica no padrão do MEC (v1.05), os dirigentes assinam com o certificado A3 deles e a faculdade fecha com o e-CNPJ. O arquivo vai para a universidade registradora, que devolve o código de validação.</p>
      </Cartao>
      <DadosIes inicial={cfg.data.ies} aoSalvar={recarregar} />
      {cfg.data.cursos.map((c) => <DadosCurso key={c.id} curso={c} aoSalvar={recarregar} />)}
      <NovoDiploma cursos={cfg.data.cursos} aoGerar={recarregar} />
      <Cartao>
        <p className="mb-3 text-[15px] font-semibold">Diplomas</p>
        {!cfg.data.tem_certificado && <Aviso tipo="info">Para fechar, cadastre o e-CNPJ A1 da faculdade em Fiscal.</Aviso>}
        {diplomas.data?.map((d) => <LinhaDiploma key={d.id} d={d} aoMudar={recarregar} />)}
        {diplomas.data && !diplomas.data.length && <p className="text-sm text-zinc-500">Nenhum diploma gerado ainda.</p>}
      </Cartao>
    </div>
  );
}

function DadosIes({ inicial, aoSalvar }: { inicial: Record<string, unknown>; aoSalvar: () => void }) {
  const [v, setV] = useState({ nome: String(inicial.nome ?? ""), codigo_mec: String(inicial.codigo_mec ?? ""), cnpj: String(inicial.cnpj ?? "") });
  const [end, setEnd] = useState<Record<string, string>>((inicial.endereco as Record<string, string>) ?? {});
  const [cred, setCred] = useState<Record<string, string>>((inicial.credenciamento as Record<string, string>) ?? { tipo: "Portaria" });
  const salvar = useMutation({ mutationFn: () => api("PUT", "/v1/escola/diploma/ies", { nome: v.nome, codigo_mec: Number(v.codigo_mec), cnpj: v.cnpj, endereco: end, credenciamento: cred }), onSuccess: aoSalvar });
  return (
    <Cartao>
      <p className="mb-3 text-[15px] font-semibold">A faculdade no MEC</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Campo rotulo="Nome da IES" value={v.nome} onChange={(e) => setV({ ...v, nome: e.target.value })} />
        <Campo rotulo="Código MEC da IES" inputMode="numeric" value={v.codigo_mec} onChange={(e) => setV({ ...v, codigo_mec: e.target.value })} />
        <Campo rotulo="CNPJ" value={v.cnpj} onChange={(e) => setV({ ...v, cnpj: e.target.value })} />
      </div>
      <div className="mt-3"><Endereco v={end} on={setEnd} /></div>
      <div className="mt-3"><AtoCampos rotulo="Credenciamento" v={cred} on={setCred} /></div>
      {salvar.error && <Aviso>{msg(salvar.error)}</Aviso>}
      {salvar.isSuccess && <Aviso tipo="ok">Salvo.</Aviso>}
      <Botao className="mt-3" onClick={() => salvar.mutate()}>Salvar a faculdade</Botao>
    </Cartao>
  );
}

function DadosCurso({ curso, aoSalvar }: { curso: Config["cursos"][number]; aoSalvar: () => void }) {
  const m = curso.mec as Record<string, unknown>;
  const [v, setV] = useState({ codigo_emec: String(m.codigo_emec ?? ""), modalidade: String(m.modalidade ?? "Presencial"), titulo: String(m.titulo ?? "Bacharel"), grau: String(m.grau ?? "Bacharelado"), codigo_curriculo: String(m.codigo_curriculo ?? ""), carga_horaria: String(m.carga_horaria ?? "") });
  const [end, setEnd] = useState<Record<string, string>>((m.endereco as Record<string, string>) ?? {});
  const [aut, setAut] = useState<Record<string, string>>((m.autorizacao as Record<string, string>) ?? { tipo: "Portaria" });
  const [rec, setRec] = useState<Record<string, string>>((m.reconhecimento as Record<string, string>) ?? { tipo: "Portaria" });
  const salvar = useMutation({ mutationFn: () => api("PUT", `/v1/escola/diploma/curso/${curso.id}`, { ...v, codigo_emec: Number(v.codigo_emec), carga_horaria: Number(v.carga_horaria), endereco: end, autorizacao: aut, reconhecimento: rec }), onSuccess: aoSalvar });
  return (
    <Cartao>
      <p className="mb-3 text-[15px] font-semibold">{curso.nome} no e-MEC</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Campo rotulo="Código do curso no e-MEC" inputMode="numeric" value={v.codigo_emec} onChange={(e) => setV({ ...v, codigo_emec: e.target.value })} />
        <label className="grid gap-1 text-sm font-medium">Modalidade<select className={sel} value={v.modalidade} onChange={(e) => setV({ ...v, modalidade: e.target.value })}><option>Presencial</option><option>EAD</option></select></label>
        <label className="grid gap-1 text-sm font-medium">Título<select className={sel} value={v.titulo} onChange={(e) => setV({ ...v, titulo: e.target.value })}>{["Bacharel", "Licenciado", "Tecnólogo", "Médico"].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Grau<select className={sel} value={v.grau} onChange={(e) => setV({ ...v, grau: e.target.value })}>{["Bacharelado", "Licenciatura", "Tecnólogo", "Curso sequencial"].map((x) => <option key={x}>{x}</option>)}</select></label>
        <Campo rotulo="Código do currículo" value={v.codigo_curriculo} onChange={(e) => setV({ ...v, codigo_curriculo: e.target.value })} />
        <Campo rotulo="Carga horária do curso (h)" inputMode="numeric" value={v.carga_horaria} onChange={(e) => setV({ ...v, carga_horaria: e.target.value })} />
      </div>
      <div className="mt-3"><Endereco v={end} on={setEnd} /></div>
      <div className="mt-3 grid gap-3"><AtoCampos rotulo="Autorização" v={aut} on={setAut} /><AtoCampos rotulo="Reconhecimento" v={rec} on={setRec} /></div>
      {salvar.error && <Aviso>{msg(salvar.error)}</Aviso>}
      {salvar.isSuccess && <Aviso tipo="ok">Salvo.</Aviso>}
      <Botao className="mt-3" onClick={() => salvar.mutate()}>Salvar o curso</Botao>
    </Cartao>
  );
}

function NovoDiploma({ cursos, aoGerar }: { cursos: Config["cursos"]; aoGerar: () => void }) {
  const mats = useQuery({ queryKey: ["escola", "matriculas", "todas"], queryFn: () => api<Mat[]>("GET", "/v1/escola/matriculas") });
  const [f, setF] = useState({ aluno_id: "", curso_id: cursos[0]?.id ?? "", rg: "", rg_uf: "GO", nat_codigo: "", nat_municipio: "", nat_uf: "GO", conclusao: "", colacao: "", expedicao: "", ingresso: "", forma: "Enem" });
  const [pdf, setPdf] = useState<string | null>(null);
  const alunos = [...new Map((mats.data ?? []).map((m) => [m.aluno_id, m])).values()];
  const gerar = useMutation({
    mutationFn: () => api("POST", "/v1/escola/diplomas", { aluno_id: f.aluno_id, curso_id: f.curso_id, rg: { numero: f.rg, uf: f.rg_uf }, naturalidade: { codigo_municipio: f.nat_codigo, municipio: f.nat_municipio, uf: f.nat_uf }, conclusao: { data_conclusao: f.conclusao, data_colacao: f.colacao, data_expedicao: f.expedicao }, ingresso: { data: f.ingresso, forma: f.forma }, enade: [], documentos: pdf ? [{ tipo: "DocumentoIdentidadeDoAluno", pdf_base64: pdf }] : [] }),
    onSuccess: aoGerar,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Cartao>
      <p className="mb-1 text-[15px] font-semibold">Gerar a documentação de um formando</p>
      <p className="mb-3 text-sm text-zinc-500">Nascimento, sexo e filiação vêm do Educacenso; o histórico vem das notas do sistema.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">Formando<select aria-label="Formando" className={sel} value={f.aluno_id} onChange={set("aluno_id")}><option value="">Escolha</option>{alunos.map((m) => <option key={m.aluno_id} value={m.aluno_id}>{m.aluno}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Curso<select aria-label="Curso do diploma" className={sel} value={f.curso_id} onChange={set("curso_id")}>{cursos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
        <Campo rotulo="RG" value={f.rg} onChange={set("rg")} />
        <Campo rotulo="UF do RG" value={f.rg_uf} onChange={set("rg_uf")} />
        <Campo rotulo="Naturalidade (IBGE)" value={f.nat_codigo} onChange={set("nat_codigo")} />
        <Campo rotulo="Município de nascimento" value={f.nat_municipio} onChange={set("nat_municipio")} />
        <Campo rotulo="Conclusão" type="date" value={f.conclusao} onChange={set("conclusao")} />
        <Campo rotulo="Colação de grau" type="date" value={f.colacao} onChange={set("colacao")} />
        <Campo rotulo="Expedição" type="date" value={f.expedicao} onChange={set("expedicao")} />
        <Campo rotulo="Ingresso" type="date" value={f.ingresso} onChange={set("ingresso")} />
        <label className="grid gap-1 text-sm font-medium">Forma de ingresso<select className={sel} value={f.forma} onChange={set("forma")}>{["Enem", "Vestibular", "Avaliação Seriada", "Seleção Simplificada", "Transferência Ex Officio", "Decisão judicial"].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Documento de identidade (PDF)<input type="file" accept="application/pdf" data-rg-pdf onChange={async (e) => e.target.files?.[0] && setPdf(await paraB64(e.target.files[0]))} /></label>
      </div>
      {gerar.error && <Aviso>{msg(gerar.error)}</Aviso>}
      <Botao className="mt-3" disabled={!f.aluno_id || gerar.isPending} onClick={() => gerar.mutate()}><FileCheck2 className="size-4" aria-hidden /> Gerar documentação</Botao>
    </Cartao>
  );
}

function LinhaDiploma({ d, aoMudar }: { d: Diploma; aoMudar: () => void }) {
  const [certs, setCerts] = useState<CertLocal[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const local = (m: string, c: string, b?: unknown) => fetch(c, { method: m, headers: { "content-type": "application/json", "x-caixai-app": "1" }, ...(b ? { body: JSON.stringify(b) } : {}) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j as { mensagem?: string }).mensagem ?? "Abra no app instalado do Gesthor, no computador com o certificado."); return j; });
  const listar = () => {
    setErro(null);
    local("GET", "/local/certificados").then((x) => setCerts(x as CertLocal[])).catch(() => setErro("Assinar com o certificado A3 é pelo app instalado do Gesthor, no computador onde o token está."));
  };
  const assinarCom = async (c: CertLocal) => {
    setOcupado(true);
    setErro(null);
    try {
      const p = await api<{ assinar_base64: string }>("POST", `/v1/escola/diplomas/${d.id}/preparar`, { cert_pem: c.pem });
      const r = (await local("POST", "/local/assinar", { thumbprint: c.thumbprint, dados_base64: p.assinar_base64 })) as { assinatura_base64: string };
      await api("POST", `/v1/escola/diplomas/${d.id}/concluir`, { assinatura_base64: r.assinatura_base64 });
      setCerts(null);
      aoMudar();
    } catch (e) {
      setErro(msg(e));
    } finally {
      setOcupado(false);
    }
  };
  const fechar = useMutation({ mutationFn: () => api("POST", `/v1/escola/diplomas/${d.id}/fechar`), onSuccess: aoMudar, onError: (e) => setErro(msg(e)) });
  const baixar = async () => {
    const b = await baixarGet(`/v1/escola/diplomas/${d.id}/xml`);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `documentacao-academica-${d.aluno.replace(/\s+/g, "-")}.xml`;
    a.click();
  };
  const aberto = d.estado === "rascunho" || d.estado === "assinando";
  return (
    <div className="border-t border-zinc-100 py-3" data-diploma={d.aluno}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[15px]"><b>{d.aluno}</b> <span className="text-sm text-zinc-500">· {d.curso}</span></span>
        <Selo tom={d.estado === "assinado" || d.estado === "registrado" ? "marca" : "neutro"}>{ESTADO[d.estado] ?? d.estado}</Selo>
      </div>
      {d.assinantes.length > 0 && <p className="mt-1 text-sm text-zinc-500">Assinado por: {d.assinantes.join(" · ")}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {aberto && <Botao variante="secundario" disabled={ocupado} onClick={listar}><KeyRound className="size-4" aria-hidden /> Assinar com o certificado deste computador</Botao>}
        {aberto && <Botao variante="secundario" disabled={!d.assinantes.length || fechar.isPending} onClick={() => fechar.mutate()}><ShieldCheck className="size-4" aria-hidden /> Fechar com o e-CNPJ da faculdade</Botao>}
        <Botao variante="secundario" onClick={() => void baixar()}><Download className="size-4" aria-hidden /> Baixar XML</Botao>
      </div>
      {certs && (
        <div className="mt-2 grid gap-1 rounded-xl bg-zinc-50 p-3" data-certificados-locais>
          {certs.map((c) => <button key={c.thumbprint} type="button" disabled={ocupado} className="flex justify-between rounded-lg bg-white p-2 text-left text-sm hover:bg-zinc-100" onClick={() => void assinarCom(c)}><span>{c.titular}</span><span className="text-zinc-500">{c.emissor} · até {c.valido_ate}</span></button>)}
          {!certs.length && <p className="text-sm text-zinc-500">Nenhum certificado com chave neste computador. Conecte o token e tente de novo.</p>}
        </div>
      )}
      {erro && <Aviso>{erro}</Aviso>}
    </div>
  );
}
