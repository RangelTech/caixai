/*
 * PGWebLib de TESTE (spec 88 §2.6): exporta as mesmas funções e a mesma struct PW_GetData do PGWebLib.h, para testar o
 * caminho bun:ffi + thread + diálogo sem a PayGo nem o pinpad. Valores do roteiro: 1000,01 negada; 1005,50 deixa a
 * transação pendente para a próxima (queda de energia). Sem forma no pedido, pergunta o tipo de cartão (menu).
 * Compilar: zig cc -shared -O2 -target x86_64-windows-gnu -o PGWebLib.dll pgweblib_teste.c
 */
#include <stdint.h>
#include <string.h>
#include <stdio.h>

typedef uint8_t Byte;
typedef uint16_t Word;
typedef uint32_t Uint32;
typedef int16_t Int16;

#define EXPORTA __declspec(dllexport)

typedef struct {
  Word wIdentificador;
  Byte bTipoDeDado;
  char szPrompt[84];
  Byte bNumOpcoesMenu;
  char vszTextoMenu[40][41];
  char vszValorMenu[40][256];
  char szMascaraDeCaptura[41];
  Byte bTiposEntradaPermitidos;
  Byte bTamanhoMinimo;
  Byte bTamanhoMaximo;
  Uint32 ulValorMinimo;
  Uint32 ulValorMaximo;
  Byte bOcultarDadosDigitados;
  Byte bValidacaoDado;
  Byte bAceitaNulo;
  char szValorInicial[41];
  Byte bTeclasDeAtalho;
  char szMsgValidacao[84];
  char szMsgConfirmacao[84];
  char szMsgDadoMaior[84];
  char szMsgDadoMenor[84];
  Byte bCapturarDataVencCartao;
  Uint32 ulTipoEntradaCartao;
  Byte bItemInicial;
  Byte bNumeroCapturas;
  char szMsgPrevia[84];
  Byte bTipoEntradaCodigoBarras;
  Byte bOmiteMsgAlerta;
  Byte bIniciaPelaEsquerda;
  Byte bNotificarCancelamento;
  Byte bAlinhaPelaDireita;
} PW_GetData;

#define PWRET_OK 0
#define PWRET_FROMHOSTPENDTRN (-2599)
#define PWRET_MOREDATA (-2497)
#define PWRET_DISPLAY (-2495)
#define PWRET_NOTHING (-2493)
#define PWRET_CANCEL (-2491)
#define PWRET_DLLNOTINIT (-2487)

#define I_CARDTYPE 0x29
#define I_TOTAMNT 0x25
#define I_RESULTMSG 0x42
#define I_CNFREQ 0x43
#define I_REQNUM 0x32
#define I_AUTLOCREF 0x44
#define I_AUTEXTREF 0x45
#define I_AUTHSYST 0x35
#define I_AUTHCODE 0x46
#define I_RCPTCHOLDER 0x54
#define I_RCPTMERCH 0x53
#define I_PNDREQNUM 0x7f07
#define I_PNDAUTHSYST 0x7f05

static int iniciada = 0, passo = 0, pendente = 0, pinpadVoltas = 0, abortada = 0;
static unsigned nsu = 900000;
static char params[0x8000 / 16][64];
static Word ids[512];
static int nparams = 0;
static char ultimoReq[16] = "", ultimoLoc[16] = "";
static int confirmadas = 0, desfeitas = 0;

static const char *param(Word id) {
  for (int i = nparams - 1; i >= 0; i--) if (ids[i] == id) return params[i];
  return NULL;
}

/* Quantas confirmações e desfeitas a DLL recebeu (os testes leem). */
EXPORTA int TESTE_contadores(int qual) { return qual == 0 ? confirmadas : desfeitas; }
/* Tamanho da struct vista pelo compilador C (os testes conferem contra o layout calculado em TS). */
EXPORTA int TESTE_tamanhoGetData(void) { return (int)sizeof(PW_GetData); }

EXPORTA Int16 PW_iInit(const char *pasta) { (void)pasta; iniciada = 1; return PWRET_OK; }

EXPORTA Int16 PW_iNewTransac(Byte oper) {
  (void)oper;
  if (!iniciada) return PWRET_DLLNOTINIT;
  passo = 0; nparams = 0; pinpadVoltas = 0; abortada = 0;
  return PWRET_OK;
}

EXPORTA Int16 PW_iAddParam(Word id, const char *valor) {
  if (nparams >= 512) return -2499;
  ids[nparams] = id;
  strncpy(params[nparams], valor ? valor : "", 63);
  params[nparams][63] = 0;
  nparams++;
  return PWRET_OK;
}

EXPORTA Int16 PW_iExecTransac(PW_GetData *v, Int16 *n) {
  if (pendente) return PWRET_FROMHOSTPENDTRN;
  if (abortada) return PWRET_CANCEL;
  passo++;
  if (passo == 1 && !param(I_CARDTYPE)) {
    memset(&v[0], 0, sizeof(PW_GetData));
    v[0].wIdentificador = I_CARDTYPE;
    v[0].bTipoDeDado = 1; /* MENU */
    strcpy(v[0].szPrompt, "TIPO DE CARTAO");
    v[0].bNumOpcoesMenu = 2;
    strcpy(v[0].vszTextoMenu[0], "CREDITO");
    strcpy(v[0].vszValorMenu[0], "1");
    strcpy(v[0].vszTextoMenu[1], "DEBITO");
    strcpy(v[0].vszValorMenu[1], "2");
    *n = 1;
    return PWRET_MOREDATA;
  }
  if (passo <= 2) {
    memset(&v[0], 0, sizeof(PW_GetData));
    v[0].bTipoDeDado = 3; /* CARDINF: pinpad lê o cartão */
    v[0].ulTipoEntradaCartao = 2;
    *n = 1;
    passo = 2;
    return PWRET_MOREDATA;
  }
  const char *valor = param(I_TOTAMNT);
  if (valor && strcmp(valor, "100001") == 0) return -2490 + 1; /* negada */
  nsu++;
  snprintf(ultimoReq, sizeof ultimoReq, "R%u", nsu);
  snprintf(ultimoLoc, sizeof ultimoLoc, "%u", nsu);
  if (valor && strcmp(valor, "100550") == 0) pendente = 1;
  return PWRET_OK;
}

EXPORTA Int16 PW_iGetResult(Int16 info, char *dado, Uint32 tam) {
  char buf[512] = "";
  const char *ct = param(I_CARDTYPE);
  switch ((Word)info) {
    case I_RESULTMSG: strcpy(buf, passo >= 3 ? "TRANSACAO APROVADA" : "TRANSACAO NAO REALIZADA"); break;
    case I_CNFREQ: strcpy(buf, "1"); break;
    case I_REQNUM: strcpy(buf, ultimoReq); break;
    case I_AUTLOCREF: strcpy(buf, ultimoLoc); break;
    case I_AUTEXTREF: snprintf(buf, sizeof buf, "H%s", ultimoLoc); break;
    case I_AUTHSYST: strcpy(buf, "DEMO"); break;
    case I_AUTHCODE: snprintf(buf, sizeof buf, "A%s", ultimoLoc); break;
    case I_CARDTYPE: strcpy(buf, ct ? ct : "1"); break;
    case I_TOTAMNT: strcpy(buf, param(I_TOTAMNT) ? param(I_TOTAMNT) : "0"); break;
    case I_RCPTCHOLDER: snprintf(buf, sizeof buf, "PGWEBLIB DE TESTE\rVIA CLIENTE\rNSU %s", ultimoLoc); break;
    case I_RCPTMERCH: snprintf(buf, sizeof buf, "PGWEBLIB DE TESTE\rVIA LOJA\rNSU %s", ultimoLoc); break;
    case I_PNDREQNUM: strcpy(buf, ultimoReq); break;
    case I_PNDAUTHSYST: strcpy(buf, "DEMO"); break;
    default: return -2496; /* NODATA */
  }
  if (strlen(buf) + 1 > tam) return -2492;
  strcpy(dado, buf);
  return PWRET_OK;
}

EXPORTA Int16 PW_iConfirmation(Uint32 st, const char *req, const char *loc, const char *ext, const char *virt, const char *auth) {
  (void)req; (void)loc; (void)ext; (void)virt; (void)auth;
  if (st == 0x121) confirmadas++; else desfeitas++;
  pendente = 0;
  return PWRET_OK;
}

EXPORTA Int16 PW_iPPAbort(void) { abortada = 1; return PWRET_OK; }

static Int16 comecarPinpad(Byte i) { (void)i; pinpadVoltas = 0; return PWRET_OK; }
EXPORTA Int16 PW_iPPGetCard(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPGetPIN(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPGetData(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPGoOnChip(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPFinishChip(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPConfirmData(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPRemoveCard(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPGenericCMD(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPPositiveConfirmation(Byte i) { return comecarPinpad(i); }
EXPORTA Int16 PW_iPPTestKey(Byte i) { return comecarPinpad(i); }

/* Laço de eventos do pinpad: duas mensagens e depois termina (o cliente passou o cartão). */
EXPORTA Int16 PW_iPPEventLoop(char *disp, Uint32 tam) {
  pinpadVoltas++;
  if (abortada) return PWRET_CANCEL;
  if (pinpadVoltas == 1) { strncpy(disp, "INSIRA OU PASSE\rO CARTAO", tam); return PWRET_DISPLAY; }
  /* ritmo de gente: ~1,5 s no pinpad (o motor chama o laço a cada 100 ms) */
  if (pinpadVoltas == 8) { strncpy(disp, "PROCESSANDO", tam); return PWRET_DISPLAY; }
  if (pinpadVoltas < 15) return PWRET_NOTHING;
  return PWRET_OK;
}
