package com.spicexl.app;

import android.content.pm.ActivityInfo;
import android.view.View;
import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SpiceXLOrientation")
public class SpiceXLOrientationPlugin extends Plugin {
    @PluginMethod
    public void setOrientation(PluginCall call) {
        String requested = call.getString("orientation", "portrait");
        int orientation = "landscape".equals(requested)
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
        getActivity().runOnUiThread(() -> {
            getActivity().setRequestedOrientation(orientation);
            View decor = getActivity().getWindow().getDecorView();
            WindowManager.LayoutParams windowParams = getActivity().getWindow().getAttributes();
            windowParams.layoutInDisplayCutoutMode = "landscape".equals(requested)
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            getActivity().getWindow().setAttributes(windowParams);
            int immersiveFlags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            decor.setSystemUiVisibility("landscape".equals(requested)
                ? immersiveFlags
                : View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
            if ("portrait".equals(requested)) {
                // Re-assert the portrait request after fullscreen exits. Some
                // Android WebViews keep the previous sensor rotation after the
                // fullscreen element is removed, and one delayed request is
                // not sufficient on all vendor builds.
                Runnable restorePortrait = () -> {
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                    decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
                };
                decor.postDelayed(restorePortrait, 120);
                decor.postDelayed(restorePortrait, 500);
                decor.postDelayed(restorePortrait, 1000);
            }
            call.resolve();
        });
    }
}
