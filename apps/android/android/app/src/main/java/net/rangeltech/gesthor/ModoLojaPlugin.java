package net.rangeltech.gesthor;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Aparelho da loja (spec 97 §3 item 6): fixa o Gesthor na tela (o Android não deixa sair para outros apps sem
 * soltar). Tablet de mesa, totem, cozinha e garçom ficam presos; o gerente solta com o PIN dele no Gesthor.
 * Num app comum o Android só fixa com a "Fixação de app" ligada nas configurações (achado no BlueStacks, 12/12):
 * desligada, o pedido é ignorado em silêncio. Por isso fixar() devolve se a opção está ligada e há como abrir a tela.
 */
@CapacitorPlugin(name = "ModoLoja")
public class ModoLojaPlugin extends Plugin {

    private boolean fixacaoLigada() {
        try {
            return Settings.System.getInt(getContext().getContentResolver(), "lock_to_app_enabled", 0) == 1;
        } catch (Exception e) {
            return true; // não deu para ler: tenta mesmo assim
        }
    }

    @PluginMethod
    public void fixar(PluginCall call) {
        Activity a = getActivity();
        boolean ligada = fixacaoLigada();
        a.runOnUiThread(() -> {
            try {
                if (ligada) a.startLockTask();
                JSObject r = new JSObject();
                r.put("fixacao_ligada", ligada);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Não deu para fixar o app na tela: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void soltar(PluginCall call) {
        Activity a = getActivity();
        a.runOnUiThread(() -> {
            try {
                a.stopLockTask();
                call.resolve();
            } catch (Exception e) {
                call.reject("Não deu para soltar o app: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void estado(PluginCall call) {
        ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        JSObject r = new JSObject();
        r.put("fixado", am != null && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE);
        r.put("fixacao_ligada", fixacaoLigada());
        call.resolve(r);
    }

    /** Abre a tela de segurança do Android, onde fica a "Fixação de app". */
    @PluginMethod
    public void abrirConfiguracao(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
