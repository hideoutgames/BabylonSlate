package no.hideout.babylonslate;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BabylonSlateSecretsPlugin.class);
        registerPlugin(BabylonSlateScopedStoragePlugin.class);
        registerPlugin(BabylonSlateAudioLifecyclePlugin.class);
        registerPlugin(BabylonSlateMemoryPlugin.class);
        registerPlugin(BabylonSlateDeviceStatePlugin.class);
        registerPlugin(BabylonSlateFileExportPlugin.class);
        registerPlugin(BabylonSlateAuthSessionPlugin.class);
        super.onCreate(savedInstanceState);
        // After the bridge exists: its constructor installs Capacitor's own WebView and service-worker clients.
        BabylonSlateScopedStoragePlugin.installStorageRequests(bridge);
    }
}
