package net.rangeltech.gesthor;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // plugins próprios antes do super.onCreate (Capacitor)
        registerPlugin(ModoLojaPlugin.class);
        super.onCreate(savedInstanceState);
        // sem edge-to-edge: a tela fica abaixo da barra de status (o WebView 131 ainda não respeita as áreas seguras)
    }
}
