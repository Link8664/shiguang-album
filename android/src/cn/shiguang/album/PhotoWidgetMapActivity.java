package cn.shiguang.album;

import android.content.res.Configuration;
import android.graphics.Insets;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowMetrics;

/** Opens the album's interactive map in a floating Activity above the launcher. */
public final class PhotoWidgetMapActivity extends MainActivity {
    @Override protected boolean widgetMapWindow() { return true; }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setFinishOnTouchOutside(true);
        fitWindow();
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        fitWindow();
    }

    private void fitWindow() {
        int availableWidth, availableHeight;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowMetrics metrics = getWindowManager().getMaximumWindowMetrics();
            Rect bounds = metrics.getBounds();
            Insets bars = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            availableWidth = bounds.width() - bars.left - bars.right;
            availableHeight = bounds.height() - bars.top - bars.bottom;
        } else {
            DisplayMetrics display = new DisplayMetrics();
            getWindowManager().getDefaultDisplay().getMetrics(display);
            availableWidth = display.widthPixels;
            availableHeight = display.heightPixels;
        }
        float density = getResources().getDisplayMetrics().density;
        int limitWidth = Math.max(1, availableWidth - Math.round(24 * density));
        int limitHeight = Math.max(1, availableHeight - Math.round(24 * density));
        int height = Math.max(Math.round(300 * density), Math.round(limitHeight * .73f));
        Window window = getWindow();
        window.setGravity(Gravity.CENTER);
        window.setLayout(Math.min(limitWidth, Math.round(540 * density)),
                Math.min(limitHeight, Math.min(height, Math.round(575 * density))));
        window.setDimAmount(.24f);
    }
}
