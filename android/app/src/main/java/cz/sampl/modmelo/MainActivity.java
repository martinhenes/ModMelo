package cz.sampl.modmelo;

import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int BACKGROUND = 0xFF0D0E12; // same as the app's --bg
    private boolean immersive = false; // a full-screen visualization: no system bars

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugin: file pickers, file reading, media notification (see SamplPlugin)
        registerPlugin(SamplPlugin.class);
        super.onCreate(savedInstanceState);
        // Dark area behind the status / navigation bars with light icons, like the app itself
        getWindow().getDecorView().setBackgroundColor(BACKGROUND);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(BACKGROUND));
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(BACKGROUND);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);
        // Back goes one step back inside the app (window.modmeloBack in renderer.js: a popup,
        // a dialog, the previous view); with nothing left, Back twice sends the player to the
        // background like other music apps instead of closing it (that would stop the music)
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                android.webkit.WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv == null) {
                    moveTaskToBack(true);
                    return;
                }
                wv.evaluateJavascript("(window.modmeloBack ? window.modmeloBack() : 'minimize')", (v) -> {
                    if (v == null || "null".equals(v) || "\"minimize\"".equals(v)) moveTaskToBack(true);
                });
            }
        });
    }

    /**
     * A full-screen visualization (vizFull in renderer.js): without the status bar and the
     * navigation bar, as a video. A swipe from the edge shows them for a moment over it.
     */
    void setBarsHidden(boolean on) {
        if (immersive == on) return;
        immersive = on;
        applyImmersive();
    }

    boolean areBarsHidden() {
        return immersive;
    }

    private void applyImmersive() {
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        // up to the camera's cut-out too, or the space of the status bar stays empty there
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = immersive
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            getWindow().setAttributes(lp);
        }
        if (immersive) {
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    /** Back from another app or a system dialog, which may have brought the bars back. */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && immersive) applyImmersive();
    }

    @Override
    public void onResume() {
        super.onResume();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);
    }
}
