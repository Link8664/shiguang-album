package cn.shiguang.album;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.GregorianCalendar;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicLong;

/** Local, opt-in birthday view backed by the Android calendar provider. */
final class BirthdayCalendar {
    private static final String PREFERENCES = "birthday-calendar-settings";
    private static final String ENABLED = "enabled";
    private static final int MAX_LABEL_CHARS = 80;
    private static final int MAX_LABELS_PER_DAY = 64;
    private static final int MAX_TOTAL_LABELS = 2_048;
    private static final long RANGE_PADDING_MS = 24L * 60L * 60L * 1_000L;
    private static final AtomicLong GENERATION = new AtomicLong();

    private static final String[] PROJECTION = new String[] {
            CalendarContract.Instances.BEGIN,
            CalendarContract.Instances.END,
            CalendarContract.Instances.ALL_DAY,
            CalendarContract.Instances.TITLE,
            CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
            CalendarContract.Instances.EVENT_TIMEZONE,
            CalendarContract.Instances.STATUS
    };
    private static final String SELECTION = "(" + CalendarContract.Instances.TITLE
            + " LIKE ? OR " + CalendarContract.Instances.TITLE + " LIKE ? OR "
            + CalendarContract.Instances.TITLE + " LIKE ? OR "
            + CalendarContract.Instances.CALENDAR_DISPLAY_NAME + " LIKE ? OR "
            + CalendarContract.Instances.CALENDAR_DISPLAY_NAME + " LIKE ?)";
    private static final String[] SELECTION_ARGS = new String[] {
            "%birthday%", "%生日%", "%诞辰%", "%birthday%", "%生日%"
    };

    private BirthdayCalendar() { }

    static boolean enabled(Context context) {
        Context safeContext = context(context);
        return preferences(safeContext).getBoolean(ENABLED, false)
                && hasReadPermission(safeContext);
    }

    static void setEnabled(Context context, boolean value) {
        Context safeContext = context(context);
        if (value && !hasReadPermission(safeContext)) {
            throw new SecurityException("Calendar read permission is required");
        }
        // apply() updates this process' in-memory preference immediately; no birthday data is stored.
        preferences(safeContext).edit().putBoolean(ENABLED, value).apply();
        GENERATION.incrementAndGet();
    }

    static JSONArray year(Context context, int year) throws Exception {
        if (year < 1 || year > 9_999) {
            throw new IllegalArgumentException("year must be between 1 and 9999");
        }
        Context safeContext = context(context);
        long generation = GENERATION.get();
        requireActive(safeContext, generation);

        TimeZone deviceZone = TimeZone.getDefault();
        long yearStart = startOfYear(year, deviceZone);
        long nextYearStart = startOfYear(year + 1, deviceZone);
        long queryStart = subtractSaturated(yearStart, RANGE_PADDING_MS);
        long queryEnd = addSaturated(nextYearStart, RANGE_PADDING_MS);
        Uri.Builder builder = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(builder, queryStart);
        ContentUris.appendId(builder, queryEnd);

        TreeMap<String, LinkedHashSet<String>> labelsByDate =
                new TreeMap<String, LinkedHashSet<String>>();
        Cursor cursor;
        try {
            cursor = safeContext.getContentResolver().query(builder.build(), PROJECTION,
                    SELECTION, SELECTION_ARGS, CalendarContract.Instances.BEGIN + " ASC");
        } catch (SecurityException denied) {
            throw new SecurityException("Calendar read permission was revoked", denied);
        } catch (IllegalArgumentException unavailable) {
            requireActive(safeContext, generation);
            return new JSONArray();
        } catch (UnsupportedOperationException unavailable) {
            requireActive(safeContext, generation);
            return new JSONArray();
        }
        if (cursor == null) {
            requireActive(safeContext, generation);
            return new JSONArray();
        }

        int totalLabels = 0;
        try {
            int beginColumn = cursor.getColumnIndexOrThrow(CalendarContract.Instances.BEGIN);
            int endColumn = cursor.getColumnIndexOrThrow(CalendarContract.Instances.END);
            int allDayColumn = cursor.getColumnIndexOrThrow(CalendarContract.Instances.ALL_DAY);
            int titleColumn = cursor.getColumnIndexOrThrow(CalendarContract.Instances.TITLE);
            int calendarColumn = cursor.getColumnIndexOrThrow(
                    CalendarContract.Instances.CALENDAR_DISPLAY_NAME);
            int timezoneColumn = cursor.getColumnIndexOrThrow(
                    CalendarContract.Instances.EVENT_TIMEZONE);
            int statusColumn = cursor.getColumnIndexOrThrow(CalendarContract.Instances.STATUS);
            int checked = 0;
            while (cursor.moveToNext()) {
                if ((checked++ & 63) == 0) requireActive(safeContext, generation);
                if (!cursor.isNull(statusColumn)
                        && cursor.getInt(statusColumn) == CalendarContract.Events.STATUS_CANCELED) {
                    continue;
                }
                long begin = cursor.getLong(beginColumn);
                long end = cursor.getLong(endColumn);
                if (begin <= 0L || end <= begin) continue;

                String title = cursor.getString(titleColumn);
                String calendarName = cursor.getString(calendarColumn);
                boolean titleBirthday = isBirthdayText(title);
                boolean birthdayCalendar = isBirthdayCalendar(calendarName);
                if (!titleBirthday && !birthdayCalendar) continue;

                boolean allDay = cursor.getInt(allDayColumn) != 0;
                TimeZone eventZone = allDay ? utc()
                        : eventTimeZone(cursor.getString(timezoneColumn), deviceZone);
                String date = date(begin, eventZone);
                if (dateYear(date) != year) continue;
                String label = birthdayLabel(title, titleBirthday);
                LinkedHashSet<String> labels = labelsByDate.get(date);
                if (totalLabels >= MAX_TOTAL_LABELS) continue;
                if (labels == null) {
                    labels = new LinkedHashSet<String>();
                    labelsByDate.put(date, labels);
                }
                if (labels.size() < MAX_LABELS_PER_DAY && labels.add(label)) {
                    totalLabels++;
                }
            }
        } finally {
            cursor.close();
        }

        requireActive(safeContext, generation);
        JSONArray result = new JSONArray();
        for (Map.Entry<String, LinkedHashSet<String>> entry : labelsByDate.entrySet()) {
            List<String> labels = new ArrayList<String>(entry.getValue());
            Collections.sort(labels, new Comparator<String>() {
                @Override public int compare(String left, String right) {
                    return left.compareTo(right);
                }
            });
            result.put(new JSONObject().put("date", entry.getKey())
                    .put("labels", new JSONArray(labels)));
        }
        requireActive(safeContext, generation);
        return result;
    }

    private static Context context(Context context) {
        if (context == null) throw new IllegalArgumentException("context is required");
        Context applicationContext = context.getApplicationContext();
        return applicationContext != null ? applicationContext : context;
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static boolean hasReadPermission(Context context) {
        return context.checkSelfPermission(Manifest.permission.READ_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
    }

    private static void requireActive(Context context, long generation) {
        if (!preferences(context).getBoolean(ENABLED, false)) {
            throw new IllegalStateException("Calendar birthdays are disabled");
        }
        if (!hasReadPermission(context)) {
            throw new SecurityException("Calendar read permission was revoked");
        }
        if (GENERATION.get() != generation) {
            throw new IllegalStateException("Calendar birthday setting changed during query");
        }
    }

    private static long startOfYear(int year, TimeZone zone) {
        GregorianCalendar calendar = new GregorianCalendar(zone, Locale.ROOT);
        calendar.clear();
        calendar.setLenient(false);
        calendar.set(Calendar.YEAR, year);
        calendar.set(Calendar.MONTH, Calendar.JANUARY);
        calendar.set(Calendar.DAY_OF_MONTH, 1);
        return calendar.getTimeInMillis();
    }

    private static long subtractSaturated(long value, long amount) {
        return value < Long.MIN_VALUE + amount ? Long.MIN_VALUE : value - amount;
    }

    private static long addSaturated(long value, long amount) {
        return value > Long.MAX_VALUE - amount ? Long.MAX_VALUE : value + amount;
    }

    private static TimeZone utc() {
        return TimeZone.getTimeZone("UTC");
    }

    private static TimeZone eventTimeZone(String id, TimeZone fallback) {
        if (id == null || id.trim().isEmpty()) return fallback;
        String clean = id.trim();
        TimeZone zone = TimeZone.getTimeZone(clean);
        if ("GMT".equals(zone.getID()) && !clean.equalsIgnoreCase("GMT")
                && !clean.equalsIgnoreCase("UTC") && !clean.toUpperCase(Locale.ROOT).startsWith("GMT")) {
            return fallback;
        }
        return zone;
    }

    private static String date(long millis, TimeZone zone) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        format.setTimeZone(zone);
        return format.format(millis);
    }

    private static int dateYear(String date) {
        if (date.length() < 4) return -1;
        try {
            return Integer.parseInt(date.substring(0, 4));
        } catch (NumberFormatException invalid) {
            return -1;
        }
    }

    private static boolean isBirthdayText(String value) {
        if (value == null) return false;
        String lower = value.toLowerCase(Locale.ROOT);
        return lower.contains("birthday") || value.contains("生日") || value.contains("诞辰");
    }

    private static boolean isBirthdayCalendar(String value) {
        if (value == null) return false;
        String lower = value.trim().toLowerCase(Locale.ROOT);
        return lower.equals("birthday") || lower.equals("birthdays") || lower.equals("生日");
    }

    private static String birthdayLabel(String title, boolean titleBirthday) {
        String clean = cleanLabel(title);
        if (clean.isEmpty()) return "生日";
        if (titleBirthday && isBirthdayText(clean)) return clean;
        return cleanLabel(clean, MAX_LABEL_CHARS - 2) + "生日";
    }

    private static String cleanLabel(String value) {
        return cleanLabel(value, MAX_LABEL_CHARS);
    }

    private static String cleanLabel(String value, int maxLength) {
        if (value == null) return "";
        StringBuilder clean = new StringBuilder();
        boolean previousSpace = true;
        for (int offset = 0; offset < value.length() && clean.length() < maxLength;) {
            int codePoint = value.codePointAt(offset);
            offset += Character.charCount(codePoint);
            if (Character.isISOControl(codePoint)) continue;
            if (Character.isWhitespace(codePoint)) {
                if (!previousSpace) clean.append(' ');
                previousSpace = true;
            } else {
                if (clean.length() + Character.charCount(codePoint) <= maxLength) {
                    clean.appendCodePoint(codePoint);
                }
                previousSpace = false;
            }
        }
        int length = clean.length();
        if (length > 0 && clean.charAt(length - 1) == ' ') clean.setLength(length - 1);
        return clean.toString();
    }
}
