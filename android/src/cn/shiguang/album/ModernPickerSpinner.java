package cn.shiguang.album;

import android.app.Dialog;
import android.content.Context;
import android.content.res.Resources;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.AttributeSet;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.BaseAdapter;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.Spinner;
import android.widget.SpinnerAdapter;
import android.widget.TextView;

/** Spinner-compatible picker with a bounded, cancel-safe modern selection dialog. */
public final class ModernPickerSpinner extends Spinner {
    private static final int ROW_HEIGHT_DP = 56;
    private final Paint arrowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private Dialog pickerDialog;

    public ModernPickerSpinner(Context context) {
        this(context, null);
    }

    public ModernPickerSpinner(Context context, AttributeSet attributes) {
        this(context, attributes, android.R.attr.spinnerStyle);
    }

    public ModernPickerSpinner(Context context, AttributeSet attributes, int style) {
        // Dialog mode avoids the platform dropdown forwarding listener bypassing performClick().
        super(context, attributes, style, MODE_DIALOG);
        setFilterTouchesWhenObscured(true);
        setClickable(true);
        setFocusable(true);
        arrowPaint.setStyle(Paint.Style.STROKE);
        arrowPaint.setStrokeWidth(dp(2));
        arrowPaint.setStrokeCap(Paint.Cap.ROUND);
        arrowPaint.setStrokeJoin(Paint.Join.ROUND);
    }

    @Override public void setAdapter(SpinnerAdapter adapter) {
        dismissPicker();
        super.setAdapter(adapter);
    }

    @Override public boolean performClick() {
        SpinnerAdapter adapter = getAdapter();
        if (adapter == null || adapter.getCount() == 0 || !isEnabled()) return true;
        dismissPicker();
        pickerDialog = new PickerDialog(getContext(), adapter, getSelectedItemPosition());
        pickerDialog.setOnDismissListener(dialog -> pickerDialog = null);
        pickerDialog.show();
        return true;
    }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        CharSequence name = getContentDescription();
        Object selected = getSelectedItem();
        String value = selected == null ? "" : selected.toString();
        if (name != null && name.length() > 0) {
            info.setContentDescription(value.isEmpty() ? name : name + "，当前选择：" + value);
        }
        info.setClassName(Spinner.class.getName());
        info.setClickable(isEnabled());
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        arrowPaint.setColor(color("widget_text_primary"));
        arrowPaint.setAlpha(isEnabled() ? 210 : 96);
        float centerY = getHeight() / 2f;
        float centerX = getLayoutDirection() == LAYOUT_DIRECTION_RTL ? dp(22) : getWidth() - dp(22);
        float halfWidth = dp(5);
        float halfHeight = dp(3);
        canvas.drawLine(centerX - halfWidth, centerY - halfHeight, centerX, centerY + halfHeight,
                arrowPaint);
        canvas.drawLine(centerX, centerY + halfHeight, centerX + halfWidth,
                centerY - halfHeight, arrowPaint);
    }

    @Override protected void onDetachedFromWindow() {
        dismissPicker();
        super.onDetachedFromWindow();
    }

    private void dismissPicker() {
        Dialog dialog = pickerDialog;
        pickerDialog = null;
        if (dialog != null && dialog.isShowing()) dialog.dismiss();
    }

    private int color(String name) {
        int id = getResources().getIdentifier(name, "color", getContext().getPackageName());
        if (id == 0) throw new IllegalStateException("Missing color/" + name);
        return getContext().getColor(id);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private final class PickerDialog extends Dialog {
        private final SpinnerAdapter adapter;
        private final int originalPosition;

        PickerDialog(Context context, SpinnerAdapter adapter, int originalPosition) {
            super(context);
            this.adapter = adapter;
            this.originalPosition = originalPosition;
            requestWindowFeature(Window.FEATURE_NO_TITLE);
            setCanceledOnTouchOutside(true);
        }

        @Override protected void onCreate(Bundle state) {
            super.onCreate(state);
            CharSequence pickerName = ModernPickerSpinner.this.getContentDescription();
            if (pickerName == null || pickerName.length() == 0) {
                pickerName = ModernPickerSpinner.this.getPrompt();
            }
            if (pickerName == null || pickerName.length() == 0) pickerName = "选择选项";
            setTitle(pickerName);

            LinearLayout panel = new LinearLayout(getContext());
            panel.setOrientation(LinearLayout.VERTICAL);
            panel.setPadding(0, dp(6), 0, dp(6));
            panel.setBackground(rounded(color("widget_picker_panel"), dp(20), 0, 0));

            TextView title = new TextView(getContext());
            title.setText(pickerName);
            title.setTextColor(color("widget_text_primary"));
            title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
            title.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
            title.setGravity(Gravity.CENTER_VERTICAL);
            title.setPadding(dp(20), dp(12), dp(20), dp(10));
            panel.addView(title, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(58)));

            View divider = new View(getContext());
            divider.setBackgroundColor(color("widget_picker_border"));
            panel.addView(divider, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1))));

            final PickerRows rows = new PickerRows(adapter, originalPosition);
            ListView list = new ListView(getContext());
            list.setAdapter(rows);
            list.setChoiceMode(ListView.CHOICE_MODE_SINGLE);
            list.setDivider(null);
            list.setDividerHeight(0);
            list.setSelector(android.R.color.transparent);
            list.setVerticalScrollBarEnabled(true);
            list.setScrollbarFadingEnabled(false);
            if (originalPosition >= 0 && originalPosition < adapter.getCount()) {
                list.setItemChecked(originalPosition, true);
                list.setSelection(Math.max(0, originalPosition - 2));
            }
            list.setOnItemClickListener((parent, view, position, id) -> {
                if (position >= 0 && position < adapter.getCount()) {
                    ModernPickerSpinner.this.setSelection(position);
                    ModernPickerSpinner.this.sendAccessibilityEvent(
                            android.view.accessibility.AccessibilityEvent.TYPE_VIEW_SELECTED);
                }
                dismiss();
            });
            DisplayMetrics metrics = getResources().getDisplayMetrics();
            int maxListHeight = Math.min(dp(420), Math.round(metrics.heightPixels * 0.58f));
            int listHeight = Math.max(dp(ROW_HEIGHT_DP),
                    Math.min(maxListHeight, adapter.getCount() * dp(ROW_HEIGHT_DP)));
            panel.addView(list, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, listHeight));

            TextView cancel = new TextView(getContext());
            cancel.setText(android.R.string.cancel);
            cancel.setTextColor(color("widget_picker_action"));
            cancel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            cancel.setTypeface(android.graphics.Typeface.DEFAULT,
                    android.graphics.Typeface.BOLD);
            cancel.setGravity(Gravity.CENTER);
            cancel.setClickable(true);
            cancel.setFocusable(true);
            cancel.setContentDescription(getContext().getString(android.R.string.cancel));
            TypedValue selectable = new TypedValue();
            if (getContext().getTheme().resolveAttribute(
                    android.R.attr.selectableItemBackground, selectable, true)
                    && selectable.resourceId != 0) {
                cancel.setBackgroundResource(selectable.resourceId);
            }
            cancel.setOnClickListener(view -> cancel());
            LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(dp(96), dp(50));
            cancelParams.gravity = Gravity.END;
            cancelParams.setMarginEnd(dp(8));
            panel.addView(cancel, cancelParams);

            setContentView(panel);
        }

        @Override protected void onStart() {
            super.onStart();
            Window window = getWindow();
            if (window == null) return;
            window.setBackgroundDrawableResource(android.R.color.transparent);
            WindowManager.LayoutParams attributes = window.getAttributes();
            int available = getResources().getDisplayMetrics().widthPixels - dp(32);
            attributes.width = Math.min(available, dp(520));
            attributes.height = WindowManager.LayoutParams.WRAP_CONTENT;
            attributes.dimAmount = 0.45f;
            window.setAttributes(attributes);
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        }
    }

    private final class PickerRows extends BaseAdapter {
        private final SpinnerAdapter adapter;
        private final int selectedPosition;

        PickerRows(SpinnerAdapter adapter, int selectedPosition) {
            this.adapter = adapter;
            this.selectedPosition = selectedPosition;
        }

        @Override public int getCount() { return adapter.getCount(); }
        @Override public Object getItem(int position) { return adapter.getItem(position); }
        @Override public long getItemId(int position) { return adapter.getItemId(position); }
        @Override public boolean hasStableIds() { return adapter.hasStableIds(); }

        @Override public View getView(int position, View convertView, ViewGroup parent) {
            LinearLayout row;
            TextView label;
            TextView check;
            if (convertView instanceof LinearLayout) {
                row = (LinearLayout) convertView;
                label = (TextView) row.getChildAt(0);
                check = (TextView) row.getChildAt(1);
            } else {
                row = new LinearLayout(getContext());
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(dp(18), 0, dp(16), 0);
                row.setMinimumHeight(dp(ROW_HEIGHT_DP));

                label = new TextView(getContext());
                label.setTextColor(color("widget_text_primary"));
                label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
                label.setGravity(Gravity.CENTER_VERTICAL);
                label.setMaxLines(2);
                label.setEllipsize(android.text.TextUtils.TruncateAt.END);
                row.addView(label, new LinearLayout.LayoutParams(0,
                        ViewGroup.LayoutParams.MATCH_PARENT, 1f));

                check = new TextView(getContext());
                check.setText("✓");
                check.setTextColor(color("widget_picker_action"));
                check.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
                check.setTypeface(android.graphics.Typeface.DEFAULT,
                        android.graphics.Typeface.BOLD);
                check.setGravity(Gravity.CENTER);
                row.addView(check, new LinearLayout.LayoutParams(dp(36),
                        ViewGroup.LayoutParams.MATCH_PARENT));
            }
            Object item = getItem(position);
            String text = item == null ? "" : item.toString();
            boolean selected = position == selectedPosition;
            label.setText(text);
            check.setVisibility(selected ? View.VISIBLE : View.INVISIBLE);
            row.setBackground(selected
                    ? rounded(color("widget_picker_selected"), dp(12), 0, 0)
                    : rounded(Color.TRANSPARENT, dp(12), 0, 0));
            row.setContentDescription(selected ? text + "，已选中" : text);
            return row;
        }
    }

    private static GradientDrawable rounded(int fill, int radius, int strokeWidth, int stroke) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(radius);
        if (strokeWidth > 0) drawable.setStroke(strokeWidth, stroke);
        return drawable;
    }
}
