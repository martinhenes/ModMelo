package cz.sampl.modmelo;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int BACKGROUND = 0xFF0D0E12; // same as the app's --bg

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
        // Back sends the player to the background like other music apps instead of
        // closing it (closing the activity would stop the music)
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                moveTaskToBack(true);
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);
    }
}
