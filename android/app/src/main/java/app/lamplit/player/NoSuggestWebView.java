package app.lamplit.player;

import android.content.Context;
import android.text.InputType;
import android.util.AttributeSet;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import com.getcapacitor.CapacitorWebView;

/**
 * The game's command line is a password field on the web side ("clean keyboard").
 * Here we tell the keyboard it is a *visible* password with no suggestions instead:
 * Gboard and Samsung then show no word predictions, and Chrome's autofill bar does not exist in a WebView.
 */
public class NoSuggestWebView extends CapacitorWebView {
    public NoSuggestWebView(Context context, AttributeSet attrs) { super(context, attrs); }

    @Override
    public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
        InputConnection ic = super.onCreateInputConnection(outAttrs);
        int cls = outAttrs.inputType & InputType.TYPE_MASK_CLASS;
        int variation = outAttrs.inputType & InputType.TYPE_MASK_VARIATION;
        if (cls == InputType.TYPE_CLASS_TEXT && (variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_PASSWORD)) {
            outAttrs.inputType = InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
        }
        return ic;
    }
}
