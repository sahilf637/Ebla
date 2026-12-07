package app.ebla.reader;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * While a PDF is open the reader shows its own bar for selected text (highlight, note, define,
 * copy), so Android's floating Copy/Share toolbar is hidden then. Text fields keep theirs.
 */
@CapacitorPlugin(name = "TextMenu")
public class TextMenuPlugin extends Plugin {
    static volatile boolean custom = false;

    @PluginMethod
    public void set(PluginCall call) {
        custom = Boolean.TRUE.equals(call.getBoolean("custom", false));
        call.resolve();
    }
}
