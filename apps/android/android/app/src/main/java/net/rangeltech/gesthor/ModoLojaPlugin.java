package net.rangeltech.gesthor;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Aparelho da loja (spec 97 §3 item 6): fixa o Gesthor na tela (o Android não deixa sair para outros apps sem
 * soltar). Tablet de mesa, totem, cozinha e garçom ficam presos; o gerente solta com o PIN dele no Gesthor.
 */
@CapacitorPlugin(name = "ModoLoja")
public class ModoLojaPlugin extends Plugin {

    @PluginMethod
    public void fixar(PluginCall call) {
        Activity a = getActivity();
        a.runOnUiThread(() -> {
            try {
                a.startLockTask();
                call.resolve();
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
        call.resolve(r);
    }
}
