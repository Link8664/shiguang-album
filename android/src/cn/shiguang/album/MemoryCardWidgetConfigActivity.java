package cn.shiguang.album;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.ImageView;
import android.widget.RadioGroup;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** Live-preview configuration activity for the independent Memory Card home-screen widget. */
public final class MemoryCardWidgetConfigActivity extends Activity {
    private static final class AlbumChoice {
        final String id;
        final String name;
        final String label;

        AlbumChoice(String id, String name, String label) {
            this.id = id;
            this.name = name;
            this.label = label;
        }

        @Override public String toString() { return label; }
    }

    private static final class IntervalChoice {
        final int minutes;
        final String label;

        IntervalChoice(int minutes, String label) {
            this.minutes = minutes;
            this.label = label;
        }

        @Override public String toString() { return label; }
    }

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private int currentSeed = 7;
    private final ExecutorService loader = Executors.newSingleThreadExecutor();
    private final ExecutorService previewExecutor = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final AtomicInteger previewSeq = new AtomicInteger();
    private final List<AlbumChoice> albumChoices = new ArrayList<>();
    private final List<IntervalChoice> intervalChoices = new ArrayList<>();
    private Spinner albumSpinner;
    private Spinner intervalSpinner;
    private RadioGroup sourceGroup;
    private CheckBox showPoemBox;
    private CheckBox showMetaBox;
    private CheckBox privacyBlurBox;
    private ImageView previewImage;
    private Bitmap lastPreview;
    private final Runnable previewTask = this::renderLivePreview;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        setContentView(resource("layout", "memory_card_widget_config"));
        appWidgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID);
        if (!MemoryCardWidgetProvider.ownsWidget(this, appWidgetId)) {
            finish();
            return;
        }

        MemoryCardWidgetProvider.CardConfig current = MemoryCardWidgetProvider.loadConfig(this, appWidgetId);
        currentSeed = current.seed;
        albumSpinner = findViewById(resource("id", "card_album_spinner"));
        intervalSpinner = findViewById(resource("id", "card_interval_spinner"));
        sourceGroup = findViewById(resource("id", "card_source_group"));
        showPoemBox = findViewById(resource("id", "card_show_poem"));
        showMetaBox = findViewById(resource("id", "card_show_meta"));
        privacyBlurBox = findViewById(resource("id", "card_privacy_blur"));
        previewImage = findViewById(resource("id", "card_preview_image"));

        albumChoices.add(new AlbumChoice("all", "所有照片", "所有照片"));
        bindAlbumAdapter(current.albumId);

        intervalChoices.add(new IntervalChoice(30, "每 30 分钟随机刷新"));
        intervalChoices.add(new IntervalChoice(60, "每 1 小时随机刷新"));
        intervalChoices.add(new IntervalChoice(180, "每 3 小时随机刷新"));
        intervalChoices.add(new IntervalChoice(1440, "每天刷新一次"));
        intervalChoices.add(new IntervalChoice(0, "仅手动翻抽（不定时刷新）"));
        bindIntervalAdapter(current.refreshMinutes);

        if (MemoryCardWidgetProvider.SOURCE_RECENT.equals(current.sourceMode)) {
            sourceGroup.check(resource("id", "card_source_recent"));
        } else if (MemoryCardWidgetProvider.SOURCE_ON_THIS_DAY.equals(current.sourceMode)) {
            sourceGroup.check(resource("id", "card_source_onthisday"));
        } else {
            sourceGroup.check(resource("id", "card_source_all"));
        }
        showPoemBox.setChecked(current.showPoem);
        showMetaBox.setChecked(current.showMeta);
        privacyBlurBox.setChecked(current.privacyBlur);

        sourceGroup.setOnCheckedChangeListener((g, id) -> schedulePreview(80L));
        showPoemBox.setOnCheckedChangeListener((b, c) -> schedulePreview(60L));
        showMetaBox.setOnCheckedChangeListener((b, c) -> schedulePreview(60L));
        privacyBlurBox.setOnCheckedChangeListener((b, c) -> schedulePreview(60L));
        albumSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) { schedulePreview(80L); }
            @Override public void onNothingSelected(AdapterView<?> parent) { }
        });

        loadAlbumsAsync(current.albumId);
        schedulePreview(50L);

        Button apply = findViewById(resource("id", "card_widget_apply"));
        apply.setOnClickListener(v -> {
            if (!MemoryCardWidgetProvider.ownsWidget(this, appWidgetId)) {
                setResult(RESULT_CANCELED);
                finish();
                return;
            }
            MemoryCardWidgetProvider.saveConfig(this, appWidgetId, currentFormConfig());
            MemoryCardWidgetProvider.refreshOne(this, appWidgetId);
            setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId));
            finish();
        });
    }

    private MemoryCardWidgetProvider.CardConfig currentFormConfig() {
        AlbumChoice album = albumSpinner.getSelectedItem() instanceof AlbumChoice
                ? (AlbumChoice) albumSpinner.getSelectedItem()
                : new AlbumChoice("all", "所有照片", "所有照片");
        IntervalChoice interval = intervalSpinner.getSelectedItem() instanceof IntervalChoice
                ? (IntervalChoice) intervalSpinner.getSelectedItem()
                : new IntervalChoice(60, "每 1 小时随机刷新");
        int checked = sourceGroup.getCheckedRadioButtonId();
        String source = checked == resource("id", "card_source_recent") ? MemoryCardWidgetProvider.SOURCE_RECENT
                : checked == resource("id", "card_source_onthisday") ? MemoryCardWidgetProvider.SOURCE_ON_THIS_DAY
                : MemoryCardWidgetProvider.SOURCE_ALL;
        return new MemoryCardWidgetProvider.CardConfig(
                album.id, album.name, source,
                showPoemBox.isChecked(), showMetaBox.isChecked(), privacyBlurBox.isChecked(),
                currentSeed, interval.minutes);
    }

    private void schedulePreview(long delayMs) {
        ui.removeCallbacks(previewTask);
        ui.postDelayed(previewTask, delayMs);
    }

    private void renderLivePreview() {
        if (isFinishing() || isDestroyed() || previewImage == null) return;
        int seq = previewSeq.incrementAndGet();
        MemoryCardWidgetProvider.CardConfig cfg = currentFormConfig();
        previewExecutor.execute(() -> {
            Bitmap rendered = MemoryCardWidgetProvider.renderPreview(getApplicationContext(), cfg, 320, 172);
            ui.post(() -> {
                if (isFinishing() || isDestroyed() || seq != previewSeq.get()) {
                    rendered.recycle();
                    return;
                }
                previewImage.setImageBitmap(rendered);
                if (lastPreview != null && lastPreview != rendered) lastPreview.recycle();
                lastPreview = rendered;
            });
        });
    }

    private void loadAlbumsAsync(final String selectedId) {
        boolean full = Build.VERSION.SDK_INT < 33
                ? checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
                : checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
        if (!full) return;
        loader.execute(() -> {
            PhotoLocationCache cache = new PhotoLocationCache(getApplicationContext());
            DeviceLibrary library = new DeviceLibrary(getApplicationContext(), cache);
            try {
                DeviceLibrary.WidgetMeta meta = library.widgetMeta();
                ui.post(() -> {
                    if (isFinishing() || isDestroyed() || meta.albums.isEmpty()) return;
                    albumChoices.clear();
                    for (DeviceLibrary.WidgetAlbumOption opt : meta.albums) {
                        albumChoices.add(new AlbumChoice(opt.id, opt.name, opt.name + " (" + opt.count + "张)"));
                    }
                    bindAlbumAdapter(selectedId);
                });
            } catch (Exception ignored) {
            } finally {
                library.retire();
                cache.shutdown();
            }
        });
    }

    private void bindAlbumAdapter(String selectedId) {
        int textColor = getColor(resource("color", "widget_text_primary"));
        ArrayAdapter<AlbumChoice> adapter = new ArrayAdapter<AlbumChoice>(
                this, android.R.layout.simple_spinner_item, albumChoices) {
            @Override public View getView(int pos, View convertView, ViewGroup parent) {
                View v = super.getView(pos, convertView, parent);
                if (v instanceof TextView) ((TextView) v).setTextColor(textColor);
                return v;
            }
            @Override public View getDropDownView(int pos, View convertView, ViewGroup parent) {
                View v = super.getDropDownView(pos, convertView, parent);
                if (v instanceof TextView) ((TextView) v).setTextColor(textColor);
                return v;
            }
        };
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        albumSpinner.setAdapter(adapter);
        for (int i = 0; i < albumChoices.size(); i++) {
            if (albumChoices.get(i).id.equals(selectedId)) {
                albumSpinner.setSelection(i);
                break;
            }
        }
    }

    private void bindIntervalAdapter(int selectedMinutes) {
        int textColor = getColor(resource("color", "widget_text_primary"));
        ArrayAdapter<IntervalChoice> adapter = new ArrayAdapter<IntervalChoice>(
                this, android.R.layout.simple_spinner_item, intervalChoices) {
            @Override public View getView(int pos, View convertView, ViewGroup parent) {
                View v = super.getView(pos, convertView, parent);
                if (v instanceof TextView) ((TextView) v).setTextColor(textColor);
                return v;
            }
            @Override public View getDropDownView(int pos, View convertView, ViewGroup parent) {
                View v = super.getDropDownView(pos, convertView, parent);
                if (v instanceof TextView) ((TextView) v).setTextColor(textColor);
                return v;
            }
        };
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        intervalSpinner.setAdapter(adapter);
        for (int i = 0; i < intervalChoices.size(); i++) {
            if (intervalChoices.get(i).minutes == selectedMinutes) {
                intervalSpinner.setSelection(i);
                break;
            }
        }
    }

    @Override protected void onDestroy() {
        ui.removeCallbacks(previewTask);
        loader.shutdownNow();
        previewExecutor.shutdownNow();
        if (previewImage != null) previewImage.setImageDrawable(null);
        if (lastPreview != null) { lastPreview.recycle(); lastPreview = null; }
        super.onDestroy();
    }

    private int resource(String type, String name) {
        int id = getResources().getIdentifier(name, type, getPackageName());
        if (id == 0) throw new IllegalStateException("Missing resource: " + type + "/" + name);
        return id;
    }
}
