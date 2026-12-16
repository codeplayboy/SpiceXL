package com.spicexl.app;

import android.content.pm.ActivityInfo;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebView;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import com.getcapacitor.BridgeActivity;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.view.View;
import android.view.ViewGroup;
import androidx.activity.OnBackPressedCallback;

public class MainActivity extends BridgeActivity {
    private static final long STARTUP_VIDEO_STALL_TIMEOUT_MS = 8_000;
    private static final long STARTUP_VIDEO_PREPARE_TIMEOUT_MS = 12_000;
    // Process memory is intentionally used here: it resets after a real
    // process death, but survives ordinary activity recreation. This is the
    // reliable fresh-process signal for a launch after Recent Apps cleanup.
    private static boolean processStartupConsumed;
    private FrameLayout startupOverlay;
    private SurfaceView startupVideoView;
    private ImageView startupBrand;
    private ProgressBar startupWait;
    private TextView startupMessage;
    private TextView startupRetry;
    private MediaPlayer startupPlayer;
    private volatile boolean startupVideoDone;
    private boolean startupAppReady;
    private boolean startupVisualStatePending;
    private boolean startupDismissed;
    private boolean activityResumed;
    private boolean startupVideoPrepared;
    private long startupVideoStartedAt;
    private long startupVideoLastProgressAt;
    private int startupVideoLastPosition;
    private int previousSystemUiVisibility;
    private final Handler startupHandler = new Handler(Looper.getMainLooper());
    private final Runnable startupRecovery = () -> {
        if (startupDismissed) return;
        // Recover the WebView independently; a healthy intro must finish naturally.
        if (!startupAppReady) {
            requestWebViewStartupRecovery();
            verifyWebViewHomeReady(false);
        }
        finishStartupWhenReady();
    };
    private final Runnable startupVideoWatchdog = new Runnable() {
        @Override public void run() {
            if (startupDismissed || startupVideoDone) return;
            long now = SystemClock.elapsedRealtime();
            if (!activityResumed) {
                startupVideoLastProgressAt = now;
                startupHandler.postDelayed(this, 2_000);
                return;
            }
            if (!startupVideoPrepared) {
                if (now - startupVideoStartedAt >= STARTUP_VIDEO_PREPARE_TIMEOUT_MS) {
                    failStalledStartupVideo();
                    return;
                }
            } else if (startupPlayer != null && startupPlayer.isPlaying()) {
                try {
                    int position = startupPlayer.getCurrentPosition();
                    if (position > startupVideoLastPosition) {
                        startupVideoLastPosition = position;
                        startupVideoLastProgressAt = now;
                    } else if (now - startupVideoLastProgressAt >= STARTUP_VIDEO_STALL_TIMEOUT_MS) {
                        failStalledStartupVideo();
                        return;
                    }
                } catch (IllegalStateException exception) {
                    failStalledStartupVideo();
                    return;
                }
            }
            startupHandler.postDelayed(this, 2_000);
        }
    };
    private final Runnable startupReadinessRecovery = () -> {
        if (startupDismissed || startupAppReady) return;
        // Preparation can legitimately outlive the intro video on slow mobile
        // networks. Keep the cinematic loading surface alive and poll readiness
        // instead of converting a slow-but-healthy warm-up into a fatal retry UI.
        requestWebViewStartupRecovery();
        verifyWebViewHomeReady(false);
        scheduleStartupReadinessPoll();
    };
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Let the orientation bridge own orientation changes. A manifest- or
        // activity-level portrait lock races the player fullscreen request and
        // can leave the WebView in a stale viewport after rotation.
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        registerPlugin(SpiceXLOrientationPlugin.class);
        registerPlugin(SpiceXLStartupPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView != null) {
                    webView.evaluateJavascript("window.dispatchEvent(new Event('spicexlback'))", null);
                }
            }
        });
        SharedPreferences lifecycle = getSharedPreferences("spicexl-lifecycle", MODE_PRIVATE);
        boolean taskWasRemoved = lifecycle.getBoolean("task_removed", false);
        lifecycle.edit().putBoolean("task_removed", false).apply();
        boolean freshProcess = !processStartupConsumed;
        processStartupConsumed = true;
        if (freshProcess || taskWasRemoved) showStartupVideo();
        else startupVideoDone = true;
    }

    private void showStartupVideo() {
        View decor = getWindow().getDecorView();
        previousSystemUiVisibility = decor.getSystemUiVisibility();
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);

        startupOverlay = new FrameLayout(this);
        startupVideoStartedAt = SystemClock.elapsedRealtime();
        startupVideoLastProgressAt = startupVideoStartedAt;
        startupOverlay.setBackgroundColor(Color.rgb(5, 9, 15));
        startupVideoView = new SurfaceView(this);
        startupVideoView.setZOrderMediaOverlay(true);
        startupVideoView.getHolder().addCallback(new SurfaceHolder.Callback() {
            @Override public void surfaceCreated(SurfaceHolder holder) {
                if (startupPlayer == null) prepareStartupVideo(holder.getSurface());
                else {
                    try {
                        startupPlayer.setSurface(holder.getSurface());
                        if (activityResumed && !startupDismissed && !startupVideoDone) startupPlayer.start();
                    } catch (IllegalStateException ignored) { }
                }
            }
            @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) { }
            @Override public void surfaceDestroyed(SurfaceHolder holder) {
                if (startupPlayer != null && startupPlayer.isPlaying()) startupPlayer.pause();
            }
        });
        startupOverlay.addView(startupVideoView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        startupBrand = new ImageView(this);
        startupBrand.setImageResource(com.spicexl.app.R.mipmap.ic_launcher);
        startupBrand.setScaleType(ImageView.ScaleType.FIT_CENTER);
        FrameLayout.LayoutParams brandLayout = new FrameLayout.LayoutParams(dp(176), dp(176), Gravity.CENTER);
        startupOverlay.addView(startupBrand, brandLayout);

        startupWait = new ProgressBar(this);
        startupWait.setIndeterminate(true);
        startupWait.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(Color.rgb(86, 222, 250)));
        startupWait.setVisibility(View.GONE);
        FrameLayout.LayoutParams waitLayout = new FrameLayout.LayoutParams(dp(26), dp(26), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        waitLayout.bottomMargin = dp(42);
        startupOverlay.addView(startupWait, waitLayout);
        startupMessage = new TextView(this);
        startupMessage.setTextColor(Color.WHITE);
        startupMessage.setTextSize(13);
        startupMessage.setGravity(Gravity.CENTER);
        startupMessage.setVisibility(View.GONE);
        FrameLayout.LayoutParams messageLayout = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        messageLayout.leftMargin = dp(24);
        messageLayout.rightMargin = dp(24);
        messageLayout.bottomMargin = dp(76);
        startupOverlay.addView(startupMessage, messageLayout);
        startupRetry = new TextView(this);
        startupRetry.setText("Retry app load");
        startupRetry.setTextColor(Color.rgb(86, 222, 250));
        startupRetry.setTextSize(14);
        startupRetry.setGravity(Gravity.CENTER);
        startupRetry.setPadding(dp(18), dp(10), dp(18), dp(10));
        startupRetry.setVisibility(View.GONE);
        startupRetry.setOnClickListener(view -> retryWebViewStartup());
        FrameLayout.LayoutParams retryLayout = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        retryLayout.bottomMargin = dp(22);
        startupOverlay.addView(startupRetry, retryLayout);
        getWindow().addContentView(startupOverlay, new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        startupHandler.postDelayed(startupRecovery, 12_000);
        startupHandler.postDelayed(startupReadinessRecovery, 18_000);
        startupHandler.postDelayed(startupVideoWatchdog, 2_000);
    }

    private void prepareStartupVideo(Surface surface) {
        if (startupPlayer != null || startupOverlay == null) return;
        try {
            AssetFileDescriptor asset = getAssets().openFd("public/assets/spicexl-startup-mobile.mp4");
            MediaPlayer player = new MediaPlayer();
            startupPlayer = player;
            player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                .build());
            player.setDataSource(asset.getFileDescriptor(), asset.getStartOffset(), asset.getLength());
            asset.close();
            player.setSurface(surface);
            player.setVideoScalingMode(MediaPlayer.VIDEO_SCALING_MODE_SCALE_TO_FIT);
            player.setLooping(false);
            player.setOnInfoListener((mediaPlayer, what, extra) -> {
                if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START && startupBrand != null) {
                    startupBrand.animate().alpha(0f).setDuration(100).withEndAction(() -> {
                        if (startupBrand != null) startupBrand.setVisibility(View.GONE);
                    }).start();
                }
                return false;
            });
            player.setOnCompletionListener(mediaPlayer -> {
                markStartupVideoDone();
                finishStartupWhenReady();
            });
            player.setOnErrorListener((mediaPlayer, what, extra) -> {
                markStartupVideoDone();
                finishStartupWhenReady();
                return true;
            });
            player.setOnPreparedListener(mediaPlayer -> {
                startupVideoPrepared = true;
                startupVideoLastPosition = mediaPlayer.getCurrentPosition();
                startupVideoLastProgressAt = SystemClock.elapsedRealtime();
                if (activityResumed && !startupDismissed) mediaPlayer.start();
            });
            player.prepareAsync();
        } catch (Exception exception) {
            markStartupVideoDone();
            finishStartupWhenReady();
        }
    }

    private void markStartupVideoDone() {
        startupVideoDone = true;
        startupHandler.removeCallbacks(startupVideoWatchdog);
        // The WebView now owns the cinematic warm-up surface. The native layer
        // remains transparent only to coordinate the final hand-off.
        if (startupVideoView != null) startupVideoView.setVisibility(View.GONE);
        if (startupBrand != null) startupBrand.setVisibility(View.GONE);
        if (startupWait != null) startupWait.setVisibility(View.GONE);
        // Keep a stable retro-black bridge over the WebView while the intro
        // surface is released. The WebView now renders its loading screen from
        // the first frame, so fading this shell exposes that surface directly
        // instead of briefly exposing an unpainted blue/black WebView frame.
        if (startupOverlay != null) {
            startupOverlay.setBackgroundColor(Color.rgb(9, 9, 9));
            startupOverlay.animate().alpha(0f).setDuration(220).start();
        }
        updateStartupWait();
        notifyStartupVideoCompleted();
        if (!startupAppReady) verifyWebViewHomeReady(false);
    }

    private void failStalledStartupVideo() {
        if (startupPlayer != null) {
            try { if (startupPlayer.isPlaying()) startupPlayer.pause(); } catch (IllegalStateException ignored) { }
        }
        markStartupVideoDone();
        requestWebViewStartupRecovery();
        verifyWebViewHomeReady(false);
        finishStartupWhenReady();
    }

    private void notifyStartupVideoCompleted() {
        if (getBridge() == null) return;
        com.getcapacitor.PluginHandle handle = getBridge().getPlugin("SpiceXLStartup");
        if (handle != null && handle.getInstance() instanceof SpiceXLStartupPlugin plugin) {
            plugin.onStartupVideoCompleted();
        }
    }

    private void requestWebViewStartupRecovery() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        getBridge().getWebView().evaluateJavascript(
            "window.dispatchEvent(new Event('spicexlstartuprecovery'))", null);
    }

    private void scheduleStartupReadinessPoll() {
        startupHandler.removeCallbacks(startupReadinessRecovery);
        startupHandler.postDelayed(startupReadinessRecovery, 8_000);
    }

    private void verifyWebViewHomeReady(boolean showRecoveryIfNotReady) {
        if (getBridge() == null || getBridge().getWebView() == null) {
            if (showRecoveryIfNotReady) showStartupRetry();
            return;
        }
        getBridge().getWebView().evaluateJavascript(
            "(function(){var root=document.querySelector('#app');return !!(root&&root.querySelector('.home-reference')&&!root.querySelector('.loading-page'));})()",
            value -> {
                if (startupDismissed || startupAppReady) return;
                if ("true".equals(value)) {
                    onStartupAppReady();
                } else if (showRecoveryIfNotReady) {
                    showStartupRetry();
                }
            });
    }

    private void showStartupRetry() {
        if (startupWait != null) startupWait.setVisibility(View.GONE);
        if (startupMessage != null) {
            startupMessage.setText("SpiceXL couldn't finish preparing. Tap retry to try again.");
            startupMessage.setVisibility(View.VISIBLE);
        }
        if (startupRetry != null) startupRetry.setVisibility(View.VISIBLE);
    }

    boolean isStartupVideoDone() { return startupVideoDone; }

    private void retryWebViewStartup() {
        if (startupRetry != null) startupRetry.setVisibility(View.GONE);
        if (startupMessage != null) startupMessage.setText("Retrying SpiceXL startup…");
        if (startupWait != null) startupWait.setVisibility(View.GONE);
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().reload();
        startupHandler.removeCallbacks(startupReadinessRecovery);
        startupHandler.postDelayed(startupReadinessRecovery, 18_000);
    }

    public void onStartupAppReady() {
        runOnUiThread(() -> {
            if (startupAppReady || startupVisualStatePending || startupDismissed) return;
            WebView webView = getBridge() == null ? null : getBridge().getWebView();
            if (webView == null) return;
            startupVisualStatePending = true;
            webView.postVisualStateCallback(SystemClock.uptimeMillis(), new WebView.VisualStateCallback() {
                @Override public void onComplete(long requestId) {
                    startupVisualStatePending = false;
                    if (startupDismissed || isFinishing()) return;
                    startupAppReady = true;
                    startupHandler.removeCallbacks(startupReadinessRecovery);
                    if (startupMessage != null) startupMessage.setVisibility(View.GONE);
                    if (startupRetry != null) startupRetry.setVisibility(View.GONE);
                    finishStartupWhenReady();
                }
            });
        });
    }

    private void updateStartupWait() {
        // The WebView owns the retro startup surface and its real progress bar.
        // A native indeterminate spinner here creates a second, conflicting
        // loading indicator underneath it during catalogue warm-up.
        if (startupWait != null) startupWait.setVisibility(View.GONE);
    }

    private void finishStartupWhenReady() {
        if (!startupVideoDone || !startupAppReady || startupDismissed || startupOverlay == null) return;
        startupDismissed = true;
        startupHandler.removeCallbacks(startupRecovery);
        startupHandler.removeCallbacks(startupReadinessRecovery);
        startupOverlay.animate().alpha(0f).setDuration(260).withEndAction(() -> {
            if (startupOverlay != null) {
                ((ViewGroup) startupOverlay.getParent()).removeView(startupOverlay);
                startupOverlay = null;
            }
            releaseStartupPlayer();
            getWindow().getDecorView().setSystemUiVisibility(previousSystemUiVisibility);
        }).start();
    }

    private void releaseStartupPlayer() {
        startupHandler.removeCallbacks(startupRecovery);
        startupHandler.removeCallbacks(startupReadinessRecovery);
        startupHandler.removeCallbacks(startupVideoWatchdog);
        if (startupPlayer != null) {
            try { startupPlayer.setSurface(null); startupPlayer.release(); } catch (Exception ignored) { }
            startupPlayer = null;
        }
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    @Override public void onResume() {
        super.onResume();
        activityResumed = true;
        if (!startupDismissed && !startupVideoDone && startupPlayer != null && !startupPlayer.isPlaying()) {
            try {
                Surface surface = startupVideoView == null ? null : startupVideoView.getHolder().getSurface();
                if (surface != null && surface.isValid()) startupPlayer.setSurface(surface);
                startupPlayer.start();
                startupVideoLastPosition = startupPlayer.getCurrentPosition();
                startupVideoLastProgressAt = SystemClock.elapsedRealtime();
            } catch (IllegalStateException ignored) { }
        }
    }

    @Override public void onPause() {
        activityResumed = false;
        if (!startupDismissed && startupPlayer != null && startupPlayer.isPlaying()) startupPlayer.pause();
        super.onPause();
    }

    @Override public void onDestroy() {
        // A task removed from Recents is destroyed without clearing app data.
        // Persist a one-shot marker so a relaunch gets the full startup shell,
        // while ordinary onStop/backgrounding leaves the current session intact.
        if (isFinishing() && !isChangingConfigurations()) {
            getSharedPreferences("spicexl-lifecycle", MODE_PRIVATE)
                    .edit().putBoolean("task_removed", true).apply();
        }
        releaseStartupPlayer();
        super.onDestroy();
    }

}
