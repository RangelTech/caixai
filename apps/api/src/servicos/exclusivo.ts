/**
 * Servidor exclusivo (spec 74): o cliente compra "plano + servidor exclusivo" na Cakto e a nuvem do Caixaí cria uma VPS
 * só dele na Contabo, instala Postgres + Caixaí + HTTPS e manda o link para ele criar a empresa. Mesmo molde das VMs
 * do Segundo Cérebro (qwen-abliterated-api/access/app/vms.py).
 *
 * Travas (a automação NUNCA pode derrubar a infraestrutura própria):
 *  - só cria, liga, desliga ou consulta instâncias cujo nome começa com `cx-vm-`;
 *  - a VPS de produção e as VMs de outros produtos são recusadas antes de qualquer chamada que altere algo;
 *  - criar custa dinheiro: só acontece com pagamento confirmado e CAIXAI_EXCLUSIVO_AUTO=1.
 *
 * O servidor do cliente usa uma chave de instalação (só o sha256 fica aqui) para baixar a imagem do Caixaí desta nuvem
 * (o repositório é privado; a VPS guarda a imagem de cada versão em /opt/platform/data/artifacts) e para avisar que
 * ficou pronto. Atualiza sozinho de madrugada (timer caixai-atualizar).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { PlanoId } from "@caixai/core";

export const PREFIXO_VM = "cx-vm-";
/** VPS de produção (66.94.101.153): nunca tocar. */
const PROTEGIDAS = new Set(["203468840"]);
const AUTH_URL = "https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token";
const API = "https://api.contabo.com/v1/compute";
export const IMAGEM_UBUNTU_2404 = "d64d5c6c-9dda-4e38-8174-0ee282474d8a";

export interface CredenciaisContabo {
  client_id: string;
  client_secret: string;
  api_user: string;
  api_password: string;
}

export interface OpcoesExclusivo {
  contabo: CredenciaisContabo | null;
  /** Cria a máquina sozinha quando o pagamento entra (senão fica "pago" esperando). */
  auto: boolean;
  /** Produto da Contabo por plano (padrão V153 = Cloud VPS 4, 4 vCPU / 8 GB, sem taxa de instalação). */
  produto: Partial<Record<PlanoId, string>>;
  regiao: string;
  /** Id (na Contabo) da chave SSH de suporte injetada nas máquinas novas. */
  chaveSsh: number | null;
  /** Endereço desta nuvem (o servidor do cliente baixa o instalador e a imagem daqui). */
  urlPublica: string;
  /** Pasta com caixai-vX.Y.Z.tar.gz (imagem de cada versão). */
  artefatos: string | null;
  /** E-mail que recebe o aviso de cada máquina criada (custo). */
  avisoDono: string | null;
  fetch?: typeof fetch;
}

export class ErroContabo extends Error {}

export const sha256 = (t: string) => createHash("sha256").update(t).digest("hex");
export const novoToken = () => randomBytes(32).toString("hex");

/** Endereço público do servidor sem depender de DNS próprio: 1-2-3-4.sslip.io resolve para 1.2.3.4 (HTTPS pelo Caddy). */
export const enderecoDoIp = (ip: string) => `https://${ip.replace(/\./g, "-")}.sslip.io`;

/** Versão mais nova da imagem guardada (compara número, não texto: v0.1.92 > v0.1.9). */
export function imagemMaisNova(pasta: string | null): { versao: string; arquivo: string } | null {
  if (!pasta || !existsSync(pasta)) return null;
  const vs = readdirSync(pasta)
    .map((f) => /^caixai-v(\d+)\.(\d+)\.(\d+)\.tar\.gz$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ n: [Number(m[1]), Number(m[2]), Number(m[3])], arquivo: m[0] }))
    .sort((a, b) => b.n[0]! - a.n[0]! || b.n[1]! - a.n[1]! || b.n[2]! - a.n[2]!);
  const v = vs[0];
  return v ? { versao: `v${v.n.join(".")}`, arquivo: join(pasta, v.arquivo) } : null;
}

export interface InstanciaContabo {
  instanceId: number | string;
  displayName?: string;
  status?: string;
  errorMessage?: string | null;
  ipConfig?: { v4?: { ip?: string } };
}

export class Contabo {
  private tok: { t: string; ate: number } | null = null;
  constructor(
    private creds: CredenciaisContabo,
    private f: typeof fetch = fetch,
  ) {}

  private async token() {
    if (this.tok && this.tok.ate > Date.now() + 30_000) return this.tok.t;
    const r = await this.f(AUTH_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.creds.client_id, client_secret: this.creds.client_secret, username: this.creds.api_user, password: this.creds.api_password, grant_type: "password" }).toString(),
    });
    if (r.status !== 200) throw new ErroContabo(`A Contabo recusou o login da API (HTTP ${r.status}).`);
    const j = (await r.json()) as { access_token: string; expires_in?: number };
    this.tok = { t: j.access_token, ate: Date.now() + (j.expires_in ?? 300) * 1000 };
    return j.access_token;
  }

  private async req<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const r = await this.f(API + caminho, {
      method: metodo,
      headers: { authorization: `Bearer ${await this.token()}`, "x-request-id": randomBytes(16).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"), ...(corpo ? { "content-type": "application/json" } : {}) },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
    const texto = await r.text();
    if (r.status >= 300) throw new ErroContabo(`Contabo ${metodo} ${caminho}: HTTP ${r.status} ${texto.slice(0, 200)}`);
    return (texto ? JSON.parse(texto) : {}) as T;
  }

  async obter(id: string): Promise<InstanciaContabo> {
    const d = (await this.req<{ data?: InstanciaContabo[] }>("GET", `/instances/${encodeURIComponent(id)}`)).data ?? [];
    if (!d[0]) throw new ErroContabo(`Instância ${id} não encontrada.`);
    return d[0];
  }

  /** Trava: só mexe em máquina do Caixaí exclusivo, nunca na VPS de produção nem nas de outros produtos. */
  private async nossa(id: string) {
    if (PROTEGIDAS.has(String(id))) throw new ErroContabo("Instância protegida: a automação não pode alterar a VPS de produção.");
    const i = await this.obter(id);
    if (!String(i.displayName ?? "").startsWith(PREFIXO_VM)) throw new ErroContabo(`A instância ${id} não é de um servidor exclusivo do Caixaí.`);
    return i;
  }

  async criar(d: { nome: string; produto: string; regiao: string; userData: string; chaveSsh: number | null }): Promise<InstanciaContabo> {
    if (!d.nome.startsWith(PREFIXO_VM)) throw new ErroContabo(`O nome da máquina precisa começar com ${PREFIXO_VM}.`);
    const corpo = { imageId: IMAGEM_UBUNTU_2404, productId: d.produto, region: d.regiao, displayName: d.nome, userData: d.userData, period: 1, defaultUser: "root", ...(d.chaveSsh ? { sshKeys: [d.chaveSsh] } : {}) };
    const j = await this.req<{ data?: InstanciaContabo[] }>("POST", "/instances", corpo);
    const i = j.data?.[0];
    if (!i?.instanceId) throw new ErroContabo("A Contabo não devolveu o id da máquina criada.");
    return i;
  }

  async acao(id: string, acao: "start" | "shutdown") {
    await this.nossa(id);
    await this.req("POST", `/instances/${encodeURIComponent(id)}/actions/${acao}`);
  }
}

/** cloud-init da máquina nova: baixa o instalador desta nuvem com a chave de instalação e roda. */
export function userData(urlPublica: string, token: string): string {
  const url = `${urlPublica.replace(/\/$/, "")}/v1/exclusivo/instalador?t=${token}`;
  return ["#cloud-config", "runcmd:", `  - [ bash, -c, "curl -fsSL --retry 10 --retry-delay 15 '${url}' -o /root/instalar-caixai.sh && bash /root/instalar-caixai.sh > /var/log/caixai-instalar.log 2>&1" ]`, ""].join("\n");
}

/**
 * Instalador do servidor exclusivo (bash). Postgres 16 + Caixaí + Caddy (HTTPS automático no endereço sslip.io do IP).
 * Idempotente: rodar de novo não apaga dados nem troca segredos. Deixa o timer de atualização diária.
 */
export function scriptInstalador(urlPublica: string, token: string): string {
  const linhas = [
    "#!/bin/bash",
    "# Caixai - servidor exclusivo (spec 74). Gerado pela nuvem do Caixai; roda pelo cloud-init da Contabo.",
    "set -euo pipefail",
    `CENTRAL='${urlPublica.replace(/\/$/, "").replace(/'/g, "")}'`,
    `TOKEN='${token.replace(/[^0-9a-f]/gi, "")}'`,
    "export DEBIAN_FRONTEND=noninteractive",
    "umask 077",
    "mkdir -p /opt/caixai/pg /opt/caixai/caddy",
    "cd /opt/caixai",
    'printf "%s" "$TOKEN" > token',
    'printf "%s" "$CENTRAL" > central',
    "if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then",
    "  apt-get update -q",
    "  apt-get install -y -q docker.io docker-compose-v2 curl openssl",
    "fi",
    "systemctl enable --now docker",
    "IP=$(ip -4 route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i==\"src\"){print $(i+1); exit}}')",
    'HOST="$(echo "$IP" | tr . -).sslip.io"',
    'printf "%s" "https://$HOST" > endereco',
    "if [ ! -f caixai.env ]; then",
    "  PGS=$(openssl rand -hex 24)",
    "  {",
    '    echo "POSTGRES_USER=caixai"',
    '    echo "POSTGRES_DB=caixai"',
    '    echo "POSTGRES_PASSWORD=$PGS"',
    '    echo "PG_URL=postgres://caixai:$PGS@db:5432/caixai"',
    '    echo "CAIXAI_CHAVE_FISCAL=$(openssl rand -hex 32)"',
    '    echo "CAIXAI_URL_PUBLICA=https://$HOST"',
    '    echo "CAIXAI_EXCLUSIVO_CENTRAL=$CENTRAL"',
    "  } > caixai.env",
    "fi",
    'printf "%s {\\n\\treverse_proxy web:8080\\n}\\n" "$HOST" > Caddyfile',
    "cat > compose.yml <<'YML'",
    "name: caixai",
    "services:",
    "  db:",
    "    image: postgres:16-alpine",
    "    restart: unless-stopped",
    "    env_file: [caixai.env]",
    "    volumes: [./pg:/var/lib/postgresql/data]",
    "    healthcheck: { test: [\"CMD-SHELL\", \"pg_isready -U caixai -d caixai\"], interval: 5s, timeout: 5s, retries: 30 }",
    "  web:",
    "    image: caixai:atual",
    "    restart: unless-stopped",
    "    env_file: [caixai.env]",
    "    environment: { CAIXAI_PORTA: \"8080\" }",
    "    depends_on: { db: { condition: service_healthy } }",
    "  caddy:",
    "    image: caddy:2",
    "    restart: unless-stopped",
    "    ports: [\"80:80\", \"443:443\"]",
    "    volumes: [./Caddyfile:/etc/caddy/Caddyfile:ro, ./caddy:/data]",
    "    depends_on: [web]",
    "YML",
    "cat > /usr/local/bin/caixai-atualizar <<'SH'",
    "#!/bin/bash",
    "# Baixa a versao nova do Caixai da nuvem (chave de instalacao) e sobe; avisa a nuvem quando responde em HTTPS.",
    "set -euo pipefail",
    "cd /opt/caixai",
    "C=$(cat central); T=$(cat token); E=$(cat endereco)",
    "V=$(curl -fsS --retry 5 -H \"Authorization: Bearer $T\" \"$C/v1/exclusivo/versao\" | sed -n 's/.*\"versao\":\"\\([^\"]*\\)\".*/\\1/p')",
    "[ -n \"$V\" ] || { echo 'sem versao na nuvem'; exit 1; }",
    "if [ \"$(cat versao 2>/dev/null || true)\" != \"$V\" ] || ! docker image inspect caixai:atual >/dev/null 2>&1; then",
    "  curl -fsS --retry 5 -H \"Authorization: Bearer $T\" \"$C/v1/exclusivo/imagem\" -o /tmp/caixai.tar.gz",
    "  L=$(gunzip -c /tmp/caixai.tar.gz | docker load | sed -n 's/^Loaded image: //p' | head -n1)",
    "  rm -f /tmp/caixai.tar.gz",
    "  [ -n \"$L\" ] || { echo 'docker load nao informou a imagem'; exit 1; }",
    "  docker tag \"$L\" caixai:atual",
    "  printf '%s' \"$V\" > versao",
    "fi",
    "docker compose up -d --remove-orphans",
    "for i in $(seq 1 90); do",
    "  if curl -fsS --max-time 10 \"$E/v1/saude\" >/dev/null 2>&1; then",
    "    curl -fsS --retry 5 -X POST -H \"Authorization: Bearer $T\" -H 'content-type: application/json' -d \"{\\\"versao\\\":\\\"$V\\\",\\\"endereco\\\":\\\"$E\\\"}\" \"$C/v1/exclusivo/pronto\" >/dev/null || true",
    "    echo \"pronto: $E ($V)\"; exit 0",
    "  fi",
    "  sleep 10",
    "done",
    "echo 'o Caixai nao respondeu em HTTPS em 15 min'; exit 1",
    "SH",
    "chmod 755 /usr/local/bin/caixai-atualizar",
    "cat > /etc/systemd/system/caixai-atualizar.service <<'UNIT'",
    "[Unit]",
    "Description=Atualiza o Caixai (servidor exclusivo)",
    "After=docker.service network-online.target",
    "[Service]",
    "Type=oneshot",
    "ExecStart=/usr/local/bin/caixai-atualizar",
    "UNIT",
    "cat > /etc/systemd/system/caixai-atualizar.timer <<'UNIT'",
    "[Unit]",
    "Description=Atualizacao diaria do Caixai (04h de Brasilia)",
    "[Timer]",
    "OnCalendar=*-*-* 07:00:00 UTC",
    "RandomizedDelaySec=1800",
    "Persistent=true",
    "[Install]",
    "WantedBy=timers.target",
    "UNIT",
    "systemctl daemon-reload",
    "systemctl enable --now caixai-atualizar.timer",
    "/usr/local/bin/caixai-atualizar",
    "",
  ];
  return linhas.join("\n");
}
