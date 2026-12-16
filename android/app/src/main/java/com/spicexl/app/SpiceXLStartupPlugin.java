package com.spicexl.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SpiceXLStartup")
public class SpiceXLStartupPlugin extends Plugin {
    private PluginCall introWaiter;

    @PluginMethod
    public void appReady(PluginCall call) {
        if (getActivity() instanceof MainActivity activity) activity.onStartupAppReady();
        call.resolve();
    }

    @PluginMethod
    public synchronized void waitForIntroComplete(PluginCall call) {
        if (!(getActivity() instanceof MainActivity activity) || activity.isStartupVideoDone()) {
            call.resolve();
            return;
        }
        call.setKeepAlive(true);
        introWaiter = call;
    }

    public synchronized void onStartupVideoCompleted() {
        if (introWaiter == null) return;
        PluginCall waiting = introWaiter;
        introWaiter = null;
        waiting.setKeepAlive(false);
        waiting.resolve();
    }
}
