/**
 * E-mail automático para o cliente da loja, pela conta comercial@rangeltech.net (SMTP da Hostinger).
 * Só sai quando o cliente tem e-mail no cadastro. Nunca trava a operação: falhou, registra e segue.
 * Assunto e texto levam o nome da LOJA (quem vende), com o Gesthor só no rodapé.
 */
import nodemailer from "nodemailer";

export interface Mensagem {
  para: string;
  assunto: string;
  /** Nome da loja que aparece como remetente ("Padaria do Zé via Gesthor"). */
  loja: string;
  titulo: string;
  linhas: string[];
  botao?: { texto: string; url: string } | null;
  /** Arquivos anexos (XML e DANFE da nota, PDF do orçamento/pedido). */
  anexos?: { nome: string; conteudo: string | Uint8Array; tipo: string }[];
}

export interface Correio {
  enviar(m: Mensagem): Promise<void>;
}

export interface OpcoesSmtp {
  host: string;
  porta: number;
  usuario: string;
  senha: string;
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const emailValido = (e: string | null | undefined): e is string => !!e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

/** HTML do e-mail: cartão branco, título, linhas e um botão grande (funciona no celular). */
export function montarHtml(m: Mensagem): string {
  const botao = m.botao
    ? `<p style="margin:28px 0 8px"><a href="${esc(m.botao.url)}" style="display:inline-block;background:#18181b;color:#fff;text-decoration:none;font-weight:600;padding:14px 28px;border-radius:12px">${esc(m.botao.texto)}</a></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#18181b">
<div style="max-width:560px;margin:0 auto;padding:32px 16px">
<div style="background:#fff;border-radius:20px;padding:32px">
<div style="font-size:14px;color:#71717a">${esc(m.loja)}</div>
<h1 style="font-size:22px;margin:8px 0 16px">${esc(m.titulo)}</h1>
${m.linhas.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 8px">${esc(l)}</p>`).join("")}
${botao}
</div>
<p style="font-size:12px;color:#a1a1aa;text-align:center;margin-top:16px">Mensagem automática enviada pelo Gesthor em nome de ${esc(m.loja)}. Não responda este e-mail; fale direto com a loja.</p>
</div></body></html>`;
}

export function montarTexto(m: Mensagem): string {
  return [m.loja, "", m.titulo, "", ...m.linhas, ...(m.botao ? ["", `${m.botao.texto}: ${m.botao.url}`] : [])].join("\n");
}

export function correioSmtp(o: OpcoesSmtp): Correio {
  const t = nodemailer.createTransport({ host: o.host, port: o.porta, secure: o.porta === 465, auth: { user: o.usuario, pass: o.senha } });
  return {
    async enviar(m) {
      await t.sendMail({
        from: { name: `${m.loja.slice(0, 60)} via Gesthor`, address: o.usuario },
        to: m.para,
        subject: m.assunto,
        text: montarTexto(m),
        html: montarHtml(m),
        ...(m.anexos?.length ? { attachments: m.anexos.map((x) => ({ filename: x.nome, content: typeof x.conteudo === "string" ? x.conteudo : Buffer.from(x.conteudo), contentType: x.tipo })) } : {}),
      });
    },
  };
}

/** Dispara sem esperar e sem derrubar quem chamou. */
export function enviarEmSegundoPlano(c: Correio | null, m: Mensagem, aoFalhar?: (e: unknown) => void) {
  if (!c || !emailValido(m.para)) return;
  void c.enviar(m).catch((e) => (aoFalhar ? aoFalhar(e) : console.error("email:", e instanceof Error ? e.message : e)));
}
