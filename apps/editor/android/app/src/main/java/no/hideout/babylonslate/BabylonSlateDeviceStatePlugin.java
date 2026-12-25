package no.hideout.babylonslate;

import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/** The device's thermal state, Battery Saver and battery for the Feature Test Check's report, and its keep-awake flag. */
@CapacitorPlugin(name = "BabylonSlateDeviceState")
public class BabylonSlateDeviceStatePlugin extends Plugin {
    @PluginMethod
    public void read(PluginCall call) {
        PowerManager power = getContext().getSystemService(PowerManager.class);
        BatteryManager battery = getContext().getSystemService(BatteryManager.class);
        int level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        JSObject result = new JSObject();
        result.put("thermal", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? thermalName(power.getCurrentThermalStatus()) : JSONObject.NULL);
        result.put("lowPowerMode", power.isPowerSaveMode());
        result.put("batteryLevel", level < 0 || level > 100 ? JSONObject.NULL : (Object) (level / 100.0));
        result.put("charging", battery.isCharging());
        call.resolve(result);
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    /** Android's THERMAL_STATUS_* in iOS's four names (`ThermalState`): light and moderate read as fair, severe as serious. */
    private static String thermalName(int status) {
        if (status <= 0) return "nominal";
        if (status <= 2) return "fair";
        return status == 3 ? "serious" : "critical";
    }
}
