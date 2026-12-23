package cn.shiguang.album;

import android.Manifest;
import android.app.Activity;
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
import android.graphics.Color;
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
import android.util.Size;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Independent home-screen Polaroid Memory Card widget matching Shiguang's card wall aesthetic.
 * Supports 2x2, 4x2, and 4x4 adaptive layouts, instant on-widget "shuffle" without foreground services,
 * seasonal classical poetry, date/city display, and optional privacy blur.
 */
public final class MemoryCardWidgetProvider extends AppWidgetProvider {
    static final String ACTION_SHUFFLE_CARD = "cn.shiguang.album.action.SHUFFLE_CARD_WIDGET";
    static final String ACTION_OPEN_CARD = "cn.shiguang.album.action.OPEN_CARD_WIDGET";
    static final String SOURCE_ALL = "all";
    static final String SOURCE_RECENT = "recent30";
    static final String SOURCE_ON_THIS_DAY = "onthisday";

    private static final String PREFS = "memory_card_widget_settings";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "memory-card-widget");
        t.setDaemon(true);
        return t;
    });

    private static final String[][] SPRING_POEMS = {
            { "春风十里扬州路，卷上珠帘总不如。", "杜牧" },
            { "人面不知何处去，桃花依旧笑春风。", "崔护" },
            { "最是一年春好处，绝胜烟柳满皇都。", "韩愈" },
            { "等闲识得东风面，万紫千红总是春。", "朱熹" },
            { "沾衣欲湿杏花雨，吹面不寒杨柳风。", "志南" },
    };
    private static final String[][] SUMMER_POEMS = {
            { "接天莲叶无穷碧，映日荷花别样红。", "杨万里" },
            { "绿树阴浓夏日长，楼台倒影入池塘。", "高骈" },
            { "小荷才露尖尖角，早有蜻蜓立上头。", "杨万里" },
            { "明月别枝惊鹊，清风半夜鸣蝉。", "辛弃疾" },
            { "水晶帘动微风起，满架蔷薇一院香。", "高骈" },
    };
    private static final String[][] AUTUMN_POEMS = {
            { "空山新雨后，天气晚来秋。", "王维" },
            { "停车坐爱枫林晚，霜叶红于二月花。", "杜牧" },
            { "落霞与孤鹜齐飞，秋水共长天一色。", "王勃" },
            { "一年好景君须记，最是橙黄橘绿时。", "苏轼" },
            { "自古逢秋悲寂寥，我言秋日胜春朝。", "刘禹锡" },
    };
    private static final String[][] WINTER_POEMS = {
            { "晚来天欲雪，能饮一杯无。", "白居易" },
            { "忽如一夜春风来，千树万树梨花开。", "岑参" },
            { "墙角数枝梅，凌寒独自开。", "王安石" },
            { "柴门闻犬吠，风雪夜归人。", "刘长卿" },
            { "孤舟蓑笠翁，独钓寒江雪。", "柳宗元" },
    };

    static final class CardConfig {
        final String albumId;
        final String albumName;
        final String sourceMode;
        final boolean showPoem;
        final boolean showMeta;
        final boolean privacyBlur;
        final int seed;

        CardConfig(String albumId, String albumName, String sourceMode,
                boolean showPoem, boolean showMeta, boolean privacyBlur, int seed) {
            this.albumId = albumId == null || albumId.isEmpty() ? "all" : albumId;
            this.albumName = albumName == null ? "" : albumName;
            this.sourceMode = sanitizeSource(sourceMode);
            this.showPoem = showPoem;
            this.showMeta = showMeta;
            this.privacyBlur = privacyBlur;
            this.seed = seed;
        }
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        updateAsync(context, ids, false);
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        updateAsync(context, new int[] { id }, false);
    }

    @Override public void onDeleted(Context context, int[] ids) {
        SharedPreferences.Editor editor = prefs(context).edit();
        for (int id : ids) {
            editor.remove("album_" + id).remove("album_name_" + id)
                    .remove("source_" + id).remove("poem_" + id)
                    .remove("meta_" + id).remove("blur_" + id).remove("seed_" + id);
        }
        editor.apply();
    }

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_SHUFFLE_CARD.equals(action)) {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (ownsWidget(context, id)) {
                bumpSeed(context, id);
                PendingResult pending = goAsync();
                updateAsync(context, new int[] { id }, pending);
            }
            return;
        }
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(action)) {
            int[] ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
            if (ids == null || ids.length == 0) ids = widgetIds(context);
            PendingResult pending = goAsync();
            updateAsync(context, ids, pending);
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

    public static void refreshAll(Context context) {
        int[] ids = widgetIds(context);
        if (ids.length > 0) updateAsync(context, ids, false);
    }

    static void refreshOne(Context context, int id) {
        updateAsync(context, new int[] { id }, false);
    }

    static boolean ownsWidget(Context context, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return false;
        try {
            android.appwidget.AppWidgetProviderInfo info =
                    AppWidgetManager.getInstance(context).getAppWidgetInfo(id);
            return info != null && new ComponentName(context, MemoryCardWidgetProvider.class)
                    .equals(info.provider);
        } catch (RuntimeException unavailable) {
            return false;
        }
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
                .apply();
    }

    static CardConfig loadConfig(Context context, int id) {
        SharedPreferences p = prefs(context);
        return new CardConfig(
                p.getString("album_" + id, "all"),
                p.getString("album_name_" + id, ""),
                p.getString("source_" + id, SOURCE_ALL),
                p.getBoolean("poem_" + id, true),
                p.getBoolean("meta_" + id, true),
                p.getBoolean("blur_" + id, false),
                p.getInt("seed_" + id, Math.abs(id * 31 + 7)));
    }

    private static void bumpSeed(Context context, int id) {
        SharedPreferences p = prefs(context);
        int next = p.getInt("seed_" + id, 1) + 1 + (int) (System.currentTimeMillis() & 7);
        p.edit().putInt("seed_" + id, next).apply();
    }

    private static void updateAsync(Context context, final int[] ids, boolean unused) {
        updateAsync(context, ids, (PendingResult) null);
    }

    private static void updateAsync(Context context, final int[] ids, final PendingResult pending) {
        if (ids == null || ids.length == 0) {
            if (pending != null) pending.finish();
            return;
        }
        final Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                AppWidgetManager manager = AppWidgetManager.getInstance(app);
                for (int id : ids) {
                    if (!ownsWidget(app, id)) continue;
                    try {
                        CardConfig cfg = loadConfig(app, id);
                        int[] dp = widgetDpSize(app, manager.getAppWidgetOptions(id));
                        Bitmap rendered = renderCard(app, cfg, dp[0], dp[1]);
                        RemoteViews views = new RemoteViews(app.getPackageName(),
                                resource(app, "layout", "memory_card_widget"));
                        views.setImageViewBitmap(resource(app, "id", "card_widget_canvas"), rendered);
                        views.setOnClickPendingIntent(resource(app, "id", "card_widget_canvas"), openIntent(app, id));
                        views.setOnClickPendingIntent(resource(app, "id", "card_widget_shuffle"), shuffleIntent(app, id));
                        views.setOnClickPendingIntent(resource(app, "id", "card_widget_settings"), settingsIntent(app, id));
                        manager.updateAppWidget(id, views);
                        rendered.recycle();
                    } catch (Exception ignored) { }
                }
            } finally {
                if (pending != null) pending.finish();
            }
        });
    }

    static Bitmap renderPreview(Context context, CardConfig config, int widthDp, int heightDp) {
        return renderCard(context.getApplicationContext(), config, widthDp, heightDp);
    }

    private static Bitmap renderCard(Context context, CardConfig config, int widthDp, int heightDp) {
        boolean dark = (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        float density = Math.min(2.2f, Math.min(680f / Math.max(120, widthDp), 520f / Math.max(110, heightDp)));
        int w = Math.max(200, Math.round(widthDp * density));
        int h = Math.max(180, Math.round(heightDp * density));
        Bitmap bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);

        // Warm archival paper background matching Shiguang card wall.
        int bgTop = dark ? 0xff1c2623 : 0xfff7f3ea;
        int bgBot = dark ? 0xff141c1a : 0xffede6d6;
        Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        bgPaint.setShader(new LinearGradient(0, 0, w, h, bgTop, bgBot, Shader.TileMode.CLAMP));
        canvas.drawRect(0, 0, w, h, bgPaint);

        if (!hasImagePermission(context)) {
            drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "打开拾光并授权相册即可展示精选旧照");
            return bitmap;
        }

        PhotoLocationCache cache = new PhotoLocationCache(context);
        DeviceLibrary library = new DeviceLibrary(context, cache);
        try {
            List<DeviceLibrary.WidgetCardPhoto> candidates = library.widgetCardPhotos(config.albumId, config.sourceMode, 120);
            if (candidates.isEmpty()) {
                drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "当前筛选范围还没有照片");
                return bitmap;
            }
            int primaryIdx = (int) (((config.seed * 2654435761L) & 0x7fffffffL) % candidates.size());
            DeviceLibrary.WidgetCardPhoto primary = candidates.get(primaryIdx);
            Bitmap primaryThumb = decodeThumb(context, primary.uri, Math.max(360, Math.min(w, h)), config.privacyBlur);
            if (primaryThumb == null) {
                drawEmptyMessage(canvas, w, h, density, dark, "拾光回忆卡片", "点击右上角刷新试试另一张");
                return bitmap;
            }
            try {
                boolean compact = widthDp < 210 && heightDp < 210;
                boolean tall = heightDp >= 220;
                if (compact) {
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
        return bitmap;
    }

    private static void drawCompactCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        drawCoverPhoto(canvas, img, new RectF(0, 0, w, h), 0f);
        Paint scrim = new Paint(Paint.ANTI_ALIAS_FLAG);
        scrim.setShader(new LinearGradient(0, h * 0.45f, 0, h, 0x00000000, 0xb8101a16, Shader.TileMode.CLAMP));
        canvas.drawRect(0, h * 0.45f, w, h, scrim);
        if (cfg.showMeta) {
            Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
            text.setColor(0xffffffff);
            text.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
            text.setTextSize(13f * d);
            canvas.drawText(formatDateShort(photo.takenAt), 12f * d, h - 22f * d, text);
            text.setTypeface(Typeface.DEFAULT);
            text.setTextSize(9.5f * d);
            text.setColor(0xdde8f2ec);
            canvas.drawText(seasonLabel(photo.takenAt) + (cfg.albumName.isEmpty() ? "" : " · " + cfg.albumName),
                    12f * d, h - 9f * d, text);
        }
    }

    private static void drawWideCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap img, CardConfig cfg) {
        // Ambient color wash behind the Polaroid.
        Paint wash = new Paint(Paint.ANTI_ALIAS_FLAG);
        wash.setAlpha(dark ? 42 : 30);
        drawCoverPhoto(canvas, img, new RectF(-w * 0.1f, -h * 0.1f, w * 0.65f, h * 1.1f), 0f, wash);

        // Left Polaroid card with subtle archival tilt.
        float cardH = h - 24f * d;
        float cardW = Math.min(w * 0.43f, cardH * 0.86f);
        float cardLeft = 14f * d;
        float cardTop = (h - cardH) / 2f;
        drawPolaroid(canvas, img, cardLeft, cardTop, cardW, cardH, -2.6f, d, dark);

        // Right editorial column (leaving top-right space clear for the 2 action buttons).
        float colLeft = cardLeft + cardW + 18f * d;
        float colRight = w - 14f * d;
        float colWidth = Math.max(60f, colRight - colLeft);

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(dark ? 0xff8bb8a4 : 0xff2b634e);
        paint.setTextSize(10f * d);
        paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        String tag = SOURCE_ON_THIS_DAY.equals(cfg.sourceMode) ? "历年今日" : "拾光 · 回忆";
        canvas.drawText(tag, colLeft, 22f * d, paint);

        float textY = 44f * d;
        if (cfg.showPoem) {
            String[] poem = pickPoem(photo.takenAt, cfg.seed);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.NORMAL));
            paint.setColor(dark ? 0xfff2efe6 : 0xff1e2d27);
            paint.setTextSize(12.5f * d);
            textY = drawWrappedText(canvas, poem[0], colLeft, textY, colWidth, 17f * d, 3, paint);
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0x99d6ded8 : 0x994a5e56);
            paint.setTextSize(9.5f * d);
            canvas.drawText("—— " + poem[1], colLeft, textY + 3f * d, paint);
        }

        if (cfg.showMeta) {
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0xffdce6e1 : 0xff253b33);
            paint.setTextSize(11f * d);
            paint.setFakeBoldText(true);
            canvas.drawText(formatDateFull(photo.takenAt), colLeft, h - 22f * d, paint);
            paint.setFakeBoldText(false);
            paint.setColor(dark ? 0xaad0dcd6 : 0xaa50645c);
            paint.setTextSize(9.5f * d);
            String sub = seasonLabel(photo.takenAt)
                    + (cfg.albumName.isEmpty() || "所有照片".equals(cfg.albumName) ? "" : " · " + cfg.albumName);
            canvas.drawText(sub, colLeft, h - 9f * d, paint);
        }
    }

    private static void drawLargeCard(Canvas canvas, int w, int h, float d, boolean dark,
            DeviceLibrary.WidgetCardPhoto photo, Bitmap primary, Bitmap b2, Bitmap b3, CardConfig cfg) {
        float heroH = h * 0.56f;
        float heroW = Math.min(w * 0.56f, heroH * 0.88f);
        if (b2 != null) {
            drawPolaroid(canvas, b2, w - heroW * 0.72f - 14f * d, 46f * d, heroW * 0.62f, heroH * 0.68f, 6.5f, d, dark);
        }
        if (b3 != null) {
            drawPolaroid(canvas, b3, w - heroW * 0.56f - 20f * d, heroH * 0.42f + 22f * d, heroW * 0.54f, heroH * 0.58f, -4.5f, d, dark);
        }
        drawPolaroid(canvas, primary, 18f * d, 18f * d, heroW, heroH, -2.2f, d, dark);

        float textTop = heroH + 38f * d;
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (cfg.showPoem) {
            String[] poem = pickPoem(photo.takenAt, cfg.seed);
            paint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.NORMAL));
            paint.setColor(dark ? 0xfff3f0e7 : 0xff1d2c26);
            paint.setTextSize(13.5f * d);
            textTop = drawWrappedText(canvas, poem[0], 18f * d, textTop, w - 36f * d, 18.5f * d, 2, paint);
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0x99d6ded8 : 0x994a5e56);
            paint.setTextSize(10f * d);
            canvas.drawText("—— " + poem[1], 18f * d, textTop + 4f * d, paint);
        }
        if (cfg.showMeta) {
            paint.setTypeface(Typeface.DEFAULT);
            paint.setColor(dark ? 0xffdce6e1 : 0xff253b33);
            paint.setTextSize(11.5f * d);
            paint.setFakeBoldText(true);
            String meta = formatDateFull(photo.takenAt) + " · " + seasonLabel(photo.takenAt);
            canvas.drawText(meta, 18f * d, h - 14f * d, paint);
        }
    }

    private static void drawPolaroid(Canvas canvas, Bitmap img, float left, float top, float width, float height,
            float degrees, float d, boolean dark) {
        int save = canvas.save();
        canvas.rotate(degrees, left + width / 2f, top + height / 2f);
        float pad = 5.5f * d;
        float bottomPad = 14f * d;
        RectF paper = new RectF(left, top, left + width, top + height);
        Paint shadow = new Paint(Paint.ANTI_ALIAS_FLAG);
        shadow.setColor(dark ? 0x90000000 : 0x331b2620);
        canvas.drawRoundRect(new RectF(left + 1.5f * d, top + 4f * d, left + width + 2f * d, top + height + 5f * d),
                8f * d, 8f * d, shadow);

        Paint frame = new Paint(Paint.ANTI_ALIAS_FLAG);
        frame.setColor(dark ? 0xff2a3531 : 0xfffefcf7);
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
        return pool[Math.abs(seed + cal.get(Calendar.DAY_OF_YEAR)) % pool.length];
    }

    private static String seasonLabel(long takenAt) {
        if (takenAt <= 0L) return "旧时光";
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(takenAt);
        int m = cal.get(Calendar.MONTH) + 1;
        return (m >= 3 && m <= 5) ? "春" : (m >= 6 && m <= 8) ? "夏" : (m >= 9 && m <= 11) ? "秋" : "冬";
    }

    private static String formatDateFull(long takenAt) {
        if (takenAt <= 0L) return "拾光回忆";
        return new SimpleDateFormat("yyyy.MM.dd", Locale.CHINA).format(new Date(takenAt));
    }

    private static String formatDateShort(long takenAt) {
        if (takenAt <= 0L) return "拾光";
        return new SimpleDateFormat("yyyy.MM.dd", Locale.CHINA).format(new Date(takenAt));
    }

    private static int[] widgetDpSize(Context context, Bundle options) {
        boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        int w = 290, h = 150;
        if (options != null) {
            int minW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, w);
            int minH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, h);
            int maxW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, minW);
            int maxH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, minH);
            if (minW > 0 && minH > 0) {
                w = landscape ? Math.max(minW, maxW) : minW;
                h = landscape ? minH : Math.max(minH, maxH);
            }
        }
        return new int[] { Math.max(120, Math.min(720, w)), Math.max(110, Math.min(540, h)) };
    }

    private static boolean hasImagePermission(Context context) {
        if (Build.VERSION.SDK_INT < 33) {
            return context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        }
        return context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                || (Build.VERSION.SDK_INT >= 34
                && context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED);
    }

    private static PendingIntent openIntent(Context context, int id) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(ACTION_OPEN_CARD)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .setData(Uri.parse("shiguang://widget/card/" + id));
        return PendingIntent.getActivity(context, id * 10 + 11, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent shuffleIntent(Context context, int id) {
        Intent intent = new Intent(context, MemoryCardWidgetProvider.class)
                .setAction(ACTION_SHUFFLE_CARD)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("shiguang://widget/card-shuffle/" + id));
        return PendingIntent.getBroadcast(context, id * 10 + 12, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent settingsIntent(Context context, int id) {
        Intent intent = new Intent(context, MemoryCardWidgetConfigActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("shiguang://widget/card-settings/" + id));
        return PendingIntent.getActivity(context, id * 10 + 13, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static int[] widgetIds(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(
                new ComponentName(context, MemoryCardWidgetProvider.class));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String sanitizeSource(String value) {
        if (SOURCE_RECENT.equals(value) || SOURCE_ON_THIS_DAY.equals(value)) return value;
        return SOURCE_ALL;
    }

    private static int resource(Context context, String type, String name) {
        int id = context.getResources().getIdentifier(name, type, context.getPackageName());
        if (id == 0) throw new IllegalStateException("Missing resource: " + type + "/" + name);
        return id;
    }
}
