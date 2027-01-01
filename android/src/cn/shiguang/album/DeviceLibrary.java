package cn.shiguang.album;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Size;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.Semaphore;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** A session-scoped, permission-filtered view of the device photo & video library. */
final class DeviceLibrary {
    private static final int LOCATION_BATCH_SIZE = 8;
    private static final int ESTIMATE_CANDIDATES = 768;
    private static final int ESTIMATE_ORIGINAL_READS = 6;
    private static final long ESTIMATE_WINDOW_MS = 90 * 60_000L;
    private static final int THUMBNAIL_SIZE = 256;
    private static final int PREVIEW_MAX_EDGE = 2048;
    private static final int MAX_JPEG_BYTES = 24 * 1024 * 1024;
    private static final Pattern ISO6709_LOCATION = Pattern.compile("([+-][0-9]+(?:\\.[0-9]+)?)([+-][0-9]+(?:\\.[0-9]+)?)");

    private final Context context;
    private final ContentResolver resolver;
    private final PhotoLocationCache locationCache;
    private final Object stateLock = new Object();
    private final Semaphore imagePermits = new Semaphore(2, true);

    // All fields below are guarded by stateLock.
    private long generation;
    private boolean retired;
    private Catalog catalog;
    private boolean loading;
    private long loadingGeneration = -1L;
    private final Set<String> deliveredIds = new HashSet<String>();

    DeviceLibrary(Context context, PhotoLocationCache locationCache) {
        if (context == null) {
            throw new IllegalArgumentException("context is required");
        }
        if (locationCache == null) {
            throw new IllegalArgumentException("locationCache is required");
        }
        Context applicationContext = context.getApplicationContext();
        this.context = applicationContext != null ? applicationContext : context;
        this.resolver = this.context.getContentResolver();
        this.locationCache = locationCache;
    }

    JSONObject albums() throws Exception {
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);

        JSONArray resultAlbums = new JSONArray();
        List<String> delivered = new ArrayList<String>();
        for (Album album : current.albums) {
            JSONObject resultAlbum = new JSONObject()
                    .put("id", album.id)
                    .put("name", album.name)
                    .put("count", album.photos.size());
            if (!album.photos.isEmpty()) {
                String coverId = album.photos.get(0).id;
                resultAlbum.put("coverId", coverId);
                delivered.add(coverId);
            }
            resultAlbums.put(resultAlbum);
        }

        JSONObject result = new JSONObject()
                .put("albums", resultAlbums)
                .put("location", hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION))
                .put("partial", hasPartialImageAccess());
        synchronized (stateLock) {
            requireActiveLocked(requestGeneration);
            deliveredIds.addAll(delivered);
        }
        return result;
    }

    void prewarmAsync() {
        final long requestGeneration = currentGeneration();
        Thread worker = new Thread(new Runnable() {
            @Override public void run() {
                try {
                    catalogFor(requestGeneration);
                } catch (Exception ignored) {
                    // Best-effort prewarm; real requests surface errors if needed.
                }
            }
        }, "shiguang-catalog-prewarm");
        worker.setDaemon(true);
        worker.start();
    }

    String indexJson(String albumId) throws Exception {
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);
        Album album = current.albumsById.get(albumId);
        if (album == null) {
            throw new IllegalArgumentException("Unknown album: " + albumId);
        }

        boolean locationAllowed = hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION);
        Map<String, PhotoLocationCache.Location> cached = locationAllowed
                ? cachedLocations(album.photos) : Collections.<String, PhotoLocationCache.Location>emptyMap();
        int count = album.photos.size();
        StringBuilder out = new StringBuilder(Math.max(256, count * 168));
        out.append("{\"total\":").append(count).append(",\"items\":[");
        Map<String, String> captureGroupCache = new HashMap<String, String>(32);
        List<String> delivered = new ArrayList<String>(count);
        for (int i = 0; i < count; i++) {
            if (i > 0) out.append(',');
            Photo photo = album.photos.get(i);
            out.append("{\"id\":");
            appendJsonString(out, photo.id);
            out.append(",\"takenAt\":").append(photo.takenAt)
                    .append(",\"captured\":").append(photo.captured);
            if (photo.isVideo) {
                out.append(",\"mediaType\":\"video\",\"durationMs\":").append(photo.durationMs);
                if (photo.mimeType != null) {
                    out.append(",\"mimeType\":");
                    appendJsonString(out, photo.mimeType);
                }
            }
            if (photo.identity != null) {
                // Match legacy JSONArray([id, mediaVersion, changeToken]).toString() wire format.
                StringBuilder assetKey = new StringBuilder(64);
                assetKey.append('[');
                appendJsonString(assetKey, photo.id);
                assetKey.append(',');
                appendJsonString(assetKey, photo.identity.mediaVersion);
                assetKey.append(',');
                appendJsonString(assetKey, photo.identity.changeToken);
                assetKey.append(']');
                out.append(",\"assetKey\":");
                appendJsonString(out, assetKey.toString());
                if (!photo.path.isEmpty()) {
                    String rawGroup = photo.identity.volume + "/" + photo.path;
                    String group = captureGroupCache.get(rawGroup);
                    if (group == null) {
                        group = albumId(rawGroup);
                        captureGroupCache.put(rawGroup, group);
                    }
                    out.append(",\"captureGroup\":");
                    appendJsonString(out, group);
                }
                if (locationAllowed) {
                    PhotoLocationCache.Location location = cached.get(photo.identity.key());
                    if (location != null) {
                        if (location.hasGps) {
                            out.append(",\"status\":\"gps\",\"lat\":").append(location.latitude)
                                    .append(",\"lng\":").append(location.longitude);
                        } else {
                            out.append(",\"status\":\"no-gps\"");
                        }
                    }
                }
            }
            out.append('}');
            delivered.add(photo.id);
        }
        out.append("]}");

        synchronized (stateLock) {
            requireActiveLocked(requestGeneration);
            if (locationAllowed && !hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
                throw new SecurityException("Photo location permission was revoked");
            }
            deliveredIds.addAll(delivered);
        }
        return out.toString();
    }

    private static void appendJsonString(StringBuilder out, String value) {
        if (value == null) {
            out.append("null");
            return;
        }
        out.append('"');
        int len = value.length();
        for (int i = 0; i < len; i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\b': out.append("\\b"); break;
                case '\f': out.append("\\f"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        out.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                    } else {
                        out.append(c);
                    }
            }
        }
        out.append('"');
    }

    JSONObject index(String albumId) throws Exception {
        return new JSONObject(indexJson(albumId));
    }

    /** Lightweight, cache-only location view for home-screen widgets. Never reads EXIF. */
    WidgetSnapshot widgetSnapshot(long startInclusive, long endExclusive, int maxPoints)
            throws Exception {
        return widgetSnapshot("all", startInclusive, endExclusive, null, maxPoints);
    }

    WidgetSnapshot widgetSnapshot(String albumId, long startInclusive, long endExclusive,
            double[] areaBounds, int maxPoints) throws Exception {
        if (maxPoints <= 0) throw new IllegalArgumentException("maxPoints must be positive");
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
            throw new SecurityException("Photo location permission is required");
        }
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);
        String requestedAlbumId = albumId == null || albumId.isEmpty() ? "all" : albumId;
        Album selected = current.albumsById.get(requestedAlbumId);
        if (selected == null) {
            throw new IllegalArgumentException("Unknown album: " + requestedAlbumId);
        }
        List<Photo> inPeriod = new ArrayList<Photo>();
        int photoCount = 0;
        for (Photo photo : selected.photos) {
            if (photo.takenAt >= startInclusive && photo.takenAt < endExclusive) {
                photoCount++;
                if (photo.identity != null) inPeriod.add(photo);
            }
        }
        Map<String, PhotoLocationCache.Location> cached = cachedLocations(inPeriod);
        List<WidgetPoint> located = new ArrayList<WidgetPoint>();
        Map<String, WidgetPoint> heatBuckets = new HashMap<String, WidgetPoint>();
        int areaPhotoCount = 0;
        // Catalog order is newest first; widgets draw routes chronologically.
        for (int i = inPeriod.size() - 1; i >= 0; i--) {
            Photo photo = inPeriod.get(i);
            PhotoLocationCache.Location location = cached.get(photo.identity.key());
            if (location != null && location.hasGps) {
                if (areaBounds != null && !inBounds(location.latitude, location.longitude, areaBounds)) {
                    continue;
                }
                areaPhotoCount++;
                // Home-screen summaries intentionally use neighborhood-level coordinates.
                double widgetLatitude = Math.round(location.latitude / .005d) * .005d;
                double widgetLongitude = Math.round(location.longitude / .005d) * .005d;
                located.add(new WidgetPoint(widgetLatitude, widgetLongitude, photo.takenAt, 1, photo.uri, photo.id));
                long latCell = Math.round(widgetLatitude * 200d);
                long lngCell = Math.round(widgetLongitude * 200d);
                String key = latCell + ":" + lngCell;
                WidgetPoint bucket = heatBuckets.get(key);
                if (bucket == null) {
                    heatBuckets.put(key, new WidgetPoint(latCell / 200d, lngCell / 200d,
                            photo.takenAt, 1, photo.uri, photo.id));
                } else {
                    heatBuckets.put(key, new WidgetPoint(bucket.latitude, bucket.longitude,
                            photo.takenAt, bucket.weight + 1, photo.uri, photo.id));
                }
            }
        }
        List<WidgetPoint> routePoints = evenlySample(located, maxPoints);
        List<WidgetPoint> heatPoints = new ArrayList<WidgetPoint>(heatBuckets.values());
        for (long cellSize = 2L; heatPoints.size() > maxPoints; cellSize *= 2L) {
            Map<String, WidgetPoint> largerCells = new HashMap<String, WidgetPoint>();
            for (WidgetPoint point : heatPoints) {
                long latitudeCell = Math.floorDiv(Math.round((point.latitude + 90d) * 200d), cellSize);
                long longitudeCell = Math.floorDiv(Math.round((point.longitude + 180d) * 200d), cellSize);
                String key = latitudeCell + ":" + longitudeCell;
                WidgetPoint existing = largerCells.get(key);
                if (existing == null) largerCells.put(key, point);
                else largerCells.put(key, new WidgetPoint(existing.latitude, existing.longitude,
                        Math.max(existing.takenAt, point.takenAt), existing.weight + point.weight));
            }
            heatPoints = new ArrayList<WidgetPoint>(largerCells.values());
        }
        Collections.sort(heatPoints, new Comparator<WidgetPoint>() {
            @Override public int compare(WidgetPoint left, WidgetPoint right) {
                int weight = Integer.compare(right.weight, left.weight);
                return weight != 0 ? weight : Long.compare(left.takenAt, right.takenAt);
            }
        });
        ensureActive(requestGeneration);
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
            throw new SecurityException("Photo location permission was revoked");
        }
        int totalCount = areaBounds != null ? areaPhotoCount : photoCount;
        return new WidgetSnapshot(totalCount, located.size(), routePoints, heatPoints);
    }

    List<WidgetCardPhoto> widgetCardPhotos(String albumId, String sourceMode, int limit) throws Exception {
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);
        String requestedAlbumId = albumId == null || albumId.isEmpty() ? "all" : albumId;
        Album selected = current.albumsById.get(requestedAlbumId);
        if (selected == null) selected = current.albumsById.get("all");
        if (selected == null || selected.photos.isEmpty()) return Collections.emptyList();

        long now = System.currentTimeMillis();
        long recentCutoff = now - 30L * 24L * 60L * 60L * 1000L;
        Calendar today = Calendar.getInstance();
        int todayMonth = today.get(Calendar.MONTH);
        int todayDay = today.get(Calendar.DAY_OF_MONTH);
        Calendar photoCal = Calendar.getInstance();

        boolean excludeScreenshots = "all".equals(requestedAlbumId);
        List<Photo> filtered = new ArrayList<Photo>();
        List<Photo> fallbackAll = new ArrayList<Photo>();
        for (Photo photo : selected.photos) {
            if ("recent30".equals(sourceMode) && photo.takenAt < recentCutoff) continue;
            if ("onthisday".equals(sourceMode)) {
                if (photo.takenAt <= 0L) continue;
                photoCal.setTimeInMillis(photo.takenAt);
                if (photoCal.get(Calendar.MONTH) != todayMonth || photoCal.get(Calendar.DAY_OF_MONTH) != todayDay) continue;
            }
            fallbackAll.add(photo);
            if (excludeScreenshots && isLikelyScreenshot(photo)) continue;
            filtered.add(photo);
        }
        if (filtered.isEmpty()) filtered.addAll(fallbackAll);
        if (filtered.isEmpty() && "onthisday".equals(sourceMode)) {
            for (Photo photo : selected.photos) {
                if (!excludeScreenshots || !isLikelyScreenshot(photo)) filtered.add(photo);
            }
            if (filtered.isEmpty()) filtered.addAll(selected.photos);
        }
        if (filtered.isEmpty()) return Collections.emptyList();

        int maxCount = Math.max(1, Math.min(limit, filtered.size()));
        List<Photo> sampled = new ArrayList<Photo>(maxCount);
        if (filtered.size() <= maxCount) {
            sampled.addAll(filtered);
        } else {
            double step = (double) filtered.size() / maxCount;
            for (int i = 0; i < maxCount; i++) {
                sampled.add(filtered.get(Math.min(filtered.size() - 1, (int) Math.floor(i * step))));
            }
        }
        Map<String, PhotoLocationCache.Location> cached = hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)
                ? cachedLocations(sampled)
                : Collections.<String, PhotoLocationCache.Location>emptyMap();
        List<WidgetCardPhoto> out = new ArrayList<WidgetCardPhoto>(sampled.size());
        for (Photo photo : sampled) {
            PhotoLocationCache.Location loc = photo.identity == null ? null : cached.get(photo.identity.key());
            boolean hasGps = loc != null && loc.hasGps;
            out.add(new WidgetCardPhoto(photo.id, photo.uri, photo.takenAt,
                    hasGps ? loc.latitude : 0d, hasGps ? loc.longitude : 0d, hasGps));
        }
        return out;
    }

    private static boolean isLikelyScreenshot(Photo photo) {
        String album = photo.albumName == null ? "" : photo.albumName.toLowerCase(Locale.ROOT);
        String p = photo.path == null ? "" : photo.path.toLowerCase(Locale.ROOT);
        return album.contains("screenshot") || album.contains("截屏") || album.contains("截图")
                || album.contains("screenrecord") || album.contains("录屏")
                || p.contains("/screenshots/") || p.contains("screenshot_") || p.contains("截屏");
    }

    WidgetMeta widgetMeta() throws Exception {
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);
        List<WidgetAlbumOption> albums = new ArrayList<WidgetAlbumOption>();
        for (Album album : current.albums) {
            if (!album.photos.isEmpty()) {
                albums.add(new WidgetAlbumOption(album.id,
                        "Camera".equals(album.name) ? "相机" : album.name, album.photos.size()));
            }
        }
        TreeSet<Integer> yearSet = new TreeSet<Integer>(Collections.reverseOrder());
        Album all = current.albumsById.get("all");
        Calendar calendar = Calendar.getInstance();
        if (all != null) {
            for (Photo photo : all.photos) {
                if (photo.takenAt <= 0L) continue;
                calendar.setTimeInMillis(photo.takenAt);
                int year = calendar.get(Calendar.YEAR);
                if (year >= 1900 && year <= 2099) yearSet.add(year);
            }
        }
        ensureActive(requestGeneration);
        return new WidgetMeta(albums, new ArrayList<Integer>(yearSet));
    }

    private static boolean inBounds(double lat, double lng, double[] bounds) {
        if (bounds == null || bounds.length != 4) return true;
        double south = bounds[0], west = bounds[1], north = bounds[2], east = bounds[3];
        if (lat < south || lat > north) return false;
        if (west <= east) return lng >= west && lng <= east;
        return lng >= west || lng <= east;
    }

    private static List<WidgetPoint> evenlySample(List<WidgetPoint> source, int maximum) {
        if (source.size() <= maximum) return new ArrayList<WidgetPoint>(source);
        List<WidgetPoint> result = new ArrayList<WidgetPoint>(maximum);
        for (int i = 0; i < maximum; i++) {
            int index = maximum == 1 ? 0
                    : (int) (((long) i * (source.size() - 1)) / (maximum - 1));
            result.add(source.get(index));
        }
        return result;
    }

    JSONArray locations(String albumId, int offset, int count) throws Exception {
        if (offset < 0 || count < 0) {
            throw new IllegalArgumentException("offset and count must be non-negative");
        }
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);
        Album album = current.albumsById.get(albumId);
        if (album == null) {
            throw new IllegalArgumentException("Unknown album: " + albumId);
        }

        int requestedCount = Math.min(count, LOCATION_BATCH_SIZE);
        int from = Math.min(offset, album.photos.size());
        int to = Math.min(from + requestedCount, album.photos.size());
        List<Photo> photos = new ArrayList<Photo>(to - from);
        synchronized (stateLock) {
            requireActiveLocked(requestGeneration);
            for (int index = from; index < to; index++) {
                Photo photo = album.photos.get(index);
                if (!deliveredIds.contains(photo.id)) {
                    throw new SecurityException("Photo has not been delivered: " + photo.id);
                }
                photos.add(photo);
            }
        }

        boolean locationAllowed = hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION);
        Map<String, PhotoLocationCache.Location> cached = locationAllowed
                ? cachedLocations(photos) : Collections.<String, PhotoLocationCache.Location>emptyMap();
        JSONArray result = new JSONArray();
        List<PhotoLocationCache.Entry> discovered = new ArrayList<PhotoLocationCache.Entry>(photos.size());
        for (Photo photo : photos) {
            PhotoLocationCache.Location location = photo.identity == null ? null
                    : cached.get(photo.identity.key());
            result.put(location == null ? readLocation(photo, locationAllowed, requestGeneration, discovered)
                    : putLocation(new JSONObject().put("id", photo.id), location));
        }
        if (locationAllowed && !hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
            throw new SecurityException("Photo location permission was revoked");
        }
        ensureActive(requestGeneration);
        persistLocations(discovered, requestGeneration);
        return result;
    }

    JSONObject addressPosition(String id) throws Exception {
        if (!isPhotoId(id)) {
            throw new IllegalArgumentException("Invalid photo id");
        }
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
            throw new SecurityException("Photo location permission is required");
        }
        long requestGeneration = currentGeneration();
        Photo photo = deliveredPhoto(id, requestGeneration);
        PhotoLocationCache.Location cached = photo.identity == null ? null
                : cachedLocations(Collections.singletonList(photo)).get(photo.identity.key());
        JSONObject result = cached == null ? readLocation(photo, true, requestGeneration, null)
                : putLocation(new JSONObject().put("id", photo.id), cached);
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
            throw new SecurityException("Photo location permission was revoked");
        }
        ensureActive(requestGeneration);
        return result;
    }

    /** Local GPS references for an authorized photo, even when browsing a different folder. */
    JSONArray nearbyPhotoPositions(String id) throws Exception {
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) throw new SecurityException("Photo location permission is required");
        long requestGeneration = currentGeneration();
        Photo target = deliveredPhoto(id, requestGeneration);
        Album all = catalogFor(requestGeneration).albumsById.get("all");
        JSONArray result = new JSONArray();
        if (all == null || target.identity == null) return result;
        List<Photo> candidates = nearbyCaptures(all.photos, target);
        Map<String, PhotoLocationCache.Location> cached = cachedLocations(candidates);
        List<PhotoLocationCache.Entry> discovered = new ArrayList<>();
        int before = 0, after = 0, reads = 0;
        boolean closeReference = false;
        for (Photo candidate : candidates) {
            ensureActive(requestGeneration);
            if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) throw new SecurityException("Photo location permission was revoked");
            PhotoLocationCache.Location point = cached.get(candidate.identity.key());
            if (point == null || !point.hasGps) continue;
            putEstimateAnchor(result, target, candidate, point.latitude, point.longitude);
            if (candidate.takenAt < target.takenAt) before++; else after++;
            if (Math.abs(candidate.takenAt - target.takenAt) <= 8 * 60_000L) closeReference = true;
        }
        // The foreground viewer can fill short gaps in the location cache without scanning a second album.
        if (!closeReference || before == 0 || after == 0) {
            for (Photo candidate : candidates) {
                if (reads == ESTIMATE_ORIGINAL_READS || Math.abs(candidate.takenAt - target.takenAt) > 30 * 60_000L) break;
                if (cached.containsKey(candidate.identity.key())) continue;
                if (closeReference && (candidate.takenAt < target.takenAt ? before > 0 : after > 0)) continue;
                ensureActive(requestGeneration);
                if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) throw new SecurityException("Photo location permission was revoked");
                reads++;
                JSONObject point = readLocation(candidate, true, requestGeneration, discovered);
                if ("gps".equals(point.optString("status"))) {
                    putEstimateAnchor(result, target, candidate, point.getDouble("lat"), point.getDouble("lng"));
                    if (candidate.takenAt < target.takenAt) before++; else after++;
                    if (Math.abs(candidate.takenAt - target.takenAt) <= 8 * 60_000L) closeReference = true;
                    if (closeReference && before > 0 && after > 0) break;
                }
            }
        }
        persistLocations(discovered, requestGeneration);
        ensureActive(requestGeneration);
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) throw new SecurityException("Photo location permission was revoked");
        return result;
    }

    private static List<Photo> nearbyCaptures(List<Photo> photos, Photo target) {
        int low = 0, high = photos.size();
        while (low < high) {
            int middle = (low + high) >>> 1;
            if (photos.get(middle).takenAt > target.takenAt) low = middle + 1;
            else high = middle;
        }
        List<Photo> candidates = new ArrayList<>();
        int left = low - 1, right = low, examined = 0;
        while ((left >= 0 || right < photos.size()) && examined++ < ESTIMATE_CANDIDATES) {
            long earlier = right < photos.size() ? target.takenAt - photos.get(right).takenAt : Long.MAX_VALUE;
            long later = left >= 0 ? photos.get(left).takenAt - target.takenAt : Long.MAX_VALUE;
            if (Math.min(earlier, later) > ESTIMATE_WINDOW_MS) break;
            Photo candidate = earlier <= later ? photos.get(right++) : photos.get(left--);
            if (candidate != target && !candidate.id.equals(target.id) && candidate.captured && candidate.identity != null) candidates.add(candidate);
        }
        return candidates;
    }

    private static void putEstimateAnchor(JSONArray result, Photo target, Photo candidate, double lat, double lng) throws Exception {
        boolean sameAlbum = !target.path.isEmpty() && target.path.equals(candidate.path)
                && target.identity.volume.equals(candidate.identity.volume);
        result.put(new JSONObject().put("time", candidate.takenAt).put("lat", lat).put("lng", lng).put("sameAlbum", sameAlbum));
    }

    interface BackfillVisitor {
        void photo(double lat, double lng, long takenAt, boolean captured, String uri, String changeToken);
        void progress(int done, int total);
    }

    void backfillPositions(java.util.function.BooleanSupplier active, BackfillVisitor visitor) throws Exception {
        long requestGeneration = currentGeneration();
        Album all = catalogFor(requestGeneration).albumsById.get("all");
        if (all == null) return;
        PhotoLocationCache.Guard allowed = () -> active.getAsBoolean() && hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION);
        int total = all.photos.size();
        visitor.progress(0, total);
        for (int offset = 0; offset < total && allowed.active(); offset += 64) {
            List<Photo> batch = all.photos.subList(offset, Math.min(total, offset + 64));
            Map<String, PhotoLocationCache.Location> cached = cachedLocations(batch);
            List<PhotoLocationCache.Entry> discovered = new ArrayList<>();
            for (Photo photo : batch) {
                if (!allowed.active()) return;
                if (photo.identity == null) continue;
                PhotoLocationCache.Location position = cached.get(photo.identity.key());
                if (position != null) {
                    if (position.hasGps) visitor.photo(position.latitude, position.longitude,
                            photo.takenAt, photo.captured, photo.uri.toString(), photo.identity.changeToken);
                } else {
                    JSONObject reading = readLocation(photo, true, requestGeneration, discovered);
                    if ("gps".equals(reading.optString("status"))) visitor.photo(reading.getDouble("lat"), reading.getDouble("lng"),
                            photo.takenAt, photo.captured, photo.uri.toString(), photo.identity.changeToken);
                }
            }
            locationCache.writeBackfillBatch(discovered, allowed);
            visitor.progress(offset + batch.size(), total);
        }
    }

    /** Weather requests are derived again from delivered, authorized original-photo metadata. */
    List<PhotoWeatherStore.Request> weatherRequests(JSONArray candidates) throws Exception {
        if (candidates.length() > 32) throw new IllegalArgumentException("Too many weather requests");
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) throw new SecurityException("Photo location permission is required");
        long requestGeneration = currentGeneration();
        Map<Photo, JSONObject> selected = new LinkedHashMap<>();
        Set<String> zones = ZoneId.getAvailableZoneIds();
        Catalog fallbackCatalog = null;
        for (int i = 0; i < candidates.length(); i++) {
            JSONObject candidate = candidates.getJSONObject(i);
            String id = candidate.optString("photoId");
            String zone = candidate.optString("zone");
            if (!isPhotoId(id) || zone.length() > 80 || !zones.contains(zone)) continue;
            Photo photo = null;
            try {
                photo = deliveredPhoto(id, requestGeneration);
            } catch (SecurityException unavailable) {
                ensureActive(requestGeneration);
                if (fallbackCatalog == null) fallbackCatalog = catalogFor(requestGeneration);
                photo = fallbackCatalog.photosById.get(id);
            }
            if (photo != null && photo.captured && photo.identity != null) selected.put(photo, candidate);
        }
        Map<String, PhotoLocationCache.Location> locations = cachedLocations(new ArrayList<>(selected.keySet()));
        List<PhotoWeatherStore.Request> requests = new ArrayList<>();
        for (Map.Entry<Photo, JSONObject> item : selected.entrySet()) {
            Photo photo = item.getKey();
            JSONObject candidate = item.getValue();
            PhotoLocationCache.Location location = locations.get(photo.identity.key());
            double latitude, longitude;
            if (location == null) {
                JSONObject position = readLocation(photo, true, requestGeneration, null);
                if (!"gps".equals(position.optString("status"))) continue;
                latitude = position.getDouble("lat");
                longitude = position.getDouble("lng");
            } else {
                if (!location.hasGps) continue;
                latitude = location.latitude;
                longitude = location.longitude;
            }
            String zone = candidate.getString("zone");
            ZoneId timeZone = ZoneId.of(zone);
            LocalDate day = Instant.ofEpochMilli(photo.takenAt).atZone(timeZone).toLocalDate();
            if (day.getYear() < 1940 || day.isAfter(LocalDate.now(timeZone))) continue;
            String date = day.toString();
            PhotoWeatherStore.Request request = new PhotoWeatherStore.Request(
                    (int) Math.round(latitude * 10d), (int) Math.round(longitude * 10d),
                    zone, date, photo.uri.toString(), photo.takenAt, photo.identity.changeToken);
            if (request.key().equals(candidate.optString("key"))) requests.add(request);
        }
        ensureActive(requestGeneration);
        if (!hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) throw new SecurityException("Photo location permission was revoked");
        return requests;
    }

    byte[] image(String id, boolean full) throws Exception {
        return image(id, full, PREVIEW_MAX_EDGE);
    }

    byte[] image(String id, boolean full, int maxEdge) throws Exception {
        if (!isPhotoId(id)) {
            throw new IllegalArgumentException("Invalid photo id");
        }
        if (maxEdge < THUMBNAIL_SIZE || maxEdge > PREVIEW_MAX_EDGE) {
            throw new IllegalArgumentException("Invalid preview size");
        }
        for (int attempt = 0; attempt < 2; attempt++) {
            long requestGeneration = currentGeneration();
            Photo photo = deliveredPhoto(id, requestGeneration);

            imagePermits.acquire();
            try {
                // A deletion or catalog refresh may have bumped generation while waiting.
                photo = deliveredPhoto(id, requestGeneration);
                Bitmap bitmap = photo.isVideo
                        ? loadVideoPoster(photo.uri, full ? maxEdge : THUMBNAIL_SIZE)
                        : (full ? decodePreview(photo.uri, maxEdge) : loadThumbnail(photo.uri));
                try {
                    byte[] jpeg = encodeJpeg(bitmap, full ? 90 : 84);
                    ensureActive(requestGeneration);
                    return jpeg;
                } finally {
                    bitmap.recycle();
                }
            } catch (IllegalStateException generationChanged) {
                synchronized (stateLock) {
                    if (attempt == 0 && !retired && deliveredIds.contains(id)) {
                        continue;
                    }
                }
                throw generationChanged;
            } finally {
                imagePermits.release();
            }
        }
        throw new IllegalStateException("Device library changed while decoding photo: " + id);
    }

    VideoStream openVideo(String id) throws Exception {
        if (!isVideoId(id)) {
            throw new IllegalArgumentException("Invalid video id");
        }
        long requestGeneration = currentGeneration();
        Photo photo = null;
        try {
            photo = deliveredPhoto(id, requestGeneration);
        } catch (SecurityException unavailable) {
            if (!hasVideoAccess()) throw unavailable;
            photo = catalogFor(requestGeneration).photosById.get(id);
            if (photo == null) throw unavailable;
        }
        if (!photo.isVideo) {
            throw new IllegalArgumentException("Media item is not a video: " + id);
        }
        android.os.ParcelFileDescriptor pfd = resolver.openFileDescriptor(photo.uri, "r");
        if (pfd == null) {
            throw new FileNotFoundException("Unable to open video stream: " + id);
        }
        long length = pfd.getStatSize();
        if (length <= 0L) {
            try {
                long endPos = android.system.Os.lseek(pfd.getFileDescriptor(), 0L, android.system.OsConstants.SEEK_END);
                android.system.Os.lseek(pfd.getFileDescriptor(), 0L, android.system.OsConstants.SEEK_SET);
                if (endPos > 0L) length = endPos;
            } catch (android.system.ErrnoException ignored) { }
        }
        if (length <= 0L && photo.fileSize > 0L) {
            length = photo.fileSize;
        }
        try {
            ensureActive(requestGeneration);
        } catch (Exception aborted) {
            try { pfd.close(); } catch (IOException ignored) { }
            throw aborted;
        }
        return new VideoStream(pfd, length, normalizeVideoMime(photo.mimeType));
    }

    Uri resolveVideoUri(String id) throws Exception {
        if (!isVideoId(id) || !hasVideoAccess()) return null;
        long requestGeneration = currentGeneration();
        Photo photo = catalogFor(requestGeneration).photosById.get(id);
        return (photo != null && photo.isVideo) ? photo.uri : null;
    }

    private static String normalizeVideoMime(String raw) {
        if (raw == null || raw.isEmpty()) return "video/mp4";
        int semi = raw.indexOf(';');
        String base = (semi >= 0 ? raw.substring(0, semi) : raw).trim().toLowerCase(Locale.ROOT);
        if ("video/quicktime".equals(base) || "video/x-m4v".equals(base) || "video/3gpp".equals(base)) {
            return "video/mp4";
        }
        return base.startsWith("video/") ? base : "video/mp4";
    }

    TrashTarget trashTarget(String id) throws Exception {
        if (!isPhotoId(id)) {
            throw new IllegalArgumentException("Invalid photo id");
        }
        long requestGeneration = currentGeneration();
        Photo photo = deliveredPhoto(id, requestGeneration);
        if (photo.identity == null) {
            throw new SecurityException("Photo identity is unavailable: " + id);
        }
        ensureActive(requestGeneration);
        return new TrashTarget(photo.id, photo.uri, photo.identity.volume,
                photo.identity.mediaVersion, photo.identity.changeToken);
    }

    /**
     * Resolves authorized TrashTargets for batch cleanup, transparently reloading the live MediaStore
     * catalog if a recent screenshot, background refresh, or previous deletion cleared deliveredIds.
     */
    List<TrashTarget> resolveTrashTargets(List<String> ids) throws Exception {
        if (ids == null || ids.isEmpty()) return Collections.emptyList();
        boolean hasImages = Build.VERSION.SDK_INT < 33
                ? hasPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                : hasPermission(Manifest.permission.READ_MEDIA_IMAGES) || hasPartialImageAccess();
        if (!hasImages && !hasVideoAccess()) throw new SecurityException("Photo permission is required");
        long requestGeneration = currentGeneration();
        Catalog current = catalogFor(requestGeneration);
        boolean missingAny = false;
        for (String id : ids) {
            if (isPhotoId(id) && current.photosById.get(id) == null) {
                missingAny = true;
                break;
            }
        }
        if (missingAny) {
            Catalog refreshed = scanCatalog(requestGeneration);
            synchronized (stateLock) {
                if (generation == requestGeneration && !retired) {
                    catalog = refreshed;
                }
            }
            current = refreshed;
        }
        List<TrashTarget> targets = new ArrayList<TrashTarget>(ids.size());
        Set<String> seen = new HashSet<String>();
        for (String id : ids) {
            if (!isPhotoId(id) || !seen.add(id)) continue;
            Photo photo = current.photosById.get(id);
            if (photo == null || photo.identity == null) continue;
            targets.add(new TrashTarget(photo.id, photo.uri, photo.identity.volume,
                    photo.identity.mediaVersion, photo.identity.changeToken));
        }
        ensureActive(requestGeneration);
        return targets;
    }

    void removed(TrashTarget target) {
        if (target == null) return;
        synchronized (stateLock) {
            // Force the next catalogue request to re-query MediaStore while preserving surviving
            // deliveredIds so already-visible thumbnails keep loading without restarting.
            generation++;
            catalog = null;
            deliveredIds.remove(target.id);
            stateLock.notifyAll();
        }
    }

    void removedBatch(List<TrashTarget> targets) {
        if (targets == null || targets.isEmpty()) return;
        synchronized (stateLock) {
            for (TrashTarget target : targets) deliveredIds.remove(target.id);
            generation++;
            catalog = null;
            stateLock.notifyAll();
        }
    }

    void clear() {
        synchronized (stateLock) {
            generation++;
            catalog = null;
            deliveredIds.clear();
            stateLock.notifyAll();
        }
    }

    void retire() {
        synchronized (stateLock) {
            retired = true;
            clear();
        }
    }

    private long currentGeneration() {
        synchronized (stateLock) {
            if (retired) throw new IllegalStateException("Device library session was retired");
            return generation;
        }
    }

    private Catalog catalogFor(long requestGeneration) throws Exception {
        for (;;) {
            synchronized (stateLock) {
                requireActiveLocked(requestGeneration);
                if (catalog != null && catalog.generation == requestGeneration) {
                    return catalog;
                }
                if (!loading) {
                    loading = true;
                    loadingGeneration = requestGeneration;
                    break;
                }
                try {
                    stateLock.wait();
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw interrupted;
                }
            }
        }

        Catalog loaded = null;
        Exception failure = null;
        try {
            loaded = scanCatalog(requestGeneration);
        } catch (Exception exception) {
            failure = exception;
        } finally {
            synchronized (stateLock) {
                if (loading && loadingGeneration == requestGeneration) {
                    loading = false;
                    loadingGeneration = -1L;
                }
                if (failure == null && generation == requestGeneration) {
                    catalog = loaded;
                }
                stateLock.notifyAll();
            }
        }
        if (failure != null) {
            throw failure;
        }
        ensureActive(requestGeneration);
        return loaded;
    }

    private Catalog scanCatalog(long requestGeneration) throws Exception {
        String[] projection = new String[] {
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.DATE_TAKEN,
                MediaStore.Images.Media.DATE_MODIFIED,
                MediaStore.Images.Media.SIZE,
                MediaStore.Images.Media.VOLUME_NAME,
                Build.VERSION.SDK_INT >= 30 ? MediaStore.Images.Media.GENERATION_MODIFIED
                        : MediaStore.Images.Media.DATE_MODIFIED,
                MediaStore.Images.Media.RELATIVE_PATH,
                MediaStore.Images.Media.BUCKET_DISPLAY_NAME
        };
        List<Photo> photos = new ArrayList<Photo>();
        Cursor cursor = resolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                null,
                null,
                null);
        if (cursor == null) {
            throw new IOException("MediaStore returned no cursor");
        }
        try {
            int idColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID);
            int takenColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN);
            int modifiedColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED);
            int sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE);
            int volumeColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.VOLUME_NAME);
            int generationColumn = cursor.getColumnIndexOrThrow(Build.VERSION.SDK_INT >= 30
                    ? MediaStore.Images.Media.GENERATION_MODIFIED : MediaStore.Images.Media.DATE_MODIFIED);
            int pathColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.RELATIVE_PATH);
            int bucketColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.BUCKET_DISPLAY_NAME);
            Map<String, String> versions = new HashMap<String, String>();
            Map<String, String> volumePrefixes = new HashMap<String, String>();
            while (cursor.moveToNext()) {
                long mediaId = cursor.getLong(idColumn);
                long dateTaken = cursor.isNull(takenColumn) ? 0L : cursor.getLong(takenColumn);
                long dateModifiedSeconds = cursor.isNull(modifiedColumn) ? 0L : cursor.getLong(modifiedColumn);
                // Ignore malformed EXIF years before building the month slider.
                boolean captured = dateTaken > 0L && dateTaken < 7258118400000L;
                long takenAt = captured ? dateTaken : secondsToMillis(dateModifiedSeconds);
                if (mediaId < 0L || takenAt <= 0L || takenAt >= 7258118400000L) {
                    continue;
                }
                String path = normalizePath(cursor.isNull(pathColumn) ? null : cursor.getString(pathColumn));
                if (("/" + path.toLowerCase(Locale.ROOT) + "/").contains("/.thumbnails/")) continue;
                String bucket = cursor.isNull(bucketColumn) ? null : cursor.getString(bucketColumn);
                String volume = cursor.isNull(volumeColumn) ? MediaStore.VOLUME_EXTERNAL
                        : cursor.getString(volumeColumn);
                boolean versionKnown = versions.containsKey(volume);
                String mediaVersion = versions.get(volume);
                if (!versionKnown) {
                    mediaVersion = mediaStoreVersion(volume);
                    versions.put(volume, mediaVersion);
                }
                String volEncoded = volumePrefixes.get(volume);
                if (volEncoded == null) {
                    volEncoded = Base64.encodeToString(volume.getBytes(StandardCharsets.UTF_8),
                            Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
                    volumePrefixes.put(volume, volEncoded);
                }
                long size = cursor.isNull(sizeColumn) ? 0L : cursor.getLong(sizeColumn);
                long modifiedIdentity = cursor.isNull(generationColumn) ? 0L : cursor.getLong(generationColumn);
                String changeToken = Build.VERSION.SDK_INT >= 30 ? "g:" + modifiedIdentity
                        : "m:" + modifiedIdentity + ":s:" + size;
                Uri uri = ContentUris.withAppendedId(MediaStore.Images.Media.getContentUri(volume), mediaId);
                photos.add(new Photo("p_" + volEncoded + "~" + mediaId, mediaId, uri, takenAt, captured, path,
                        albumName(path, bucket), mediaVersion == null ? null
                                : new PhotoLocationCache.Identity(
                                        volume, mediaId, mediaVersion, changeToken)));
            }
        } finally {
            cursor.close();
        }
        ensureActive(requestGeneration);

        if (hasVideoAccess()) {
            String[] videoProjection = new String[] {
                    MediaStore.Video.Media._ID,
                    MediaStore.Video.Media.DATE_TAKEN,
                    MediaStore.Video.Media.DATE_MODIFIED,
                    MediaStore.Video.Media.SIZE,
                    MediaStore.Video.Media.VOLUME_NAME,
                    Build.VERSION.SDK_INT >= 30 ? MediaStore.Video.Media.GENERATION_MODIFIED
                            : MediaStore.Video.Media.DATE_MODIFIED,
                    MediaStore.Video.Media.RELATIVE_PATH,
                    MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
                    MediaStore.Video.Media.DURATION,
                    MediaStore.Video.Media.MIME_TYPE
            };
            Cursor videoCursor = null;
            try {
                videoCursor = resolver.query(
                        MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                        videoProjection,
                        null,
                        null,
                        null);
                if (videoCursor != null) {
                    int idCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID);
                    int takenCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_TAKEN);
                    int modCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_MODIFIED);
                    int sizeCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE);
                    int volCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.VOLUME_NAME);
                    int genCol = videoCursor.getColumnIndexOrThrow(Build.VERSION.SDK_INT >= 30
                            ? MediaStore.Video.Media.GENERATION_MODIFIED : MediaStore.Video.Media.DATE_MODIFIED);
                    int pathCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.RELATIVE_PATH);
                    int bucketCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.BUCKET_DISPLAY_NAME);
                    int durCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION);
                    int mimeCol = videoCursor.getColumnIndexOrThrow(MediaStore.Video.Media.MIME_TYPE);
                    Map<String, String> videoVersions = new HashMap<String, String>();
                    Map<String, String> videoVolPrefixes = new HashMap<String, String>();
                    while (videoCursor.moveToNext()) {
                        long mediaId = videoCursor.getLong(idCol);
                        long dateTaken = videoCursor.isNull(takenCol) ? 0L : videoCursor.getLong(takenCol);
                        long dateModifiedSeconds = videoCursor.isNull(modCol) ? 0L : videoCursor.getLong(modCol);
                        long durationMs = videoCursor.isNull(durCol) ? 0L : videoCursor.getLong(durCol);
                        boolean captured = dateTaken > 0L && dateTaken < 7258118400000L;
                        long takenAt = captured ? dateTaken : secondsToMillis(dateModifiedSeconds);
                        if (mediaId < 0L || durationMs <= 0L || takenAt <= 0L || takenAt >= 7258118400000L) {
                            continue;
                        }
                        String path = normalizePath(videoCursor.isNull(pathCol) ? null : videoCursor.getString(pathCol));
                        if (("/" + path.toLowerCase(Locale.ROOT) + "/").contains("/.thumbnails/")) continue;
                        String bucket = videoCursor.isNull(bucketCol) ? null : videoCursor.getString(bucketCol);
                        String volume = videoCursor.isNull(volCol) ? MediaStore.VOLUME_EXTERNAL
                                : videoCursor.getString(volCol);
                        boolean versionKnown = videoVersions.containsKey(volume);
                        String mediaVersion = videoVersions.get(volume);
                        if (!versionKnown) {
                            mediaVersion = mediaStoreVersion(volume);
                            videoVersions.put(volume, mediaVersion);
                        }
                        String volEncoded = videoVolPrefixes.get(volume);
                        if (volEncoded == null) {
                            volEncoded = Base64.encodeToString(volume.getBytes(StandardCharsets.UTF_8),
                                    Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
                            videoVolPrefixes.put(volume, volEncoded);
                        }
                        long size = videoCursor.isNull(sizeCol) ? 0L : videoCursor.getLong(sizeCol);
                        long modifiedIdentity = videoCursor.isNull(genCol) ? 0L : videoCursor.getLong(genCol);
                        String changeToken = Build.VERSION.SDK_INT >= 30 ? "vg:" + modifiedIdentity
                                : "vm:" + modifiedIdentity + ":s:" + size;
                        String rawMime = videoCursor.isNull(mimeCol) ? null : videoCursor.getString(mimeCol);
                        String mime = (rawMime != null && rawMime.startsWith("video/")) ? rawMime : "video/mp4";
                        Uri uri = ContentUris.withAppendedId(MediaStore.Video.Media.getContentUri(volume), mediaId);
                        photos.add(new Photo("v_" + volEncoded + "~" + mediaId, mediaId, uri, takenAt, captured, path,
                                albumName(path, bucket), mediaVersion == null ? null
                                        : new PhotoLocationCache.Identity(
                                                volume, -mediaId - 1L, mediaVersion, changeToken),
                                true, durationMs, mime, size));
                    }
                }
            } catch (SecurityException ignored) {
                // Video permission may be denied independently of image permission.
            } finally {
                if (videoCursor != null) videoCursor.close();
            }
            ensureActive(requestGeneration);
        }

        Collections.sort(photos, new Comparator<Photo>() {
            @Override
            public int compare(Photo left, Photo right) {
                int dateOrder = Long.compare(right.takenAt, left.takenAt);
                if (dateOrder != 0) return dateOrder;
                int mediaOrder = Long.compare(right.numericId, left.numericId);
                return mediaOrder != 0 ? mediaOrder : left.id.compareTo(right.id);
            }
        });

        List<Photo> allPhotos = Collections.unmodifiableList(new ArrayList<Photo>(photos));
        List<Photo> dcimPhotos = new ArrayList<Photo>();
        Map<String, List<Photo>> photosByPath = new HashMap<String, List<Photo>>();
        Map<String, String> namesByPath = new HashMap<String, String>();
        Map<String, Photo> photosById = new HashMap<String, Photo>();
        for (Photo photo : photos) {
            photosById.put(photo.id, photo);
            if (isDcimPath(photo.path)) {
                dcimPhotos.add(photo);
            }
            if (!isDcimRoot(photo.path)) {
                List<Photo> inPath = photosByPath.get(photo.path);
                if (inPath == null) {
                    inPath = new ArrayList<Photo>();
                    photosByPath.put(photo.path, inPath);
                    namesByPath.put(photo.path, photo.albumName);
                }
                inPath.add(photo);
            }
        }

        List<Album> albums = new ArrayList<Album>();
        albums.add(new Album("all", "所有照片", allPhotos));
        albums.add(new Album("dcim", "DCIM", Collections.unmodifiableList(dcimPhotos)));
        List<Album> folderAlbums = new ArrayList<Album>();
        for (Map.Entry<String, List<Photo>> entry : photosByPath.entrySet()) {
            folderAlbums.add(new Album(albumId(entry.getKey()), namesByPath.get(entry.getKey()),
                    Collections.unmodifiableList(entry.getValue())));
        }
        Collections.sort(folderAlbums, new Comparator<Album>() {
            @Override
            public int compare(Album left, Album right) {
                int nameOrder = left.name.compareToIgnoreCase(right.name);
                return nameOrder != 0 ? nameOrder : left.id.compareTo(right.id);
            }
        });
        albums.addAll(folderAlbums);

        Map<String, Album> albumsById = new HashMap<String, Album>();
        for (Album album : albums) {
            albumsById.put(album.id, album);
        }
        Catalog result = new Catalog(
                requestGeneration,
                Collections.unmodifiableList(albums),
                Collections.unmodifiableMap(albumsById),
                Collections.unmodifiableMap(photosById));
        scheduleCacheCleanup(result, requestGeneration);
        return result;
    }

    private JSONObject readLocation(final Photo photo, boolean locationAllowed,
            final long requestGeneration, List<PhotoLocationCache.Entry> discovered) throws Exception {
        JSONObject result = new JSONObject().put("id", photo.id);
        if (!locationAllowed) {
            return result.put("status", "denied");
        }

        if (photo.isVideo) {
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                Uri sourceUri = MediaStore.setRequireOriginal(photo.uri);
                try {
                    retriever.setDataSource(context, sourceUri);
                } catch (RuntimeException fallback) {
                    retriever.setDataSource(context, photo.uri);
                }
                String raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION);
                if (raw == null || raw.isEmpty()) {
                    PhotoLocationCache.Location location = new PhotoLocationCache.Location(false, 0.0d, 0.0d);
                    rememberLocation(photo, location, requestGeneration, discovered);
                    return putLocation(result, location);
                }
                Matcher matcher = ISO6709_LOCATION.matcher(raw);
                if (!matcher.find()) {
                    PhotoLocationCache.Location location = new PhotoLocationCache.Location(false, 0.0d, 0.0d);
                    rememberLocation(photo, location, requestGeneration, discovered);
                    return putLocation(result, location);
                }
                double latitude = Double.parseDouble(matcher.group(1));
                double longitude = Double.parseDouble(matcher.group(2));
                if (!validCoordinates(latitude, longitude) || (latitude == 0.0d && longitude == 0.0d)) {
                    PhotoLocationCache.Location location = new PhotoLocationCache.Location(false, 0.0d, 0.0d);
                    rememberLocation(photo, location, requestGeneration, discovered);
                    return putLocation(result, location);
                }
                PhotoLocationCache.Location location = new PhotoLocationCache.Location(true, latitude, longitude);
                rememberLocation(photo, location, requestGeneration, discovered);
                return putLocation(result, location);
            } catch (SecurityException denied) {
                return result.put("status", "denied");
            } catch (Exception failure) {
                return result.put("status", "error");
            } finally {
                try { retriever.release(); } catch (Exception ignored) { }
            }
        }

        InputStream input = null;
        try {
            Uri original = MediaStore.setRequireOriginal(photo.uri);
            input = resolver.openInputStream(original);
            if (input == null) {
                throw new FileNotFoundException("Unable to open original image");
            }
            ExifInterface exif = new ExifInterface(input);
            float[] coordinates = new float[2];
            if (!exif.getLatLong(coordinates)) {
                PhotoLocationCache.Location location = new PhotoLocationCache.Location(
                        false, 0.0d, 0.0d);
                rememberLocation(photo, location, requestGeneration, discovered);
                return putLocation(result, location);
            }
            double latitude = coordinates[0];
            double longitude = coordinates[1];
            if (!validCoordinates(latitude, longitude)) {
                return result.put("status", "error");
            }
            PhotoLocationCache.Location location = new PhotoLocationCache.Location(
                    true, latitude, longitude);
            rememberLocation(photo, location, requestGeneration, discovered);
            return putLocation(result, location);
        } catch (SecurityException denied) {
            return result.put("status", "denied");
        } catch (Exception failure) {
            return result.put("status", "error");
        } finally {
            if (input != null) {
                try {
                    input.close();
                } catch (IOException ignored) {
                    // The location result is already complete; a close failure is not metadata.
                }
            }
        }
    }

    private Map<String, PhotoLocationCache.Location> cachedLocations(List<Photo> photos) {
        List<PhotoLocationCache.Identity> identities = new ArrayList<PhotoLocationCache.Identity>(photos.size());
        for (Photo photo : photos) {
            if (photo.identity != null) identities.add(photo.identity);
        }
        return locationCache.read(identities);
    }

    private void persistLocation(final Photo photo, PhotoLocationCache.Location location,
            final long requestGeneration) {
        if (photo.identity == null) return;
        locationCache.writeAsync(photo.identity, location, new PhotoLocationCache.Guard() {
            @Override public boolean active() {
                synchronized (stateLock) {
                    return generation == requestGeneration
                            && hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION);
                }
            }
        });
    }

    private void rememberLocation(Photo photo, PhotoLocationCache.Location location,
            long requestGeneration, List<PhotoLocationCache.Entry> discovered) {
        if (photo.identity == null) return;
        if (discovered == null) {
            persistLocation(photo, location, requestGeneration);
        } else {
            discovered.add(new PhotoLocationCache.Entry(photo.identity, location));
        }
    }

    private void persistLocations(List<PhotoLocationCache.Entry> discovered,
            final long requestGeneration) {
        if (discovered.isEmpty()) return;
        locationCache.writeBatchAsync(discovered, new PhotoLocationCache.Guard() {
            @Override public boolean active() {
                synchronized (stateLock) {
                    return generation == requestGeneration
                            && hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION);
                }
            }
        });
    }

    private void scheduleCacheCleanup(final Catalog current, final long requestGeneration) {
        if (hasPartialImageAccess()) return;
        final Set<String> mounted;
        try {
            mounted = MediaStore.getExternalVolumeNames(context);
        } catch (RuntimeException unavailable) {
            return;
        }
        List<PhotoLocationCache.Identity> snapshot = new ArrayList<PhotoLocationCache.Identity>(
                current.photosById.size());
        for (Photo photo : current.photosById.values()) {
            if (photo.identity != null) snapshot.add(photo.identity);
        }
        final Set<String> validVolumes = new HashSet<String>();
        if (Build.VERSION.SDK_INT >= 30) {
            validVolumes.addAll(mounted);
        } else if (mounted.contains(MediaStore.VOLUME_EXTERNAL_PRIMARY)) {
            validVolumes.add(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        }
        locationCache.cleanupAsync(snapshot, validVolumes, new PhotoLocationCache.Guard() {
            @Override public boolean active() {
                synchronized (stateLock) {
                    return generation == requestGeneration && !hasPartialImageAccess();
                }
            }
        });
    }

    private String mediaStoreVersion(String volume) {
        try {
            if (Build.VERSION.SDK_INT < 30
                    && !MediaStore.VOLUME_EXTERNAL_PRIMARY.equals(volume)) return null;
            String version = Build.VERSION.SDK_INT >= 30 ? MediaStore.getVersion(context, volume)
                    : MediaStore.getVersion(context);
            return version;
        } catch (RuntimeException unavailable) {
            // Never read or write a possibly stale row without a database identity.
            return null;
        }
    }

    private static JSONObject putLocation(JSONObject result, PhotoLocationCache.Location location)
            throws Exception {
        if (!location.hasGps) return result.put("status", "no-gps");
        return result.put("lat", location.latitude).put("lng", location.longitude).put("status", "gps");
    }

    private Photo deliveredPhoto(String id, long requestGeneration) throws Exception {
        Catalog current;
        synchronized (stateLock) {
            requireActiveLocked(requestGeneration);
            if (!deliveredIds.contains(id)) {
                throw new SecurityException("Photo has not been delivered: " + id);
            }
            current = catalog;
        }
        if (current == null) current = catalogFor(requestGeneration);
        synchronized (stateLock) {
            requireActiveLocked(requestGeneration);
            if (!deliveredIds.contains(id)) {
                throw new SecurityException("Photo has not been delivered: " + id);
            }
            Photo photo = current.photosById.get(id);
            if (photo == null) {
                throw new SecurityException("Photo is no longer available: " + id);
            }
            return photo;
        }
    }

    private Bitmap loadThumbnail(Uri uri) throws IOException {
        Bitmap bitmap = resolver.loadThumbnail(uri, new Size(THUMBNAIL_SIZE, THUMBNAIL_SIZE), null);
        if (bitmap == null) {
            throw new IOException("Unable to load thumbnail");
        }
        return bitmap;
    }

    private Bitmap decodePreview(Uri uri, final int maxEdge) throws IOException {
        ImageDecoder.Source source = ImageDecoder.createSource(resolver, uri);
        return ImageDecoder.decodeBitmap(source, new ImageDecoder.OnHeaderDecodedListener() {
            @Override
            public void onHeaderDecoded(ImageDecoder decoder, ImageDecoder.ImageInfo info, ImageDecoder.Source source) {
                int width = info.getSize().getWidth();
                int height = info.getSize().getHeight();
                int longestEdge = Math.max(width, height);
                if (width > 0 && height > 0 && longestEdge > maxEdge) {
                    double scale = (double) maxEdge / (double) longestEdge;
                    decoder.setTargetSize(
                            Math.max(1, (int) Math.round(width * scale)),
                            Math.max(1, (int) Math.round(height * scale)));
                }
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setMemorySizePolicy(ImageDecoder.MEMORY_POLICY_LOW_RAM);
            }
        });
    }

    private Bitmap loadVideoPoster(Uri uri, int maxEdge) throws IOException {
        try {
            Bitmap thumb = resolver.loadThumbnail(uri, new Size(maxEdge, maxEdge), null);
            if (thumb != null) return thumb;
        } catch (Exception ignored) {
            // Fall through to MediaMetadataRetriever frame extraction.
        }
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(context, uri);
            Bitmap frame = null;
            if (Build.VERSION.SDK_INT >= 27) {
                frame = retriever.getScaledFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, maxEdge, maxEdge);
            }
            if (frame == null) {
                frame = retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            }
            if (frame == null) {
                throw new IOException("Unable to extract video poster frame");
            }
            int longest = Math.max(frame.getWidth(), frame.getHeight());
            if (longest > maxEdge && longest > 0) {
                double scale = (double) maxEdge / (double) longest;
                Bitmap scaled = Bitmap.createScaledBitmap(frame,
                        Math.max(1, (int) Math.round(frame.getWidth() * scale)),
                        Math.max(1, (int) Math.round(frame.getHeight() * scale)), true);
                if (scaled != frame) frame.recycle();
                return scaled;
            }
            return frame;
        } catch (IOException io) {
            throw io;
        } catch (RuntimeException error) {
            throw new IOException("Video poster decode failed", error);
        } finally {
            try { retriever.release(); } catch (Exception ignored) { }
        }
    }

    private byte[] encodeJpeg(Bitmap bitmap, int quality) throws IOException {
        LimitedOutputStream output = new LimitedOutputStream(MAX_JPEG_BYTES);
        if (!bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)) {
            throw new IOException("Unable to encode JPEG");
        }
        return output.toByteArray();
    }

    private boolean hasPermission(String permission) {
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasPartialImageAccess() {
        return Build.VERSION.SDK_INT >= 34
                && hasPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
                && !hasPermission(Manifest.permission.READ_MEDIA_IMAGES);
    }

    private boolean hasVideoAccess() {
        if (Build.VERSION.SDK_INT < 33) {
            return hasPermission(Manifest.permission.READ_EXTERNAL_STORAGE);
        }
        return hasPermission(Manifest.permission.READ_MEDIA_VIDEO)
                || (Build.VERSION.SDK_INT >= 34 && hasPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED));
    }

    private void ensureActive(long requestGeneration) {
        synchronized (stateLock) {
            requireActiveLocked(requestGeneration);
        }
    }

    private void requireActiveLocked(long requestGeneration) {
        if (retired || generation != requestGeneration) {
            throw new IllegalStateException("Device library session was cleared");
        }
    }

    private static long secondsToMillis(long seconds) {
        if (seconds <= 0L || seconds > Long.MAX_VALUE / 1000L) {
            return 0L;
        }
        return seconds * 1000L;
    }

    private static String normalizePath(String value) {
        if (value == null) {
            return "";
        }
        String path = value.trim().replace('\\', '/');
        while (path.startsWith("/")) {
            path = path.substring(1);
        }
        while (path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return path;
    }

    private static String albumName(String path, String bucketName) {
        if (bucketName != null && !bucketName.trim().isEmpty()) {
            return bucketName.trim();
        }
        if (!path.isEmpty()) {
            int slash = path.lastIndexOf('/');
            return path.substring(slash + 1);
        }
        return "未分类";
    }

    private static boolean isDcimPath(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        return lower.equals("dcim") || lower.startsWith("dcim/");
    }

    private static boolean isDcimRoot(String path) {
        return path.equalsIgnoreCase("dcim");
    }

    private static String albumId(String path) {
        if (path.isEmpty()) {
            return "a_root";
        }
        String encoded = Base64.encodeToString(
                path.getBytes(StandardCharsets.UTF_8),
                Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        return "a_" + encoded;
    }

    static String photoId(String volume, long mediaId) {
        String encoded = Base64.encodeToString(volume.getBytes(StandardCharsets.UTF_8),
                Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        return "p_" + encoded + "~" + mediaId;
    }

    static String videoId(String volume, long mediaId) {
        String encoded = Base64.encodeToString(volume.getBytes(StandardCharsets.UTF_8),
                Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        return "v_" + encoded + "~" + mediaId;
    }

    static boolean isPhotoId(String id) {
        return id != null && id.matches("[pv]_[A-Za-z0-9_-]{1,256}~[0-9]{1,19}");
    }

    static boolean isVideoId(String id) {
        return id != null && id.startsWith("v_") && isPhotoId(id);
    }

    private static boolean validCoordinates(double latitude, double longitude) {
        return !Double.isNaN(latitude)
                && !Double.isInfinite(latitude)
                && !Double.isNaN(longitude)
                && !Double.isInfinite(longitude)
                && latitude >= -90.0d
                && latitude <= 90.0d
                && longitude >= -180.0d
                && longitude <= 180.0d;
    }

    static final class VideoStream {
        final android.os.ParcelFileDescriptor pfd;
        final long length;
        final String mimeType;

        VideoStream(android.os.ParcelFileDescriptor pfd, long length, String mimeType) {
            this.pfd = pfd;
            this.length = length;
            this.mimeType = mimeType;
        }
    }

    private static final class Photo {
        final String id;
        final long numericId;
        final Uri uri;
        final long takenAt;
        final boolean captured;
        final String path;
        final String albumName;
        final PhotoLocationCache.Identity identity;
        final boolean isVideo;
        final long durationMs;
        final String mimeType;
        final long fileSize;

        Photo(String id, long numericId, Uri uri, long takenAt, boolean captured, String path,
                String albumName, PhotoLocationCache.Identity identity) {
            this(id, numericId, uri, takenAt, captured, path, albumName, identity, false, 0L, "image/jpeg", 0L);
        }

        Photo(String id, long numericId, Uri uri, long takenAt, boolean captured, String path,
                String albumName, PhotoLocationCache.Identity identity,
                boolean isVideo, long durationMs, String mimeType, long fileSize) {
            this.id = id;
            this.numericId = numericId;
            this.uri = uri;
            this.takenAt = takenAt;
            this.captured = captured;
            this.path = path;
            this.albumName = albumName;
            this.identity = identity;
            this.isVideo = isVideo;
            this.durationMs = durationMs;
            this.mimeType = mimeType;
            this.fileSize = fileSize;
        }
    }

    static final class TrashTarget {
        final String id;
        final Uri uri;
        final String volume;
        final String mediaVersion;
        final String changeToken;

        TrashTarget(String id, Uri uri, String volume, String mediaVersion, String changeToken) {
            this.id = id;
            this.uri = uri;
            this.volume = volume;
            this.mediaVersion = mediaVersion;
            this.changeToken = changeToken;
        }
    }

    static final class WidgetPoint {
        final double latitude;
        final double longitude;
        final long takenAt;
        final int weight;
        final Uri uri;
        final String photoId;

        WidgetPoint(double latitude, double longitude, long takenAt, int weight) {
            this(latitude, longitude, takenAt, weight, null, null);
        }

        WidgetPoint(double latitude, double longitude, long takenAt, int weight, Uri uri, String photoId) {
            this.latitude = latitude;
            this.longitude = longitude;
            this.takenAt = takenAt;
            this.weight = weight;
            this.uri = uri;
            this.photoId = photoId;
        }
    }

    static final class WidgetCardPhoto {
        final String id;
        final Uri uri;
        final long takenAt;
        final double latitude;
        final double longitude;
        final boolean hasGps;

        WidgetCardPhoto(String id, Uri uri, long takenAt, double latitude, double longitude, boolean hasGps) {
            this.id = id;
            this.uri = uri;
            this.takenAt = takenAt;
            this.latitude = latitude;
            this.longitude = longitude;
            this.hasGps = hasGps;
        }
    }

    static final class WidgetSnapshot {
        final int photoCount;
        final int locatedCount;
        final List<WidgetPoint> routePoints;
        final List<WidgetPoint> heatPoints;

        WidgetSnapshot(int photoCount, int locatedCount, List<WidgetPoint> routePoints,
                List<WidgetPoint> heatPoints) {
            this.photoCount = photoCount;
            this.locatedCount = locatedCount;
            this.routePoints = Collections.unmodifiableList(new ArrayList<WidgetPoint>(routePoints));
            this.heatPoints = Collections.unmodifiableList(new ArrayList<WidgetPoint>(heatPoints));
        }
    }

    static final class WidgetAlbumOption {
        final String id;
        final String name;
        final int count;

        WidgetAlbumOption(String id, String name, int count) {
            this.id = id;
            this.name = name;
            this.count = count;
        }
    }

    static final class WidgetMeta {
        final List<WidgetAlbumOption> albums;
        final List<Integer> years;

        WidgetMeta(List<WidgetAlbumOption> albums, List<Integer> years) {
            this.albums = Collections.unmodifiableList(new ArrayList<WidgetAlbumOption>(albums));
            this.years = Collections.unmodifiableList(new ArrayList<Integer>(years));
        }
    }

    private static final class Album {
        final String id;
        final String name;
        final List<Photo> photos;

        Album(String id, String name, List<Photo> photos) {
            this.id = id;
            this.name = name;
            this.photos = photos;
        }
    }

    private static final class Catalog {
        final long generation;
        final List<Album> albums;
        final Map<String, Album> albumsById;
        final Map<String, Photo> photosById;

        Catalog(long generation, List<Album> albums, Map<String, Album> albumsById,
                Map<String, Photo> photosById) {
            this.generation = generation;
            this.albums = albums;
            this.albumsById = albumsById;
            this.photosById = photosById;
        }
    }

    private static final class LimitedOutputStream extends OutputStream {
        private final int limit;
        private final ByteArrayOutputStream delegate = new ByteArrayOutputStream();

        LimitedOutputStream(int limit) {
            this.limit = limit;
        }

        @Override
        public void write(int value) throws IOException {
            ensureCapacity(1);
            delegate.write(value);
        }

        @Override
        public void write(byte[] buffer, int offset, int length) throws IOException {
            if (buffer == null) {
                throw new NullPointerException("buffer");
            }
            if (offset < 0 || length < 0 || offset > buffer.length - length) {
                throw new IndexOutOfBoundsException();
            }
            ensureCapacity(length);
            delegate.write(buffer, offset, length);
        }

        byte[] toByteArray() {
            return delegate.toByteArray();
        }

        private void ensureCapacity(int additional) throws IOException {
            if (additional > limit - delegate.size()) {
                throw new IOException("Encoded image exceeds memory limit");
            }
        }
    }
}
