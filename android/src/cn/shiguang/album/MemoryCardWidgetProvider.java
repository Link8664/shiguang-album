package cn.shiguang.album;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Size;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Independent "拾光回忆卡片" home-screen widget.
 * Clean Polaroid card stack + punctuated classical poetry + bottom-right micro prev/next/settings +
 * optional scheduled auto-refresh + direct click-to-PhotoViewer deep link.
 */
public final class MemoryCardWidgetProvider extends AppWidgetProvider {
    static final String ACTION_SHUFFLE = "cn.shiguang.album.action.SHUFFLE_MEMORY_CARD";
    static final String ACTION_PREV = "cn.shiguang.album.action.PREV_MEMORY_CARD";
    static final String ACTION_AUTO_REFRESH = "cn.shiguang.album.action.AUTO_REFRESH_MEMORY_CARD";
    static final String ACTION_OPEN_MEMORY_CARD = "cn.shiguang.album.action.OPEN_MEMORY_CARD";

    static final String SOURCE_ALL = "all";
    static final String SOURCE_RECENT = "recent30";
    static final String SOURCE_ON_THIS_DAY = "onthisday";

    private static final String PREFS = "memory_card_widget_settings";
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "memory-card-widget");
        t.setDaemon(true);
        return t;
    });

    private static final String[][] SPRING_POEMS = {
            { "春风得意马蹄疾，一日看尽长安花。", "孟郊" },
            { "人面不知何处去，桃花依旧笑春风。", "崔护" },
            { "竹外桃花三两枝，春江水暖鸭先知。", "苏轼" },
            { "等闲识得东风面，万紫千红总是春。", "朱熹" },
            { "沾衣欲湿杏花雨，吹面不寒杨柳风。", "志南" },
    };
    private static final String[][] SUMMER_POEMS = {
            { "接天莲叶无穷碧，映日荷花别样红。", "杨万里" },
            { "绿树阴浓夏日长，楼台倒影入池塘。", "高骈" },
            { "小荷才露尖尖角，早有蜻蜓立上头。", "杨万里" },
            { "明月别枝惊鹊，清风半夜鸣蝉。", "辛弃疾" },
            { "水满有时观下鹭，草深无处不鸣蛙。", "陆游" },
    };
    private static final String[][] AUTUMN_POEMS = {
            { "自古逢秋悲寂寥，我言秋日胜春朝。", "刘禹锡" },
            { "停车坐爱枫林晚，霜叶红于二月花。", "杜牧" },
            { "一年好景君须记，最是橙黄橘绿时。", "苏轼" },
            { "落霞与孤鹜齐飞，秋水共长天一色。", "王勃" },
            { "空山新雨后，天气晚来秋。", "王维" },
    };
    private static final String[][] WINTER_POEMS = {
            { "晚来天欲雪，能饮一杯无。", "白居易" },
            { "忽如一夜春风来，千树万树梨花开。", "岑参" },
            { "遥知不是雪，为有暗香来。", "王安石" },
            { "柴门闻犬吠，风雪夜归人。", "刘长卿" },
            { "梅须逊雪三分白，雪却输梅一段香。", "卢梅坡" },
    };

    static final class CardConfig {
        final String albumId;
        final String albumName;
        final String sourceMode;
        final boolean showPoem;
        final boolean showMeta;
        final boolean privacyBlur;
        final int seed;
        final int refreshMinutes;

        CardConfig(String albumId, String albumName, String sourceMode, boolean showPoem,
                boolean showMeta, boolean privacyBlur, int seed, int refreshMinutes) {
            this.albumId = (albumId == null || albumId.isEmpty()) ? "all" : albumId;
            this.albumName = albumName == null ? "" : albumName;
            this.sourceMode = sanitizeSource(sourceMode);
            this.showPoem = showPoem;
            this.showMeta = showMeta;
            this.privacyBlur = privacyBlur;
            this.seed = seed;
            this.refreshMinutes = sanitizeRefreshMinutes(refreshMinutes);
        }
    }

    private static final class RenderedCard {
        final Bitmap bitmap;
        final String photoId;

        RenderedCard(Bitmap bitmap, String photoId) {
            this.bitmap = bitmap;
            this.photoId = photoId;
        }
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        updateAsync(context, appWidgetIds, false);
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager,
            int appWidgetId, Bundle newOptions) {
        updateAsync(context, new int[]{ appWidgetId }, false);
    }

    @Override public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences.Editor editor = prefs(context).edit();
        for (int id : appWidgetIds) {
            cancelSchedule(context, id);
            editor.remove("album_" + id)
                    .remove("album_name_" + id)
                    .remove("source_" + id)
                    .remove("poem_" + id)
                    .remove("meta_" + id)
                    .remove("blur_" + id)
                    .remove("seed_" + id)
                    .remove("refresh_min_" + id);
        }
        editor.apply();
    }

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_SHUFFLE.equals(action) || ACTION_PREV.equals(action) || ACTION_AUTO_REFRESH.equals(action)) {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (ownsWidget(context, id)) {
                int current = prefs(context).getInt("seed_" + id, 1);
                int next = ACTION_PREV.equals(action) ? Math.max(0, current - 1) : (current + 1);
                prefs(context).edit().putInt("seed_" + id, next).apply();
                PendingResult pending = goAsync();
                WORKER.execute(() -> {
                    try {
                        updateOneSync(context.getApplicationContext(), id);
                    } finally {
                        pending.finish();
                    }
                });
            }
            return;
        }
        super.onReceive(context, intent);
    }

    public static boolean requestPin(Activity activity) {
        try {
            if (Build.VERSION.SDK_INT < 26) return false;
            AppWidgetManager manager = AppWidgetManager.getInstance(activity);
            if (!manager.isRequestPinAppWidgetSupported()) return false;
            return manager.requestPinAppWidget(
                    new ComponentName(activity, MemoryCardWidgetProvider.class), null, null);
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    static boolean ownsWidget(Context context, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return false;
        int[] ids = widgetIds(context);
        for (int owned : ids) if (owned == id) return true;
        return false;
    }

    static CardConfig loadConfig(Context context, int id) {
        SharedPreferences p = prefs(context);
        int defaultSeed = (int) ((System.currentTimeMillis() / (6L * 60L * 60L * 1000L)) + id * 17L);
        return new CardConfig(
                p.getString("album_" + id, "all"),
                p.getString("album_name_" + id, "所有照片"),
                p.getString("source_" + id, SOURCE_ALL),
                p.getBoolean("poem_" + id, true),
                p.getBoolean("meta_" + id, true),
                p.getBoolean("blur_" + id, false),
                p.getInt("seed_" + id, defaultSeed),
                p.getInt("refresh_min_" + id, 60)
        );
    }

    static void saveConfig(Context context, int id, CardConfig config) {
        prefs(context).edit()
                .putString("album_" + id, config.albumId)
                .putString("album_name_" + id, config.albumName)
                .putString("source_" + id, config.sourceMode)
                .putBoolean("poem_" + id, config.showPoem)
                .putBoolean("meta_" + id, config.showMeta)
                .putBoolean("blur_" + id, config.privacyBlur)
                .putInt("seed_" + id, config.seed)
                .putInt("refresh_min_" + id, config.refreshMinutes)
                .apply();
        scheduleAutoRefresh(context, id, config.refreshMinutes);
    }

    static void refreshOne(Context context, int id) {
        updateAsync(context, new int[]{ id }, false);
    }

    static void refreshAll(Context context) {
        int[] ids = widgetIds(context);
        if (ids.length > 0) updateAsync(context, ids, false);
    }

    private static void scheduleAutoRefresh(Context context, int id, int minutes) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pi = autoRefreshIntent(context, id);
        alarms.cancel(pi);
        if (minutes <= 0) return;
        long intervalMs = minutes * 60L * 1000L;
        long triggerAt = SystemClock.elapsedRealtime() + intervalMs;
        try {
            alarms.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, triggerAt, intervalMs, pi);
        } catch (RuntimeException ignored) { }
    }

    private static void cancelSchedule(Context context, int id) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(autoRefreshIntent(context, id));
    }

    private static void updateAsync(Context context, int[] ids, boolean advanceSeed) {
        if (ids == null || ids.length == 0) return;
        Context app = context.getApplicationContext();
        WORKER.execute(() -> {
            for (int id : ids) {
                if (advanceSeed) {
                    int s = prefs(app).getInt("seed_" + id, 1) + 1;
                    prefs(app).edit().putInt("seed_" + id, s).apply();
                }
                updateOneSync(app, id);
            }
        });
    }

    private static void updateOneSync(Context context, int id) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        CardConfig config = loadConfig(context, id);
        scheduleAutoRefresh(context, id, config.refreshMinutes);
        Bundle options = manager.getAppWidgetOptions(id);
        int widthDp = 300, heightDp = 160;
        if (options != null) {
            boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
            int minW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, widthDp);
            int minH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, heightDp);
            int maxW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, minW);
            int maxH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, minH);
            if (minW > 0 && minH > 0) {
                widthDp = landscape ? Math.max(minW, maxW) : minW;
                heightDp = landscape ? minH : Math.max(minH, maxH);
            }
        }
        RenderedCard rendered = renderCardInternal(context, config, clamp(widthDp - 4, 140, 560), clamp(heightDp - 4, 120, 560));
        try {
            RemoteViews views = new RemoteViews(context.getPackageName(),
                    resource(context, "layout", "memory_card_widget"));
            views.setImageViewBitmap(resource(context, "id", "card_widget_canvas"), rendered.bitmap);
            views.setOnClickPendingIntent(resource(context, "id", "card_widget_canvas"),
                    openPhotoIntent(context, id, rendered.photoId));
            views.setOnClickPendingIntent(resource(context, "id", "card_widget_prev"),
                    stepIntent(context, id, ACTION_PREV, 4));
            views.setOnClickPendingIntent(resource(context, "id", "card_widget_shuffle"),
                    stepIntent(context, id, ACTION_SHUFFLE, 2));
            views.setOnClickPendingIntent(resource(context, "id", "card_widget_settings"),
                    settingsIntent(context, id));
            manager.updateAppWidget(id, views);
        } catch (RuntimeException ignored) {
        } finally {
            rendered.bitmap.recycle();
        }
    }

    /** Renders a live preview bitmap for MemoryCardWidgetConfigActivity. */
    static Bitmap renderPreview(Context context, CardConfig config, int widthDp, int heightDp) {
        return renderCardInternal(context, config, widthDp, heightDp).bitmap;
    }

    private static String editorialSkin(Context context) {
        String skin = context.getSharedPreferences("shiguang-ui", Context.MODE_PRIVATE)
                .getString("theme-skin", "warm");
        if ("book".equals(skin) || "plaque".equals(skin) || "atlas".equals(skin)) return skin;
        return null;
    }

    private static RenderedCard renderCardInternal(Context context, CardConfig config, int widthDp, int heightDp) {
        boolean dark = (context.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        String bookSkin = editorialSkin(context);
        boolean bookTheme = bookSkin != null;
        float density = Math.min(2f, Math.min(680f / Math.max(120, widthDp), 520f / Math.max(120, heightDp)));
        int w = Math.max(200, Math.round(widthDp * density));
        int h = Math.max(160, Math.round(heightDp * density));
        Bitmap bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);

        if (bookTheme) {
            int paperColor = "plaque".equals(bookSkin)
                    ? (dark ? 0xff0d0d0c : 0xfff2efe9)
                    : "atlas".equals(bookSkin)
                            ? (dark ? 0xff10181d : 0xffefece2)
                            : (dark ? 0xff161513 : 0xfff7f4eb);
            canvas.drawColor(paperColor);
        } else {
            int bgTop = dark ? 0xff1a2420 : 0xfff8f3ea;
            int bgBot = dark ? 0xff121a17 : 0xffede5d5;
            Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            bgPaint.setShader(new LinearGradient(0, 0, w, h, bgTop, bgBot, Shader.TileMode.CLAMP));
            canvas.drawRect(0, 0, w, h, bgPaint);
        }

        if (!hasImagePermission(context)) {
            drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "打开拾光并授权相册即可展示精选旧照");
            return new RenderedCard(bitmap, "");
        }

        PhotoLocationCache cache = new PhotoLocationCache(context);
        DeviceLibrary library = new DeviceLibrary(context, cache);
        String chosenPhotoId = "";
        try {
            List<DeviceLibrary.WidgetCardPhoto> candidates = library.widgetCardPhotos(config.albumId, config.sourceMode, 140);
            if (candidates.isEmpty()) {
                drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "当前筛选范围还没有照片");
                return new RenderedCard(bitmap, "");
            }
            int primaryIdx = (int) (((config.seed * 2654435761L) & 0x7fffffffL) % candidates.size());
            DeviceLibrary.WidgetCardPhoto primary = candidates.get(primaryIdx);
            chosenPhotoId = primary.id == null ? "" : primary.id;
            Bitmap primaryThumb = decodeThumb(context, primary.uri, Math.max(380, Math.min(w, h)), config.privacyBlur);
            if (primaryThumb == null) {
                drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "点右下角切换试试另一张");
                return new RenderedCard(bitmap, "");
            }
            try {
                boolean compact = widthDp < 210 && heightDp < 210;
                boolean tall = heightDp >= 220;
                if (bookTheme) {
                    if (compact) {
                        drawBookCompactCard(canvas, w, h, density, dark, primary, primaryThumb, config);
                    } else if (tall) {
                        drawBookLargeCard(canvas, w, h, density, dark, primary, primaryThumb, config);
                    } else {
                        drawBookWideCard(canvas, w, h, density, dark, primary, primaryThumb, config);
                    }
                } else if (compact) {
                    drawCompactCard(canvas, w, h, density, dark, primary, primaryThumb, config);
                } else if (tall) {
                    DeviceLibrary.WidgetCardPhoto second = candidates.size() > 1
                            ? candidates.get((primaryIdx + 1) % candidates.size()) : null;
                    DeviceLibrary.WidgetCardPhoto third = candidates.size() > 2
                            ? candidates.get((primaryIdx + 2) % candidates.size()) : null;
                    Bitmap b2 = second == null ? null : decodeThumb(context, second.uri, 240, config.privacyBlur);
                    Bitmap b3 = third == null ? null : decodeThumb(context, third.uri, 240, config.privacyBlur);
                    try {
                        drawLargeCard(canvas, w, h, density, dark, primary, primaryThumb, b2, b3, config);
                    } finally {
                        if (b2 != null) b2.recycle();
                        if (b3 != null) b3.recycle();
                    }
                } else {
                    drawWideCard(canvas, w, h, density, dark, primary, primaryThumb, config);
                }
            } finally {
                primaryThumb.recycle();
            }
        } catch (Exception unavailable) {
            drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "轻点打开拾光浏览回忆墙");
        } finally {
            library.retire();
            cache.shutdown();
        }
        return new RenderedCard(bitmap, chosenPhotoId);
    }

    private static void drawBookPlaque(Canvas canvas, float x, float y, float d, boolean dark, String label) {
        Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        textPaint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        textPaint.setTextSize(10f * d);
        textPaint.setLetterSpacing(0.12f);
        float tw = textPaint.measureText(label);
        float padX = 6.5f * d;
        float boxH = 16.5f * d;
        Paint box = new Paint(Paint.ANTI_ALIAS_FLAG);
        box.setColor(dark ? 0xffece6d8 : 0xff25231f);
        canvas.drawRoundRect(new RectF(x, y, x + tw + padX * 2f, y + boxH), 1.5f * d, 1.5f * d, box);
        textPaint.setColor(dark ? 0xff161513 : 0xfff7f4eb);
        canvas.drawText(label, x + padX, y + boxH - 4.5f * d, textPaint);
    }

    private static void drawBookSeal(Canvas canvas, float cx, float cy, float d, boolean dark, String text) {
        int save = canvas.save();
        canvas.rotate(-3f, cx, cy);
        float w = 15f * d;
        float h = 21f * d;
        Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
        bg.setColor(dark ? 0xffd65547 : 0xffac392d);
        canvas.drawRoundRect(new RectF(cx - w / 2f, cy - h / 2f, cx + w / 2f, cy + h / 2f), 1.5f * d, 1.5f * d, bg);
        Paint tp = new Paint(Paint.ANTI_ALIAS_FLAG);
        tp.setColor(0xfff7f4eb);
        tp.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        tp.setTextSize(7.5f * d);
        tp.setTextAlign(Paint.Align.CENTER);
        String s = text != null && text.length() >= 2 ? text.substring(0, 2) : "拾光";
        canvas.drawText(s.substring(0, 1), cx, cy - 1.2f * d, tp);
        canvas.drawText(s.substring(1, 2), cx, cy + 7.2f * d, tp);
        canvas.restoreToCount(save);
    }

    private static void drawBookFramedPhoto(Canvas canvas, Bitmap img, RectF frame, float d, boolean dark) {
        Paint paper = new Paint(Paint.ANTI_ALIAS_FLAG);
        paper.setColor(dark ? 0xff24211d : 0xfffbf9f3);
        canvas.drawRoundRect(frame, 2f * d, 2f * d, paper);
        float inset = 3.5f * d;
        RectF inner = new RectF(frame.left + inset, frame.top + inset, frame.right - inset, frame.bottom - inset);
        drawCoverPhoto(canvas, img, inner, 1f * d);
        Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
        border.setStyle(Paint.Style.STROKE);
        border.setStrokeWidth(1f * d);
        border.setColor(dark ? 0x33ece6d8 : 0x3025231f);
        canvas.drawRoundRect(frame, 2f * d, 2f * d, border);
    }

    private static void drawBookCompactCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        float pad = 8f * d;
        float foot = cfg.showMeta ? 24f * d : pad;
        RectF frame = new RectF(pad, pad, w - pad, h - foot);
        drawBookFramedPhoto(canvas, img, frame, d, dark);
        drawBookPlaque(canvas, pad + 6f * d, pad + 6f * d, d, dark, "拾光");
        drawBookSeal(canvas, frame.right - 12f * d, frame.top + 15f * d, d, dark, seasonLabel(photo.takenAt));
        if (cfg.showMeta) {
            Paint tp = new Paint(Paint.ANTI_ALIAS_FLAG);
            tp.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
            tp.setColor(dark ? 0xffece6d8 : 0xff25231f);
            tp.setTextSize(10f * d);
            canvas.drawText(formatDateShort(photo.takenAt), pad, h - 8f * d, tp);
        }
    }

    private static void drawBookWideCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        float pad = 12f * d;
        float photoH = h - pad * 2f;
        float photoW = Math.min(w * 0.42f, photoH * 0.92f);
        RectF frame = new RectF(pad, pad, pad + photoW, pad + photoH);
        drawBookFramedPhoto(canvas, img, frame, d, dark);
        drawBookSeal(canvas, frame.right - 12f * d, frame.top + 15f * d, d, dark, seasonLabel(photo.takenAt));

        float colLeft = frame.right + 14f * d;
        float colWidth = Math.max(70f, w - pad - colLeft);
        String plaqueLabel = SOURCE_ON_THIS_DAY.equals(cfg.sourceMode) ? "历年今日" : "拾光";
        drawBookPlaque(canvas, colLeft, pad + 2f * d, d, dark, plaqueLabel);

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (cfg.showPoem) {
            String[] poem = pickPoem(photo.takenAt, cfg.seed);
            List<String> lines = splitPoetryLines(poem[0]);
            float poemStartY = pad + 37f * d;
            float lineHeight = 18.5f * d;
            Paint rule = new Paint(Paint.ANTI_ALIAS_FLAG);
            rule.setColor(dark ? 0xffd65547 : 0xffac392d);
            float ruleBottom = poemStartY + (Math.min(3, lines.size()) - 1) * lineHeight + 3f * d;
            canvas.drawRect(colLeft, poemStartY - 10f * d, colLeft + 2f * d, ruleBottom, rule);

            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.NORMAL));
            paint.setColor(dark ? 0xffece6d8 : 0xff25231f);
            paint.setTextSize(12.5f * d);
            paint.setLetterSpacing(0.05f);
            float textX = colLeft + 8f * d;
            float curY = poemStartY;
            int drawn = 0;
            for (String clause : lines) {
                if (drawn >= 3) break;
                curY = drawWrappedText(canvas, clause, textX, curY, colWidth - 8f * d, lineHeight, 3 - drawn, paint);
                drawn++;
            }
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0xff9f988a : 0xff6c675d);
            paint.setTextSize(9f * d);
            canvas.drawText("— " + poem[1], textX, curY + 2f * d, paint);
        }

        if (cfg.showMeta) {
            Paint divider = new Paint(Paint.ANTI_ALIAS_FLAG);
            divider.setColor(dark ? 0x26ece6d8 : 0x2625231f);
            canvas.drawLine(colLeft, h - 28f * d, w - pad, h - 28f * d, divider);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
            paint.setColor(dark ? 0xffece6d8 : 0xff25231f);
            paint.setTextSize(10.5f * d);
            canvas.drawText(formatDateFull(photo.takenAt), colLeft, h - 13f * d, paint);
        }
    }

    private static void drawBookLargeCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        float pad = 14f * d;
        drawBookPlaque(canvas, pad, pad, d, dark, SOURCE_ON_THIS_DAY.equals(cfg.sourceMode) ? "历年今日" : "拾光");
        drawBookSeal(canvas, w - pad - 9f * d, pad + 10f * d, d, dark, seasonLabel(photo.takenAt));

        float frameTop = pad + 24f * d;
        float frameH = h * 0.54f;
        RectF frame = new RectF(pad, frameTop, w - pad, frameTop + frameH);
        drawBookFramedPhoto(canvas, img, frame, d, dark);

        float textY = frame.bottom + 18f * d;
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (cfg.showPoem) {
            String[] poem = pickPoem(photo.takenAt, cfg.seed);
            List<String> lines = splitPoetryLines(poem[0]);
            Paint rule = new Paint(Paint.ANTI_ALIAS_FLAG);
            rule.setColor(dark ? 0xffd65547 : 0xffac392d);
            canvas.drawRect(pad, textY - 11f * d, pad + 2f * d, textY + (Math.min(2, lines.size()) - 1) * 19f * d + 3f * d, rule);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.NORMAL));
            paint.setColor(dark ? 0xffece6d8 : 0xff25231f);
            paint.setTextSize(13f * d);
            paint.setLetterSpacing(0.05f);
            float curY = textY;
            for (int i = 0; i < Math.min(2, lines.size()); i++) {
                curY = drawWrappedText(canvas, lines.get(i), pad + 9f * d, curY, w - pad * 2f - 9f * d, 19f * d, 1, paint);
            }
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0xff9f988a : 0xff6c675d);
            paint.setTextSize(9.5f * d);
            canvas.drawText("— " + poem[1], pad + 9f * d, curY + 2f * d, paint);
        }
        if (cfg.showMeta) {
            Paint divider = new Paint(Paint.ANTI_ALIAS_FLAG);
            divider.setColor(dark ? 0x26ece6d8 : 0x2625231f);
            canvas.drawLine(pad, h - 28f * d, w - pad, h - 28f * d, divider);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
            paint.setColor(dark ? 0xffece6d8 : 0xff25231f);
            paint.setTextSize(11f * d);
            canvas.drawText(formatDateFull(photo.takenAt), pad, h - 12f * d, paint);
        }
    }

    /** Full-bleed heavily blurred bokeh wash + warm archival paper veil — zero hard vertical seams. */
    private static void drawSeamlessAmbientBackdrop(Canvas canvas, int w, int h, Bitmap img, boolean dark) {
        Bitmap tiny = Bitmap.createScaledBitmap(img, 20, 20, true);
        try {
            Paint bokeh = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            bokeh.setAlpha(dark ? 78 : 66);
            drawCoverPhoto(canvas, tiny, new RectF(0, 0, w, h), 0f, bokeh);
        } finally {
            tiny.recycle();
        }
        Paint veil = new Paint(Paint.ANTI_ALIAS_FLAG);
        int leftTint = dark ? 0xd2141d1a : 0xd6f6f0e4;
        int rightTint = dark ? 0xeb141d1a : 0xecf5efe3;
        veil.setShader(new LinearGradient(0, 0, w, h, leftTint, rightTint, Shader.TileMode.CLAMP));
        canvas.drawRect(0, 0, w, h, veil);
    }

    private static void drawCompactCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        drawCoverPhoto(canvas, img, new RectF(0, 0, w, h), 0f);
        Paint scrim = new Paint(Paint.ANTI_ALIAS_FLAG);
        scrim.setShader(new LinearGradient(0, h * 0.45f, 0, h, 0x00000000, 0xc2101a16, Shader.TileMode.CLAMP));
        canvas.drawRect(0, h * 0.45f, w, h, scrim);
        if (cfg.showMeta) {
            Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
            text.setColor(0xffffffff);
            text.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
            text.setTextSize(12.5f * d);
            canvas.drawText(formatDateShort(photo.takenAt), 11f * d, h - 22f * d, text);
            text.setTypeface(Typeface.DEFAULT);
            text.setTextSize(9f * d);
            text.setColor(0xdde8f2ec);
            canvas.drawText(seasonLabel(photo.takenAt), 11f * d, h - 9f * d, text);
        }
    }

    private static void drawWideCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        drawSeamlessAmbientBackdrop(canvas, w, h, img, dark);

        // Left Polaroid card stack (subtle peeking back card + tilted front Polaroid).
        float cardH = h - 22f * d;
        float cardW = Math.min(w * 0.40f, cardH * 0.84f);
        float cardLeft = 14f * d;
        float cardTop = (h - cardH) / 2f;
        drawBackCardEdge(canvas, cardLeft + 5f * d, cardTop + 1f * d, cardW, cardH, 3.2f, d, dark);
        drawPolaroid(canvas, img, cardLeft, cardTop, cardW, cardH, -2.2f, d, dark);

        // Clean right editorial column — top-right is 100% unobstructed!
        float colLeft = cardLeft + cardW + 20f * d;
        float colRight = w - 14f * d;
        float colWidth = Math.max(70f, colRight - colLeft);

        // Subtle archival eyebrow label.
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(dark ? 0xff97c7b1 : 0xff2f6650);
        paint.setTextSize(9.5f * d);
        paint.setLetterSpacing(0.08f);
        paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        String tag = SOURCE_ON_THIS_DAY.equals(cfg.sourceMode) ? "历年今日" : "拾光 · " + seasonLabel(photo.takenAt);
        canvas.drawText(tag, colLeft, 22f * d, paint);

        if (cfg.showPoem) {
            String[] poem = pickPoem(photo.takenAt, cfg.seed);
            List<String> lines = splitPoetryLines(poem[0]);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.NORMAL));
            paint.setColor(dark ? 0xfff4f1e8 : 0xff1d2d26);
            paint.setTextSize(13f * d);
            paint.setLetterSpacing(0.05f);
            float lineHeight = 19.5f * d;
            float poemStartY = lines.size() <= 2 ? 48f * d : 42f * d;

            // Delicate vertical rule beside the couplet.
            Paint rule = new Paint(Paint.ANTI_ALIAS_FLAG);
            rule.setColor(dark ? 0x6697c7b1 : 0x552f6650);
            float ruleTop = poemStartY - 11f * d;
            float ruleBottom = poemStartY + (Math.min(3, lines.size()) - 1) * lineHeight + 4f * d;
            canvas.drawRoundRect(new RectF(colLeft, ruleTop, colLeft + 2.2f * d, ruleBottom), 1.5f * d, 1.5f * d, rule);

            float textX = colLeft + 9f * d;
            float curY = poemStartY;
            int drawn = 0;
            for (String clause : lines) {
                if (drawn >= 3) break;
                curY = drawWrappedText(canvas, clause, textX, curY, colWidth - 9f * d, lineHeight, 3 - drawn, paint);
                drawn++;
            }
            paint.setTypeface(Typeface.DEFAULT);
            paint.setLetterSpacing(0.03f);
            paint.setColor(dark ? 0x99d6ded8 : 0x994a5e56);
            paint.setTextSize(9.5f * d);
            canvas.drawText("— " + poem[1], textX, curY + 2f * d, paint);
        }

        // Bottom-left date footer (aligned cleanly beside the bottom-right micro controls).
        if (cfg.showMeta) {
            paint.setTypeface(Typeface.DEFAULT);
            paint.setLetterSpacing(0.02f);
            paint.setColor(dark ? 0xffdce6e1 : 0xff243931);
            paint.setTextSize(10.5f * d);
            paint.setFakeBoldText(true);
            canvas.drawText(formatDateFull(photo.takenAt), colLeft, h - 14f * d, paint);
            paint.setFakeBoldText(false);
        }
    }

    private static void drawLargeCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap primary, Bitmap b2, Bitmap b3, CardConfig cfg) {
        drawSeamlessAmbientBackdrop(canvas, w, h, primary, dark);
        float heroH = h * 0.56f;
        float heroW = Math.min(w * 0.54f, heroH * 0.86f);
        if (b2 != null) {
            drawPolaroid(canvas, b2, w - heroW * 0.72f - 14f * d, 30f * d, heroW * 0.62f, heroH * 0.68f, 6.2f, d, dark);
        }
        if (b3 != null) {
            drawPolaroid(canvas, b3, w - heroW * 0.56f - 20f * d, heroH * 0.42f + 16f * d, heroW * 0.54f, heroH * 0.58f, -4.2f, d, dark);
        }
        drawPolaroid(canvas, primary, 18f * d, 18f * d, heroW, heroH, -2.0f, d, dark);

        float textTop = heroH + 38f * d;
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (cfg.showPoem) {
            String[] poem = pickPoem(photo.takenAt, cfg.seed);
            List<String> lines = splitPoetryLines(poem[0]);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.NORMAL));
            paint.setColor(dark ? 0xfff3f0e7 : 0xff1d2c26);
            paint.setTextSize(13.5f * d);
            paint.setLetterSpacing(0.05f);
            float curY = textTop;
            for (int i = 0; i < Math.min(2, lines.size()); i++) {
                curY = drawWrappedText(canvas, lines.get(i), 18f * d, curY, w - 36f * d, 20f * d, 1, paint);
            }
            paint.setTypeface(Typeface.DEFAULT);
            paint.setLetterSpacing(0.02f);
            paint.setColor(dark ? 0x99d6ded8 : 0x994a5e56);
            paint.setTextSize(10f * d);
            canvas.drawText("— " + poem[1], 18f * d, curY + 3f * d, paint);
        }
        if (cfg.showMeta) {
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0xffdce6e1 : 0xff253b33);
            paint.setTextSize(11f * d);
            paint.setFakeBoldText(true);
            String meta = formatDateFull(photo.takenAt) + " · " + seasonLabel(photo.takenAt);
            canvas.drawText(meta, 18f * d, h - 14f * d, paint);
        }
    }

    private static void drawBackCardEdge(Canvas canvas, float left, float top, float width, float height,
            float degrees, float d, boolean dark) {
        int save = canvas.save();
        canvas.rotate(degrees, left + width / 2f, top + height / 2f);
        Paint card = new Paint(Paint.ANTI_ALIAS_FLAG);
        card.setColor(dark ? 0x8824302c : 0xccefe8da);
        canvas.drawRoundRect(new RectF(left, top, left + width, top + height), 7.5f * d, 7.5f * d, card);
        Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
        border.setStyle(Paint.Style.STROKE);
        border.setStrokeWidth(1f * d);
        border.setColor(dark ? 0x44ffffff : 0x55a89f8e);
        canvas.drawRoundRect(new RectF(left, top, left + width, top + height), 7.5f * d, 7.5f * d, border);
        canvas.restoreToCount(save);
    }

    private static void drawPolaroid(Canvas canvas, Bitmap img, float left, float top, float width, float height,
            float degrees, float d, boolean dark) {
        int save = canvas.save();
        canvas.rotate(degrees, left + width / 2f, top + height / 2f);
        float pad = 5f * d;
        float bottomPad = 13f * d;
        RectF paper = new RectF(left, top, left + width, top + height);
        Paint shadow = new Paint(Paint.ANTI_ALIAS_FLAG);
        shadow.setColor(dark ? 0x88000000 : 0x2b1b2620);
        canvas.drawRoundRect(new RectF(left + 1.5f * d, top + 3.5f * d, left + width + 2f * d, top + height + 4.5f * d),
                8f * d, 8f * d, shadow);

        Paint frame = new Paint(Paint.ANTI_ALIAS_FLAG);
        frame.setColor(dark ? 0xff2a3531 : 0xfffffdf8);
        canvas.drawRoundRect(paper, 7.5f * d, 7.5f * d, frame);

        RectF photoRect = new RectF(left + pad, top + pad, left + width - pad, top + height - bottomPad);
        drawCoverPhoto(canvas, img, photoRect, 4.5f * d);
        canvas.restoreToCount(save);
    }

    private static void drawCoverPhoto(Canvas canvas, Bitmap img, RectF dst, float radius) {
        drawCoverPhoto(canvas, img, dst, radius, new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG));
    }

    private static void drawCoverPhoto(Canvas canvas, Bitmap img, RectF dst, float radius, Paint paint) {
        int save = canvas.save();
        if (radius > 0f) {
            Path clip = new Path();
            clip.addRoundRect(dst, radius, radius, Path.Direction.CW);
            canvas.clipPath(clip);
        } else {
            canvas.clipRect(dst);
        }
        float bw = img.getWidth(), bh = img.getHeight();
        float scale = Math.max(dst.width() / bw, dst.height() / bh);
        float sw = dst.width() / scale, sh = dst.height() / scale;
        Rect src = new Rect(Math.round((bw - sw) / 2f), Math.round((bh - sh) / 2f),
                Math.round((bw + sw) / 2f), Math.round((bh + sh) / 2f));
        canvas.drawBitmap(img, src, dst, paint);
        canvas.restoreToCount(save);
    }

    /** Splits classical Chinese couplets cleanly at punctuation so no awkward dangling characters wrap. */
    private static List<String> splitPoetryLines(String text) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            cur.append(c);
            if (c == '，' || c == '。' || c == '；' || c == '？' || c == '！') {
                String line = cur.toString().trim();
                if (!line.isEmpty()) out.add(line);
                cur.setLength(0);
            }
        }
        String tail = cur.toString().trim();
        if (!tail.isEmpty()) out.add(tail);
        if (out.isEmpty()) out.add(text);
        return out;
    }

    private static float drawWrappedText(Canvas canvas, String text, float x, float y, float maxWidth,
            float lineHeight, int maxLines, Paint paint) {
        int start = 0, lines = 0;
        float curY = y;
        while (start < text.length() && lines < maxLines) {
            int count = paint.breakText(text, start, text.length(), true, maxWidth, null);
            if (count <= 0) break;
            String line = text.substring(start, start + count);
            if (lines == maxLines - 1 && start + count < text.length() && line.length() > 1) {
                line = line.substring(0, line.length() - 1) + "…";
            }
            canvas.drawText(line, x, curY, paint);
            curY += lineHeight;
            start += count;
            lines++;
        }
        return curY;
    }

    private static void drawEmptyMessage(Canvas canvas, int w, int h, float d, boolean dark, String title, String desc) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setTextAlign(Paint.Align.CENTER);
        p.setColor(dark ? 0xffeef4f0 : 0xff1e352d);
        p.setTextSize(15f * d);
        p.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        canvas.drawText(title, w / 2f, h * 0.46f, p);
        p.setTypeface(Typeface.DEFAULT);
        p.setColor(dark ? 0xaad4ded8 : 0xaa4f655c);
        p.setTextSize(11f * d);
        canvas.drawText(desc, w / 2f, h * 0.46f + 22f * d, p);
    }

    private static Bitmap decodeThumb(Context context, Uri uri, int edge, boolean privacyBlur) {
        try {
            int target = privacyBlur ? 28 : Math.min(720, Math.max(220, edge));
            Bitmap loaded = context.getContentResolver().loadThumbnail(uri, new Size(target, target), null);
            if (!privacyBlur || loaded == null) return loaded;
            Bitmap soft = Bitmap.createScaledBitmap(loaded, Math.max(120, edge / 2), Math.max(120, edge / 2), true);
            loaded.recycle();
            return soft;
        } catch (Exception unavailable) {
            return null;
        }
    }

    private static String[] pickPoem(long takenAt, int seed) {
        Calendar cal = Calendar.getInstance();
        if (takenAt > 0L) cal.setTimeInMillis(takenAt);
        int month = cal.get(Calendar.MONTH) + 1;
        String[][] pool = (month >= 3 && month <= 5) ? SPRING_POEMS
                : (month >= 6 && month <= 8) ? SUMMER_POEMS
                : (month >= 9 && month <= 11) ? AUTUMN_POEMS : WINTER_POEMS;
        return pool[Math.abs(seed) % pool.length];
    }

    private static String seasonLabel(long takenAt) {
        Calendar cal = Calendar.getInstance();
        if (takenAt > 0L) cal.setTimeInMillis(takenAt);
        int month = cal.get(Calendar.MONTH) + 1;
        if (month >= 3 && month <= 5) return "春";
        if (month >= 6 && month <= 8) return "夏";
        if (month >= 9 && month <= 11) return "秋";
        return "冬";
    }

    private static String formatDateFull(long takenAt) {
        if (takenAt <= 0L) return "旧日拾光";
        return new SimpleDateFormat("yyyy.MM.dd", Locale.CHINA).format(new Date(takenAt));
    }

    private static String formatDateShort(long takenAt) {
        if (takenAt <= 0L) return "拾光";
        return new SimpleDateFormat("yyyy.MM", Locale.CHINA).format(new Date(takenAt));
    }

    private static boolean hasImagePermission(Context context) {
        if (Build.VERSION.SDK_INT < 33) {
            return context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        }
        if (context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        return Build.VERSION.SDK_INT >= 34
                && context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED;
    }

    private static PendingIntent openPhotoIntent(Context context, int id, String photoId) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(ACTION_OPEN_MEMORY_CARD)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (photoId != null && !photoId.isEmpty()) {
            intent.putExtra(PhotoWidgetProvider.EXTRA_PHOTO_ID, photoId);
        }
        intent.setData(Uri.parse("shiguang://widget/memory-card/" + id + "/" + Uri.encode(photoId == null ? "" : photoId)));
        return PendingIntent.getActivity(context, id * 20 + 1, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent stepIntent(Context context, int id, String action, int slot) {
        Intent intent = new Intent(context, MemoryCardWidgetProvider.class)
                .setAction(action)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("shiguang://widget/memory-card/" + slot + "/" + id));
        return PendingIntent.getBroadcast(context, id * 20 + slot, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent autoRefreshIntent(Context context, int id) {
        return stepIntent(context, id, ACTION_AUTO_REFRESH, 5);
    }

    private static PendingIntent settingsIntent(Context context, int id) {
        Intent intent = new Intent(context, MemoryCardWidgetConfigActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("shiguang://widget/memory-card-settings/" + id));
        return PendingIntent.getActivity(context, id * 20 + 3, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String sanitizeSource(String value) {
        if (SOURCE_RECENT.equals(value) || SOURCE_ON_THIS_DAY.equals(value)) return value;
        return SOURCE_ALL;
    }

    static int sanitizeRefreshMinutes(int minutes) {
        if (minutes == 0 || minutes == 30 || minutes == 60 || minutes == 180 || minutes == 1440) return minutes;
        return 60;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static int[] widgetIds(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(
                new ComponentName(context, MemoryCardWidgetProvider.class));
    }

    private static int resource(Context context, String type, String name) {
        int id = context.getResources().getIdentifier(name, type, context.getPackageName());
        if (id == 0) throw new IllegalStateException("Missing resource: " + type + "/" + name);
        return id;
    }

    private static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }
}
