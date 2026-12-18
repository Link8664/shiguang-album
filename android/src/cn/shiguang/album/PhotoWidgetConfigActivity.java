package cn.shiguang.album;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.RadioGroup;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Per-instance native widget configuration, also opened by the widget gear. */
public final class PhotoWidgetConfigActivity extends Activity {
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

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private final ExecutorService loader = Executors.newSingleThreadExecutor();
    private final List<AlbumChoice> albumChoices = new ArrayList<AlbumChoice>();
    private final List<Integer> yearChoices = new ArrayList<Integer>();
    private List<PhotoWidgetProvider.PlaceOption> placeChoices = new ArrayList<PhotoWidgetProvider.PlaceOption>();
    private Spinner albumSpinner;
    private Spinner yearSpinner;
    private Spinner placeSpinner;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        setContentView(resource("layout", "photo_widget_config"));
        appWidgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID);
        if (!PhotoWidgetProvider.ownsWidget(this, appWidgetId)) {
            finish();
            return;
        }

        final PhotoWidgetProvider.WidgetConfig current = PhotoWidgetProvider.loadConfig(this, appWidgetId);
        albumSpinner = findViewById(resource("id", "widget_album_spinner"));
        yearSpinner = findViewById(resource("id", "widget_year_spinner"));
        placeSpinner = findViewById(resource("id", "widget_place_spinner"));

        albumChoices.add(new AlbumChoice("all", "所有照片", "所有照片"));
        if (!"all".equals(current.albumId) && !current.albumId.isEmpty()) {
            albumChoices.add(missingAlbumChoice(current.albumId));
        }
        bindAlbumAdapter(current.albumId);

        int currentYear = Calendar.getInstance().get(Calendar.YEAR);
        for (int y = currentYear; y >= currentYear - 5; y--) yearChoices.add(y);
        int savedYear = current.period.startsWith("year:") ? parseYear(current.period.substring(5), currentYear) : currentYear;
        if (!yearChoices.contains(savedYear)) yearChoices.add(0, savedYear);
        bindYearAdapter(savedYear);

        placeChoices = PhotoWidgetProvider.placeOptions(this);
        if (!current.placeId.isEmpty() && indexOfPlace(current.placeId) < 0) {
            placeChoices.add(new PhotoWidgetProvider.PlaceOption(
                    current.placeId, "已选地点不可用（请重新选择）", "missing", 0, null, ""));
        }
        bindPlaceAdapter(current.placeId);

        RadioGroup periodGroup = findViewById(resource("id", "widget_period_group"));
        int periodCheckId;
        if (PhotoWidgetProvider.PERIOD_YEAR.equals(current.period)) {
            periodCheckId = resource("id", "widget_period_year");
        } else if (PhotoWidgetProvider.PERIOD_RECENT_30.equals(current.period)) {
            periodCheckId = resource("id", "widget_period_recent");
        } else if (PhotoWidgetProvider.PERIOD_ALL.equals(current.period)) {
            periodCheckId = resource("id", "widget_period_all");
        } else if (current.period.startsWith("year:")) {
            periodCheckId = resource("id", "widget_period_specific_year");
        } else {
            periodCheckId = resource("id", "widget_period_month");
        }
        periodGroup.check(periodCheckId);
        final int specificYearId = resource("id", "widget_period_specific_year");
        yearSpinner.setVisibility(periodCheckId == specificYearId ? View.VISIBLE : View.GONE);
        periodGroup.setOnCheckedChangeListener((group, checkedId) ->
                yearSpinner.setVisibility(checkedId == specificYearId ? View.VISIBLE : View.GONE));

        RadioGroup viewportGroup = findViewById(resource("id", "widget_viewport_group"));
        int viewportCheckId;
        if (PhotoWidgetProvider.VIEWPORT_AREA.equals(current.viewportMode)) {
            viewportCheckId = resource("id", "widget_viewport_area");
        } else if (PhotoWidgetProvider.VIEWPORT_CHINA.equals(current.viewportMode)) {
            viewportCheckId = resource("id", "widget_viewport_china");
        } else if (PhotoWidgetProvider.VIEWPORT_WORLD.equals(current.viewportMode)) {
            viewportCheckId = resource("id", "widget_viewport_world");
        } else {
            viewportCheckId = resource("id", "widget_viewport_auto");
        }
        viewportGroup.check(viewportCheckId);

        final TextView zoomLabel = findViewById(resource("id", "widget_zoom_value"));
        final SeekBar zoomSeek = findViewById(resource("id", "widget_zoom_seek"));
        int initialProgress = Math.max(0, Math.min(12, Math.round((current.zoomScale - 0.6f) / 0.2f)));
        zoomSeek.setProgress(initialProgress);
        updateZoomLabel(zoomLabel, 0.6f + initialProgress * 0.2f);
        zoomSeek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                updateZoomLabel(zoomLabel, 0.6f + progress * 0.2f);
            }
            @Override public void onStartTrackingTouch(SeekBar seekBar) { }
            @Override public void onStopTrackingTouch(SeekBar seekBar) { }
        });

        RadioGroup modeGroup = findViewById(resource("id", "widget_mode_group"));
        int modeCheckId;
        if (PhotoWidgetProvider.MODE_ROUTE.equals(current.mode)) {
            modeCheckId = resource("id", "widget_mode_route");
        } else if (PhotoWidgetProvider.MODE_BOTH.equals(current.mode)) {
            modeCheckId = resource("id", "widget_mode_both");
        } else {
            modeCheckId = resource("id", "widget_mode_heat");
        }
        modeGroup.check(modeCheckId);

        loadDeviceChoicesAsync(current.albumId, savedYear);

        Button apply = findViewById(resource("id", "widget_apply"));
        apply.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View view) {
                if (!PhotoWidgetProvider.ownsWidget(PhotoWidgetConfigActivity.this, appWidgetId)) {
                    setResult(RESULT_CANCELED);
                    finish();
                    return;
                }
                String period = selectedPeriod();
                String mode = selectedMode();
                String viewportMode = selectedViewport();
                float zoomScale = 0.6f + zoomSeek.getProgress() * 0.2f;
                AlbumChoice chosenAlbum = albumSpinner.getSelectedItem() instanceof AlbumChoice
                        ? (AlbumChoice) albumSpinner.getSelectedItem()
                        : new AlbumChoice("all", "所有照片", "所有照片");
                PhotoWidgetProvider.PlaceOption chosenPlace = placeSpinner.getSelectedItem() instanceof PhotoWidgetProvider.PlaceOption
                        ? (PhotoWidgetProvider.PlaceOption) placeSpinner.getSelectedItem()
                        : new PhotoWidgetProvider.PlaceOption("", "", "all", 0, null, "");
                boolean fullImages = hasFullImagePermission();
                boolean fullPlaceAccess = PhotoWidgetProvider.hasFullPhotoLocationPermissions(
                        PhotoWidgetConfigActivity.this);
                String albumName = fullImages || "all".equals(chosenAlbum.id)
                        ? chosenAlbum.name : "";
                String placeName = fullPlaceAccess ? chosenPlace.shortName : "";
                double[] placeBounds = fullPlaceAccess ? chosenPlace.bounds : null;

                PhotoWidgetProvider.WidgetConfig updated = new PhotoWidgetProvider.WidgetConfig(
                        period,
                        chosenAlbum.id,
                        albumName,
                        chosenPlace.id,
                        placeName,
                        placeBounds,
                        viewportMode,
                        zoomScale,
                        mode);
                PhotoWidgetProvider.saveConfig(PhotoWidgetConfigActivity.this, appWidgetId, updated);
                PhotoWidgetProvider.refreshOne(PhotoWidgetConfigActivity.this, appWidgetId);
                Intent result = new Intent().putExtra(
                        AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
                setResult(RESULT_OK, result);
                finish();
            }
        });
    }

    @Override protected void onDestroy() {
        loader.shutdownNow();
        super.onDestroy();
    }

    @Override protected void onResume() {
        super.onResume();
        if (albumSpinner == null || placeSpinner == null) return;
        if (!hasFullImagePermission()) {
            String selectedAlbumId = selectedAlbumId();
            albumChoices.clear();
            albumChoices.add(new AlbumChoice("all", "所有照片", "所有照片"));
            if (!"all".equals(selectedAlbumId)) {
                albumChoices.add(missingAlbumChoice(selectedAlbumId));
            }
            bindAlbumAdapter(selectedAlbumId);
        }
        if (!PhotoWidgetProvider.hasFullPhotoLocationPermissions(this)) {
            Object selected = placeSpinner.getSelectedItem();
            String selectedPlaceId = selected instanceof PhotoWidgetProvider.PlaceOption
                    ? ((PhotoWidgetProvider.PlaceOption) selected).id : "";
            placeChoices = PhotoWidgetProvider.placeOptions(this);
            if (!selectedPlaceId.isEmpty() && indexOfPlace(selectedPlaceId) < 0) {
                placeChoices.add(new PhotoWidgetProvider.PlaceOption(selectedPlaceId,
                        "已选地点不可用（请重新选择）", "missing", 0, null, ""));
            }
            bindPlaceAdapter(selectedPlaceId);
        }
    }

    private void loadDeviceChoicesAsync(final String selectedAlbumId, final int selectedYear) {
        if (!hasFullImagePermission()) return;
        loader.execute(() -> {
            PhotoLocationCache cache = new PhotoLocationCache(getApplicationContext());
            DeviceLibrary library = new DeviceLibrary(getApplicationContext(), cache);
            try {
                final DeviceLibrary.WidgetMeta meta = library.widgetMeta();
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (!hasFullImagePermission()) return;
                    String activeAlbumId = selectedAlbumId();
                    int activeYear = selectedYear();
                    if (!meta.albums.isEmpty()) {
                        albumChoices.clear();
                        for (DeviceLibrary.WidgetAlbumOption option : meta.albums) {
                            albumChoices.add(new AlbumChoice(option.id, option.name,
                                    option.name + " (" + option.count + "张)"));
                        }
                        if (!containsAlbum(activeAlbumId)) {
                            albumChoices.add(missingAlbumChoice(activeAlbumId));
                        }
                        bindAlbumAdapter(activeAlbumId);
                    }
                    if (!meta.years.isEmpty()) {
                        yearChoices.clear();
                        yearChoices.addAll(meta.years);
                        if (!yearChoices.contains(activeYear)) yearChoices.add(activeYear);
                        bindYearAdapter(activeYear);
                    }
                });
            } catch (Exception ignored) {
                // Keep lightweight fallback options if MediaStore metadata cannot be loaded.
            } finally {
                library.retire();
                cache.shutdown();
            }
        });
    }

    private boolean hasFullImagePermission() {
        if (Build.VERSION.SDK_INT < 33) {
            return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES)
                == PackageManager.PERMISSION_GRANTED;
    }

    private AlbumChoice missingAlbumChoice(String albumId) {
        String label = hasFullImagePermission()
                ? "已选相册不可用（请重新选择）"
                : "已选相册不可用（需完整照片权限）";
        return new AlbumChoice(albumId, "", label);
    }

    private boolean containsAlbum(String albumId) {
        for (AlbumChoice choice : albumChoices) {
            if (choice.id.equals(albumId)) return true;
        }
        return false;
    }

    private String selectedAlbumId() {
        Object selected = albumSpinner.getSelectedItem();
        return selected instanceof AlbumChoice ? ((AlbumChoice) selected).id : "all";
    }

    private int selectedYear() {
        Object selected = yearSpinner.getSelectedItem();
        return selected instanceof Integer ? (Integer) selected
                : Calendar.getInstance().get(Calendar.YEAR);
    }

    private void bindAlbumAdapter(String selectedId) {
        ArrayAdapter<AlbumChoice> adapter = readableAdapter(albumChoices);
        albumSpinner.setAdapter(adapter);
        for (int i = 0; i < albumChoices.size(); i++) {
            if (albumChoices.get(i).id.equals(selectedId)) {
                albumSpinner.setSelection(i);
                break;
            }
        }
    }

    private void bindYearAdapter(int selectedYear) {
        ArrayAdapter<Integer> adapter = readableAdapter(yearChoices);
        yearSpinner.setAdapter(adapter);
        int index = yearChoices.indexOf(selectedYear);
        if (index >= 0) yearSpinner.setSelection(index);
    }

    private void bindPlaceAdapter(String selectedId) {
        ArrayAdapter<PhotoWidgetProvider.PlaceOption> adapter = readableAdapter(placeChoices);
        placeSpinner.setAdapter(adapter);
        int index = indexOfPlace(selectedId);
        if (index >= 0) placeSpinner.setSelection(index);
    }

    private <T> ArrayAdapter<T> readableAdapter(List<T> items) {
        final int textColor = getColor(resource("color", "widget_text_primary"));
        ArrayAdapter<T> adapter = new ArrayAdapter<T>(
                this, android.R.layout.simple_spinner_item, items) {
            @Override public View getView(int position, View convertView, ViewGroup parent) {
                View view = super.getView(position, convertView, parent);
                if (view instanceof TextView) ((TextView) view).setTextColor(textColor);
                return view;
            }

            @Override public View getDropDownView(int position, View convertView, ViewGroup parent) {
                View view = super.getDropDownView(position, convertView, parent);
                if (view instanceof TextView) ((TextView) view).setTextColor(textColor);
                return view;
            }
        };
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        return adapter;
    }

    private int indexOfPlace(String placeId) {
        for (int i = 0; i < placeChoices.size(); i++) {
            if (placeChoices.get(i).id.equals(placeId)) return i;
        }
        return -1;
    }

    private String selectedPeriod() {
        RadioGroup group = findViewById(resource("id", "widget_period_group"));
        int id = group.getCheckedRadioButtonId();
        if (id == resource("id", "widget_period_year")) return PhotoWidgetProvider.PERIOD_YEAR;
        if (id == resource("id", "widget_period_recent")) return PhotoWidgetProvider.PERIOD_RECENT_30;
        if (id == resource("id", "widget_period_all")) return PhotoWidgetProvider.PERIOD_ALL;
        if (id == resource("id", "widget_period_specific_year")) {
            Object selected = yearSpinner.getSelectedItem();
            int year = selected instanceof Integer ? (Integer) selected
                    : Calendar.getInstance().get(Calendar.YEAR);
            return "year:" + year;
        }
        return PhotoWidgetProvider.PERIOD_MONTH;
    }

    private String selectedViewport() {
        RadioGroup group = findViewById(resource("id", "widget_viewport_group"));
        int id = group.getCheckedRadioButtonId();
        if (id == resource("id", "widget_viewport_area")) return PhotoWidgetProvider.VIEWPORT_AREA;
        if (id == resource("id", "widget_viewport_china")) return PhotoWidgetProvider.VIEWPORT_CHINA;
        if (id == resource("id", "widget_viewport_world")) return PhotoWidgetProvider.VIEWPORT_WORLD;
        return PhotoWidgetProvider.VIEWPORT_AUTO;
    }

    private String selectedMode() {
        RadioGroup group = findViewById(resource("id", "widget_mode_group"));
        int id = group.getCheckedRadioButtonId();
        if (id == resource("id", "widget_mode_route")) return PhotoWidgetProvider.MODE_ROUTE;
        if (id == resource("id", "widget_mode_both")) return PhotoWidgetProvider.MODE_BOTH;
        return PhotoWidgetProvider.MODE_HEAT;
    }

    private static void updateZoomLabel(TextView view, float zoom) {
        String text = Math.abs(zoom - 1.0f) < 0.05f ? "视角缩放 · 1.0×（标准）"
                : String.format(Locale.CHINA, "视角缩放 · %.1f×", zoom);
        view.setText(text);
    }

    private static int parseYear(String raw, int fallback) {
        try { return Integer.parseInt(raw); } catch (NumberFormatException ignored) { return fallback; }
    }

    private int resource(String type, String name) {
        int id = getResources().getIdentifier(name, type, getPackageName());
        if (id == 0) throw new IllegalStateException("Missing resource: " + type + "/" + name);
        return id;
    }
}
