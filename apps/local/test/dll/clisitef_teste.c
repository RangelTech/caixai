/*
 * CliSiTef de TESTE (spec 88 §2.6): as quatro rotinas da interface interativa, com o laço de comandos do SiTef:
 * título, menu (forma), mensagem, campos guardados (NSU, autorização, modalidade, comprovante) e fim. 1000,01 nega.
 * Compilar: zig cc -shared -O2 -target x86_64-windows-gnu -o CliSiTef64I.dll clisitef_teste.c
 */
#include <stdio.h>
#include <string.h>

#define EXPORTA __declspec(dllexport)

static int passo = 0, negar = 0, finalizadas = 0, desfeitas = 0;
static char escolha[32] = "";

EXPORTA int TESTE_finalizadas(int qual) { return qual == 0 ? finalizadas : desfeitas; }

EXPORTA int ConfiguraIntSiTefInterativoEx(char *ip, char *loja, char *terminal, short reservado, char *par) {
  (void)ip; (void)terminal; (void)reservado; (void)par;
  return strlen(loja) == 8 ? 0 : 1;
}

EXPORTA int IniciaFuncaoSiTefInterativo(int funcao, char *valor, char *cupom, char *data, char *hora, char *op, char *par) {
  (void)funcao; (void)cupom; (void)data; (void)hora; (void)op; (void)par;
  passo = 0;
  negar = strcmp(valor, "1000,01") == 0;
  escolha[0] = 0;
  return 10000;
}

static int campo(int *cmd, long *tipo, char *buf, long t, const char *v) { *cmd = 0; *tipo = t; strcpy(buf, v); return 10000; }

EXPORTA int ContinuaFuncaoSiTefInterativo(int *cmd, long *tipo, short *min, short *max, char *buf, int tam, int continua) {
  (void)tam;
  if (continua == -1) return -2; /* abortada pelo operador */
  if (passo == 2) strncpy(escolha, buf, sizeof escolha - 1); /* resposta do menu */
  passo++;
  *min = 0; *max = 0; *tipo = 0;
  switch (passo) {
    case 1: *cmd = 4; strcpy(buf, "Forma de pagamento"); return 10000;
    case 2: *cmd = 21; strcpy(buf, "1:A vista;2:Parcelado;"); return 10000;
    case 3: *cmd = 1; strcpy(buf, "Insira ou passe o cartao"); return 10000;
    case 4: if (negar) return 13; return campo(cmd, tipo, buf, 133, "445566");
    case 5: return campo(cmd, tipo, buf, 135, "AUT77");
    case 6: return campo(cmd, tipo, buf, 100, strcmp(escolha, "2") == 0 ? "0202" : "0200");
    case 7: return campo(cmd, tipo, buf, 121, "CLISITEF DE TESTE - VIA CLIENTE");
    case 8: return campo(cmd, tipo, buf, 122, "CLISITEF DE TESTE - VIA LOJA");
    default: return 0;
  }
}

EXPORTA void FinalizaFuncaoSiTefInterativo(short confirma, char *cupom, char *data, char *hora, char *par) {
  (void)cupom; (void)data; (void)hora; (void)par;
  if (confirma) finalizadas++; else desfeitas++;
}
