package app.lamplit.player;

import android.os.Bundle;
import android.view.View;
import android.view.ViewTreeObserver;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // extra bottom padding needed so the page ends exactly at the top of the keyboard
    private int imeExtra = 0;
    private Insets bars = Insets.NONE;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final View root = findViewById(R.id.lamplit_root);
        if (root == null) return;
        // Keep the page clear of the status bar and the navigation bar. For the keyboard we do NOT trust the insets
        // alone: depending on the Android / Capacitor version the WebView is either already shrunk for the keyboard
        // (adding padding then leaves a blank gap the size of the keyboard) or not shrunk at all. So we measure
        // where the page really ends and only pad by whatever still overlaps the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            if (insets.getInsets(WindowInsetsCompat.Type.ime()).bottom == 0) imeExtra = 0;
            apply(v);
            return WindowInsetsCompat.CONSUMED;
        });
        root.getViewTreeObserver().addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
            @Override public void onGlobalLayout() {
                WindowInsetsCompat wi = ViewCompat.getRootWindowInsets(root);
                if (wi == null) return;
                int ime = wi.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                View web = findViewById(R.id.webview);
                if (web == null) return;
                int next = 0;
                if (ime > 0) {
                    int[] loc = new int[2];
                    web.getLocationInWindow(loc);
                    int webBottom = loc[1] + web.getHeight();
                    int imeTop = root.getRootView().getHeight() - ime;
                    next = Math.max(0, imeExtra + (webBottom - imeTop));
                }
                if (Math.abs(next - imeExtra) > 1) { imeExtra = next; apply(root); }
            }
        });
    }

    private void apply(View v) {
        v.setPadding(bars.left, bars.top, bars.right, bars.bottom + imeExtra);
    }
}
