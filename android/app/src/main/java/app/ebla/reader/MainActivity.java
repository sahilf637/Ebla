package app.ebla.reader;

import android.graphics.Color;
import android.content.Context;
import android.os.Bundle;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuInflater;
import android.view.View;
import android.widget.PopupMenu;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KeepAwakePlugin.class);
        registerPlugin(TextMenuPlugin.class);
        registerPlugin(AppSettingsPlugin.class);
        super.onCreate(savedInstanceState);

        // Draw edge to edge on every Android version: the app paints under fully transparent
        // status and navigation bars and pads itself with the real insets (--safe-area-inset-*).
        // Without this, older Android versions reserve grey strips for the bars and the page
        // pads for them a second time.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));

        // Bars hidden while reading come back for a moment with a swipe from the edge.
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
            .setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);

        WebView webView = getBridge().getWebView();

        // Paint the page background of the theme you picked from the very first frame,
        // so opening the app never flashes white or the wrong colour.
        String bg = getSharedPreferences("CapacitorStorage", MODE_PRIVATE).getString("ebla-bg", null);
        if (bg != null) {
            try {
                int color = Color.parseColor(bg);
                webView.setBackgroundColor(color);
                getWindow().getDecorView().setBackgroundColor(color);
            } catch (IllegalArgumentException ignored) {}
        }

        // The bar sizes even while the bars are hidden (--safe-keep-*): the reader uses them so its
        // pages don't jump when the system bars hide and show with the reader controls.
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, insets) -> {
            Insets all = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars());
            Insets cut = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            // an old WebView gets the insets as native padding instead, and the page sees zero
            boolean padded = getWindow().getDecorView().getPaddingTop() > 0 || getWindow().getDecorView().getPaddingBottom() > 0;
            float d = getResources().getDisplayMetrics().density;
            int t = padded ? 0 : Math.round(Math.max(all.top, cut.top) / d);
            int r = padded ? 0 : Math.round(Math.max(all.right, cut.right) / d);
            int b = padded ? 0 : Math.round(Math.max(all.bottom, cut.bottom) / d);
            int l = padded ? 0 : Math.round(Math.max(all.left, cut.left) / d);
            String js = String.format(
                Locale.US,
                "(function(s){s.setProperty('--safe-keep-t','%dpx');s.setProperty('--safe-keep-r','%dpx');s.setProperty('--safe-keep-b','%dpx');s.setProperty('--safe-keep-l','%dpx');})(document.documentElement.style)",
                t, r, b, l
            );
            v.post(() -> webView.evaluateJavascript(js, null));
            return ViewCompat.onApplyWindowInsets(v, insets);
        });
    }

    // Selected PDF text gets the reader's own bar instead of Android's floating toolbar: the WebView
    // gets an action mode that never shows anything (its selection handles work as usual).
    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback, int type) {
        if (type != ActionMode.TYPE_FLOATING || !TextMenuPlugin.custom) return super.onWindowStartingActionMode(callback, type);
        QuietActionMode mode = new QuietActionMode(this, callback);
        return callback.onCreateActionMode(mode, mode.getMenu()) ? mode : super.onWindowStartingActionMode(callback, type);
    }

    static class QuietActionMode extends ActionMode {
        private final Context context;
        private final ActionMode.Callback callback;
        private final Menu menu;
        private boolean finished = false;

        QuietActionMode(Context context, ActionMode.Callback callback) {
            this.context = context;
            this.callback = callback;
            this.menu = new PopupMenu(context, new View(context)).getMenu();
            setType(ActionMode.TYPE_FLOATING);
        }
        @Override public void invalidate() { callback.onPrepareActionMode(this, menu); menu.clear(); }
        @Override public void finish() { if (finished) return; finished = true; callback.onDestroyActionMode(this); }
        @Override public Menu getMenu() { return menu; }
        @Override public MenuInflater getMenuInflater() { return new MenuInflater(context); }
        @Override public void setTitle(CharSequence title) {}
        @Override public void setTitle(int resId) {}
        @Override public void setSubtitle(CharSequence subtitle) {}
        @Override public void setSubtitle(int resId) {}
        @Override public void setCustomView(View view) {}
        @Override public CharSequence getTitle() { return null; }
        @Override public CharSequence getSubtitle() { return null; }
        @Override public View getCustomView() { return null; }
    }
}
