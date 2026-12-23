package cn.shiguang.album;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import btools.mapaccess.PhysicalFile;
import btools.router.OsmNodeNamed;
import btools.router.OsmPathElement;
import btools.router.OsmTrack;
import btools.router.RoutingContext;
import btools.router.RoutingEngine;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/** Owns BRouter road data, asynchronous routing and its independent route cache. */
final class OfflineRoadNetwork implements AutoCloseable {
    private static final String DOWNLOAD_BASE = "https://brouter.de/brouter/segments4/";
    private static final Pattern TILE = Pattern.compile("^([EW])(0|[1-9][0-9]{0,2})_([NS])(0|[1-9][0-9]?)\\.rd5$");
    private static final long MAX_TILE_BYTES = 512L * 1024L * 1024L;
    private static final long MIN_TILE_BYTES = 200L;
    private static final int LOOKUP_VERSION = 11;
    private static final long ROUTE_TIMEOUT_MS = 25_000L;
    private static final long UNAVAILABLE_ROUTE_TTL_MS = 60L * 60_000L;
    private static final double MAX_ROUTE_METERS = 100_000d;
    private static final int MAX_ROUTE_POINTS = 256;
    private static final int MAX_RESULTS = 64;
    private static final int MAX_JOBS = 64;
    private static final ReentrantLock ROUTING_ENGINE = new ReentrantLock(true);
    private static final String ASSET_ROOT = "brouter/profiles2/";
    private static final String CAR_PROFILE = "car-vario.brf";
    private static final String FOOT_PROFILE = "hiking-mountain.brf";

    private final Context context;
    private final File segmentDir;
    private final File profileDir;
    private final RouteCache cache;
    private final ExecutorService transferWorker = Executors.newSingleThreadExecutor();
    private final ExecutorService routeWorker = Executors.newSingleThreadExecutor();
    private final Map<String, TransferJob> transfers = new LinkedHashMap<>();
    private final LinkedHashMap<Long, RouteJob> routes = new LinkedHashMap<>();
    private long routeGeneration = 1;
    private long cacheEpoch = 1;
    private volatile boolean closed;

    OfflineRoadNetwork(Context source) {
        context = source.getApplicationContext();
        File root = new File(context.getFilesDir(), "offline-roads");
        segmentDir = new File(root, "segments4");
        profileDir = new File(root, "profiles2");
        if (!segmentDir.mkdirs() && !segmentDir.isDirectory()) throw new IllegalStateException("无法创建离线路网目录");
        if (!profileDir.mkdirs() && !profileDir.isDirectory()) throw new IllegalStateException("无法创建离线路由配置目录");
        cache = new RouteCache(context);
        installProfile("lookups.dat");
        installProfile(CAR_PROFILE);
        installProfile(FOOT_PROFILE);
    }

    static boolean validTileName(String name) {
        if (name == null) return false;
        Matcher match = TILE.matcher(name);
        if (!match.matches()) return false;
        int lon = Integer.parseInt(match.group(2));
        int lat = Integer.parseInt(match.group(4));
        if (lon % 5 != 0 || lat % 5 != 0 || lon > 180 || lat > 90) return false;
        if (("E".equals(match.group(1)) && lon == 180) || ("W".equals(match.group(1)) && lon == 0)) return false;
        return !("S".equals(match.group(3)) && lat == 0) && !("N".equals(match.group(3)) && lat == 90);
    }

    synchronized JSONObject status() throws Exception {
        JSONArray tiles = new JSONArray();
        File[] files = segmentDir.listFiles((dir, name) -> validTileName(name));
        if (files == null) files = new File[0];
        Arrays.sort(files, Comparator.comparing(File::getName));
        for (File file : files) {
            if (!file.isFile()) continue;
            tiles.put(new JSONObject().put("name", file.getName()).put("bytes", file.length())
                    .put("updatedAt", file.lastModified()));
        }
        JSONArray jobs = new JSONArray();
        for (TransferJob job : transfers.values()) jobs.put(job.json());
        RouteCache.Status cacheStatus = cache.status();
        return new JSONObject().put("tiles", tiles)
                .put("cache", new JSONObject().put("count", cacheStatus.count).put("bytes", cacheStatus.bytes))
                .put("jobs", jobs).put("revision", revision(files));
    }

    synchronized void download(String tile) {
        requireTile(tile);
        if (closed) return;
        TransferJob existing = transfers.get(tile);
        if (existing != null && existing.active()) return;
        File installed = tileFile(tile);
        if (installed.isFile() && validRd5(installed)) {
            transfers.put(tile, TransferJob.done(tile, installed.length()));
            trimTransfers();
            return;
        }
        TransferJob job = new TransferJob(tile, "queued");
        transfers.put(tile, job);
        trimTransfers();
        transferWorker.execute(() -> runDownload(job));
    }

    synchronized void cancelDownload(String tile) {
        requireTile(tile);
        TransferJob job = transfers.get(tile);
        if (job != null) job.cancel();
    }

    void importFiles(List<Uri> uris) {
        if (uris == null || uris.isEmpty() || closed) return;
        List<Uri> copy = new ArrayList<>(uris.subList(0, Math.min(uris.size(), 64)));
        transferWorker.execute(() -> {
            for (Uri uri : copy) {
                if (closed) return;
                importOne(uri);
            }
        });
    }

    synchronized boolean delete(String tile) {
        requireTile(tile);
        TransferJob job = transfers.get(tile);
        if (job != null && job.active()) job.cancel();
        File file = tileFile(tile);
        boolean changed = file.isFile() && file.delete();
        if (changed) roadsChanged();
        return changed;
    }

    synchronized void clearCache() {
        cacheEpoch++;
        cache.bumpRoadRevision();
        cache.clear();
    }

    synchronized JSONObject submitRoute(JSONObject payload) throws Exception {
        RouteRequest request = RouteRequest.parse(payload);
        RouteJob old = routes.get(request.id);
        if (old != null) {
            if (!old.key.equals(request.key)) return unavailable(request.id, "路线编号已被其他请求使用");
            return old.json();
        }
        String revision = revision(null);
        String cached = cache.get(request.key, revision);
        if (cached != null) {
            RouteJob complete = RouteJob.cached(request, cached, routeGeneration, cacheEpoch);
            routes.put(request.id, complete);
            trimRoutes();
            return complete.json();
        }
        List<String> missing = missingTiles(request.from, request.to);
        if (!missing.isEmpty()) return new JSONObject().put("id", request.id)
                .put("status", "missing").put("missing", new JSONArray(missing));
        if (!profilesReady(request.profile)) return unavailable(request.id, "离线路由引擎配置不可用");
        RouteJob job = new RouteJob(request, routeGeneration, cacheEpoch);
        routes.put(request.id, job);
        trimRoutes();
        routeWorker.execute(() -> runRoute(job, revision));
        return job.json();
    }

    synchronized JSONObject routeStatus(long id) {
        RouteJob job = routes.get(id);
        return job == null ? unavailable(id, "路线请求不存在或已过期") : job.json();
    }

    synchronized JSONObject cachedRoutes(JSONObject payload) throws Exception {
        String profile = payload.optString("profile");
        JSONArray pairs = payload.getJSONArray("pairs");
        if ((!"foot".equals(profile) && !"car".equals(profile)) || pairs.length() > 48) {
            throw new IllegalArgumentException("invalid route cache batch");
        }
        String revision = revision(null);
        JSONArray results = new JSONArray();
        if (revision.equals(payload.optString("revision"))) {
            List<RouteRequest> requests = new ArrayList<>(pairs.length());
            List<String> keys = new ArrayList<>(pairs.length());
            for (int index = 0; index < pairs.length(); index++) {
                JSONArray pair = pairs.getJSONArray(index);
                RouteRequest route = new RouteRequest(index + 1L, RouteRequest.coordinate(pair.getJSONArray(0)),
                        RouteRequest.coordinate(pair.getJSONArray(1)), profile);
                requests.add(route);
                keys.add(route.key);
            }
            Map<String, String> cached = cache.getMany(keys, revision);
            for (RouteRequest route : requests) {
                String text = cached.get(route.key);
                results.put(text == null ? JSONObject.NULL : RouteJob.cached(route, text, routeGeneration, cacheEpoch).json());
            }
        }
        return new JSONObject().put("revision", revision).put("routes", results);
    }

    synchronized void cancelRoute(long id) {
        RouteJob job = routes.get(id);
        if (job != null) job.cancel();
    }

    synchronized void resetRoutes() {
        routeGeneration++;
        for (RouteJob route : routes.values()) route.cancel();
        routes.clear();
    }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        resetRoutes();
        for (TransferJob job : transfers.values()) job.cancel();
        transferWorker.shutdownNow();
        routeWorker.shutdownNow();
        cache.close();
    }

    private void runDownload(TransferJob job) {
        File temporary = new File(segmentDir, "." + job.tile + "." + UUID.randomUUID() + ".download");
        HttpURLConnection connection = null;
        try {
            job.status("downloading", null);
            URL url = new URL(DOWNLOAD_BASE + job.tile);
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept-Encoding", "identity");
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IOException("下载服务返回 " + code);
            long expected = connection.getContentLengthLong();
            if (expected > MAX_TILE_BYTES) throw new IOException("路网文件超过大小限制");
            job.total = Math.max(0L, expected);
            try (InputStream input = new BufferedInputStream(connection.getInputStream())) {
                streamToFile(input, temporary, job);
            }
            if (job.cancelled) throw new Cancelled();
            validateRd5(temporary);
            synchronized (this) {
                ensureCurrent(job);
                replaceAtomically(temporary, tileFile(job.tile));
                roadsChanged();
                job.loaded = tileFile(job.tile).length();
                job.total = job.loaded;
                job.status("done", null);
            }
        } catch (Cancelled cancelled) {
            job.status("cancelled", null);
        } catch (OutOfMemoryError memory) {
            job.status("error", "设备内存不足，无法校验路网文件");
        } catch (Exception failure) {
            job.status("error", safeMessage(failure, "路网下载失败"));
        } finally {
            if (connection != null) connection.disconnect();
            if (temporary.exists()) temporary.delete();
        }
    }

    private void importOne(Uri uri) {
        String name = displayName(uri);
        if (!validTileName(name)) {
            recordImportError(name == null ? "invalid.rd5" : name, "文件名不是合法的 5°×5° BRouter 路网");
            return;
        }
        TransferJob job;
        synchronized (this) {
            TransferJob old = transfers.get(name);
            if (old != null && old.active()) return;
            job = new TransferJob(name, "importing");
            transfers.put(name, job);
            trimTransfers();
        }
        File temporary = new File(segmentDir, "." + name + "." + UUID.randomUUID() + ".import");
        try (InputStream input = new BufferedInputStream(context.getContentResolver().openInputStream(uri))) {
            if (input == null) throw new IOException("无法打开所选文件");
            streamToFile(input, temporary, job);
            if (job.cancelled) throw new Cancelled();
            validateRd5(temporary);
            synchronized (this) {
                ensureCurrent(job);
                replaceAtomically(temporary, tileFile(name));
                roadsChanged();
                job.loaded = tileFile(name).length();
                job.total = job.loaded;
                job.status("done", null);
            }
        } catch (Cancelled cancelled) {
            job.status("cancelled", null);
        } catch (OutOfMemoryError memory) {
            job.status("error", "设备内存不足，无法校验路网文件");
        } catch (Exception failure) {
            job.status("error", safeMessage(failure, "路网导入失败"));
        } finally {
            if (temporary.exists()) temporary.delete();
        }
    }

    private void runRoute(RouteJob job, String revision) {
        boolean locked = false;
        try {
            ROUTING_ENGINE.lockInterruptibly();
            locked = true;
            if (!job.active.getAsBoolean() || job.cancelled || job.generation != currentGeneration()) throw new Cancelled();
            RouteRequest request = job.request;
            if (request == null) throw new Cancelled();
            String existing = cache.get(request.key, revision);
            if (existing != null) {
                job.useCache(existing);
                return;
            }
            RoutingContext routing = new RoutingContext();
            routing.localFunction = new File(profileDir,
                    "foot".equals(request.profile) ? FOOT_PROFILE : CAR_PROFILE).getAbsolutePath();
            routing.memoryclass = 64;
            List<OsmNodeNamed> waypoints = new ArrayList<>();
            waypoints.add(waypoint("from", request.from));
            waypoints.add(waypoint("to", request.to));
            RoutingEngine engine = new RoutingEngine(null, null, segmentDir, waypoints, routing);
            engine.quite = true;
            job.engine = engine;
            if (job.cancelled) engine.terminate();
            engine.doRun(ROUTE_TIMEOUT_MS);
            if (!job.active.getAsBoolean() || job.cancelled || job.generation != currentGeneration()) throw new Cancelled();
            String error = engine.getErrorMessage();
            if (error != null) {
                List<String> missing = missingFromError(error);
                if (!missing.isEmpty()) job.missing(missing);
                else job.rememberUnavailable(cleanEngineMessage(error));
                return;
            }
            OsmTrack track = engine.getFoundTrack();
            if (track == null || track.nodes == null || track.nodes.size() < 2) {
                job.rememberUnavailable("没有找到可用的离线路线");
                return;
            }
            List<double[]> routedPoints = new ArrayList<>();
            for (OsmPathElement node : track.nodes) {
                double lat = node.getILat() / 1_000_000d - 90d;
                double lon = wrapLongitude(node.getILon() / 1_000_000d - 180d);
                if (finiteCoordinate(lat, lon)) routedPoints.add(new double[]{lat, lon});
            }
            if (routedPoints.size() < 2 || routedPoints.size() > 400_000) {
                job.unavailable("离线路线点数异常");
                return;
            }
            double forwardSnap = haversine(request.from[0], request.from[1], routedPoints.get(0)[0], routedPoints.get(0)[1])
                    + haversine(request.to[0], request.to[1], routedPoints.get(routedPoints.size() - 1)[0], routedPoints.get(routedPoints.size() - 1)[1]);
            double reverseSnap = haversine(request.from[0], request.from[1], routedPoints.get(routedPoints.size() - 1)[0], routedPoints.get(routedPoints.size() - 1)[1])
                    + haversine(request.to[0], request.to[1], routedPoints.get(0)[0], routedPoints.get(0)[1]);
            if (reverseSnap < forwardSnap) Collections.reverse(routedPoints);
            double snapLimit = "foot".equals(request.profile) ? 1_000d : 2_000d;
            if (haversine(request.from[0], request.from[1], routedPoints.get(0)[0], routedPoints.get(0)[1]) > snapLimit
                    || haversine(request.to[0], request.to[1], routedPoints.get(routedPoints.size() - 1)[0], routedPoints.get(routedPoints.size() - 1)[1]) > snapLimit) {
                job.rememberUnavailable("起点或终点距离可通行路网过远");
                return;
            }
            List<double[]> points = new ArrayList<>();
            points.add(request.from.clone());
            points.addAll(routedPoints);
            points.add(request.to.clone());
            points = deduplicate(points);
            double routed = polylineLength(points);
            double direct = haversine(request.from[0], request.from[1], request.to[0], request.to[1]);
            if (routed > Math.max(direct * 8d, direct + 100_000d)) {
                job.rememberUnavailable("离线路线绕行距离异常");
                return;
            }
            points = simplify(points, MAX_ROUTE_POINTS);
            JSONArray encoded = encodePoints(points);
            JSONObject cachedResult = new JSONObject().put("points", encoded).put("distanceMeters", routed);
            synchronized (this) {
                if (!closed && job.cacheEpoch == cacheEpoch && job.generation == routeGeneration
                        && !job.cancelled && job.active.getAsBoolean()) {
                    cache.put(request.key, revision, cachedResult.toString());
                }
            }
            job.ready(encoded, routed, false);
        } catch (Cancelled | InterruptedException cancelled) {
            job.cancelled();
        } catch (OutOfMemoryError memory) {
            job.unavailable("设备内存不足，无法完成离线路线计算");
        } catch (Throwable failure) {
            job.unavailable(safeMessage(failure, "离线路线计算失败"));
        } finally {
            if (job.saveUnavailable && !job.cancelled && job.active.getAsBoolean()) {
                try {
                    synchronized (this) {
                        if (!closed && job.cacheEpoch == cacheEpoch && job.generation == routeGeneration) {
                            String result = new JSONObject().put("status", "unavailable").put("message", job.message).toString();
                            cache.put(job.key, revision, result, System.currentTimeMillis() + UNAVAILABLE_ROUTE_TTL_MS);
                        }
                    }
                } catch (Exception ignored) { }
            }
            job.engine = null;
            job.clearCoordinates();
            if (locked) ROUTING_ENGINE.unlock();
        }
    }

    static String walkingKey(double[] from, double[] to) {
        return RouteRequest.key(from, to, "foot");
    }

    /** Uses the same revision, rounded endpoints and SQLite rows as playback and export. */
    final class WalkingBackfill {
        final long roadRevision = cache.roadRevision();
        final String revision;
        WalkingBackfill() throws Exception { revision = OfflineRoadNetwork.this.revision(null); }

        String match(double[] from, double[] to, Set<String> missing, BooleanSupplier active) throws Exception {
            if (!active.getAsBoolean() || roadRevision != cache.roadRevision()) return "interrupted";
            RouteRequest request = new RouteRequest(0, from, to, "foot");
            String cached = cache.get(request.key, revision);
            if (cached != null) return routeCacheStatus(cached);
            List<String> absent = missingTiles(from, to);
            if (!absent.isEmpty()) {
                missing.addAll(absent);
                return "missing";
            }
            if (!profilesReady("foot")) return "unavailable";
            RouteJob job = new RouteJob(request, routeGeneration, cacheEpoch);
            job.active = active;
            runRoute(job, revision);
            if (!active.getAsBoolean() || roadRevision != cache.roadRevision()) return "interrupted";
            if (job.missing != null) {
                for (int i = 0; i < job.missing.length(); i++) missing.add(job.missing.getString(i));
            }
            return job.status;
        }
    }

    /** Resolves cached or locally computable walking-road coordinates for widget route playback. */
    List<double[]> resolveWalkingSegment(double[] from, double[] to, int maxPoints) {
        try {
            String rev = revision(null);
            RouteRequest request = new RouteRequest(0, from, to, "foot");
            String cached = cache.get(request.key, rev);
            JSONArray encoded = null;
            if (cached != null) {
                if (cached.startsWith("{\"status\":")) return null;
                encoded = new JSONObject(cached).optJSONArray("points");
            } else if (missingTiles(from, to).isEmpty() && profilesReady("foot")) {
                RouteJob job = new RouteJob(request, routeGeneration, cacheEpoch);
                job.active = () -> !closed;
                runRoute(job, rev);
                if ("ready".equals(job.status)) encoded = job.points;
            }
            if (encoded == null || encoded.length() < 2) return null;
            List<double[]> raw = new ArrayList<>(encoded.length());
            for (int i = 0; i < encoded.length(); i++) {
                JSONArray pt = encoded.optJSONArray(i);
                if (pt == null || pt.length() < 2) continue;
                double lat = pt.optDouble(0, Double.NaN);
                double lon = pt.optDouble(1, Double.NaN);
                if (finiteCoordinate(lat, lon)) raw.add(new double[]{lat, lon});
            }
            if (raw.size() < 2) return null;
            return simplify(raw, Math.max(4, maxPoints));
        } catch (Exception unavailable) {
            return null;
        }
    }

    private static String routeCacheStatus(String value) throws Exception {
        return value.startsWith("{\"status\":") ? new JSONObject(value).optString("status", "ready") : "ready";
    }

    private synchronized long currentGeneration() { return routeGeneration; }

    private synchronized void roadsChanged() {
        cacheEpoch++;
        resetRoutes();
        cache.bumpRoadRevision();
        cache.clear();
    }

    private void ensureCurrent(TransferJob job) throws Cancelled {
        if (closed || job.cancelled || transfers.get(job.tile) != job) throw new Cancelled();
    }

    private void streamToFile(InputStream input, File target, TransferJob job) throws IOException, Cancelled {
        byte[] buffer = new byte[64 * 1024];
        long count = 0;
        try (FileOutputStream file = new FileOutputStream(target);
             BufferedOutputStream output = new BufferedOutputStream(file)) {
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (job.cancelled || closed || Thread.currentThread().isInterrupted()) throw new Cancelled();
                count += read;
                if (count > MAX_TILE_BYTES) throw new IOException("路网文件超过大小限制");
                output.write(buffer, 0, read);
                job.loaded = count;
            }
            output.flush();
            file.getFD().sync();
        }
    }

    private static void validateRd5(File file) throws IOException {
        validateRd5Header(file);
        String integrity = PhysicalFile.checkFileIntegrity(file);
        if (integrity != null) throw new IOException(integrity);
    }

    private static void validateRd5Header(File file) throws IOException {
        if (!file.isFile() || file.length() < MIN_TILE_BYTES) throw new IOException("路网文件过小或不完整");
        int version = PhysicalFile.checkVersionIntegrity(file);
        if (version != LOOKUP_VERSION) throw new IOException("路网版本不匹配，需要版本 " + LOOKUP_VERSION);
        try (java.io.RandomAccessFile data = new java.io.RandomAccessFile(file, "r")) {
            byte[] header = new byte[200];
            data.readFully(header);
            long previous = 200;
            for (int offset = 0; offset < header.length; offset += 8) {
                long value = 0;
                for (int i = 0; i < 8; i++) value = (value << 8) | (header[offset + i] & 0xffL);
                long index = value & 0x0000ffffffffffffL;
                if (index < previous || index > file.length()) throw new IOException("路网索引损坏");
                previous = index;
            }
        }
    }

    private static boolean validRd5(File file) {
        try { validateRd5Header(file); return true; }
        catch (IOException invalid) { return false; }
    }

    private static void replaceAtomically(File source, File destination) throws IOException {
        try {
            Files.move(source.toPath(), destination.toPath(), StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING);
            return;
        } catch (AtomicMoveNotSupportedException unsupported) {
            // Same-directory rename below retains the old file until the replacement is ready.
        }
        File backup = new File(destination.getParentFile(), "." + destination.getName() + ".backup");
        if (backup.exists() && !backup.delete()) throw new IOException("无法清理路网备份");
        boolean hadOld = destination.isFile();
        if (hadOld && !destination.renameTo(backup)) throw new IOException("无法保护旧路网文件");
        if (!source.renameTo(destination)) {
            if (hadOld) backup.renameTo(destination);
            throw new IOException("无法安装新路网文件");
        }
        if (hadOld && !backup.delete()) backup.deleteOnExit();
    }

    private void installProfile(String name) {
        File destination = new File(profileDir, name);
        if (destination.isFile() && destination.length() > 0) return;
        File temporary = new File(profileDir, "." + name + "." + UUID.randomUUID() + ".asset");
        try (InputStream input = context.getAssets().open(ASSET_ROOT + name)) {
            TransferJob copy = new TransferJob(name, "importing");
            streamToFile(input, temporary, copy);
            replaceAtomically(temporary, destination);
        } catch (Exception ignored) {
            if (temporary.exists()) temporary.delete();
        }
    }

    private boolean profilesReady(String profile) {
        File lookups = new File(profileDir, "lookups.dat");
        File selected = new File(profileDir, "foot".equals(profile) ? FOOT_PROFILE : CAR_PROFILE);
        return lookups.isFile() && lookups.length() > 0 && selected.isFile() && selected.length() > 0;
    }

    private String revision(File[] supplied) throws Exception {
        File[] files = supplied;
        if (files == null) files = segmentDir.listFiles((dir, name) -> validTileName(name));
        if (files == null) files = new File[0];
        Arrays.sort(files, Comparator.comparing(File::getName));
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        digest.update(("brouter-1.7.10/lookup-" + LOOKUP_VERSION).getBytes(StandardCharsets.UTF_8));
        digest.update(Long.toString(cache.roadRevision()).getBytes(StandardCharsets.US_ASCII));
        for (File file : files) {
            digest.update(file.getName().getBytes(StandardCharsets.UTF_8));
            digest.update(Long.toString(file.length()).getBytes(StandardCharsets.US_ASCII));
            digest.update(Long.toString(file.lastModified()).getBytes(StandardCharsets.US_ASCII));
        }
        byte[] hash = digest.digest();
        StringBuilder value = new StringBuilder(24);
        for (int i = 0; i < 12; i++) value.append(String.format(Locale.US, "%02x", hash[i]));
        return value.toString();
    }

    private File tileFile(String tile) { return new File(segmentDir, tile); }

    private static void requireTile(String tile) {
        if (!validTileName(tile)) throw new IllegalArgumentException("invalid tile");
    }

    private String displayName(Uri uri) {
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return null;
        try (Cursor cursor = context.getContentResolver().query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                return name == null || name.contains("/") || name.contains("\\") ? null : name;
            }
        } catch (RuntimeException ignored) { }
        return null;
    }

    private synchronized void recordImportError(String name, String message) {
        String safe = validTileName(name) ? name : "invalid.rd5";
        TransferJob job = new TransferJob(safe, "error");
        job.message = message;
        transfers.put(safe, job);
        trimTransfers();
    }

    private synchronized void trimTransfers() {
        if (transfers.size() <= MAX_JOBS) return;
        Iterator<Map.Entry<String, TransferJob>> iterator = transfers.entrySet().iterator();
        while (transfers.size() > MAX_JOBS && iterator.hasNext()) {
            if (!iterator.next().getValue().active()) iterator.remove();
        }
    }

    private synchronized void trimRoutes() {
        Iterator<Map.Entry<Long, RouteJob>> iterator = routes.entrySet().iterator();
        while (routes.size() > MAX_RESULTS && iterator.hasNext()) {
            RouteJob job = iterator.next().getValue();
            if (job.complete()) iterator.remove();
        }
    }

    private List<String> missingTiles(double[] from, double[] to) {
        Set<String> needed = new LinkedHashSet<>();
        double distance = haversine(from[0], from[1], to[0], to[1]);
        int samples = Math.max(1, (int) Math.ceil(distance / 25_000d));
        double deltaLon = shortestLongitudeDelta(from[1], to[1]);
        for (int i = 0; i <= samples; i++) {
            double fraction = i / (double) samples;
            needed.add(tileFor(from[0] + (to[0] - from[0]) * fraction,
                    wrapLongitude(from[1] + deltaLon * fraction)));
        }
        List<String> missing = new ArrayList<>();
        for (String tile : needed) if (!validRd5(tileFile(tile))) missing.add(tile);
        return missing;
    }

    private static String tileFor(double lat, double lon) {
        lon = Math.max(-180d, Math.min(179.999999d, lon));
        lat = Math.max(-90d, Math.min(89.999999d, lat));
        int west = (int) Math.floor(lon / 5d) * 5;
        int south = (int) Math.floor(lat / 5d) * 5;
        return (west < 0 ? "W" + -west : "E" + west) + "_" + (south < 0 ? "S" + -south : "N" + south) + ".rd5";
    }

    private static List<String> missingFromError(String error) {
        Matcher matcher = Pattern.compile("(?:datafile |file )([EW][0-9]{1,3}_[NS][0-9]{1,2}\\.rd5)(?: not found)?").matcher(error);
        List<String> missing = new ArrayList<>();
        while (matcher.find()) if (validTileName(matcher.group(1)) && !missing.contains(matcher.group(1))) missing.add(matcher.group(1));
        return missing;
    }

    private static OsmNodeNamed waypoint(String name, double[] coordinate) {
        OsmNodeNamed node = new OsmNodeNamed();
        node.name = name;
        node.ilon = 180_000_000 + (int) Math.round(coordinate[1] * 1_000_000d);
        node.ilat = 90_000_000 + (int) Math.round(coordinate[0] * 1_000_000d);
        return node;
    }

    private static JSONArray encodePoints(List<double[]> points) throws Exception {
        JSONArray encoded = new JSONArray();
        for (double[] point : points) encoded.put(new JSONArray().put(point[0]).put(point[1]));
        return encoded;
    }

    /** Old cache rows stored only the encoded JSONArray, so retain a distance fallback. */
    private static double encodedPolylineLength(JSONArray points) throws Exception {
        double distance = 0d;
        for (int i = 1; i < points.length(); i++) {
            JSONArray from = points.getJSONArray(i - 1), to = points.getJSONArray(i);
            distance += haversine(from.getDouble(0), from.getDouble(1), to.getDouble(0), to.getDouble(1));
        }
        return distance;
    }

    private static List<double[]> deduplicate(List<double[]> points) {
        List<double[]> unique = new ArrayList<>();
        for (double[] point : points) {
            if (unique.isEmpty() || haversine(point[0], point[1], unique.get(unique.size() - 1)[0],
                    unique.get(unique.size() - 1)[1]) > 0.2d) unique.add(point);
        }
        return unique;
    }

    private static List<double[]> simplify(List<double[]> points, int maximum) {
        if (points.size() <= maximum) return points;
        double low = 0d, high = 100_000d;
        List<double[]> best = points;
        for (int i = 0; i < 24; i++) {
            double tolerance = (low + high) / 2d;
            List<double[]> candidate = douglasPeucker(points, tolerance);
            if (candidate.size() > maximum) low = tolerance;
            else { high = tolerance; best = candidate; }
        }
        if (best.size() <= maximum) return best;
        List<double[]> capped = new ArrayList<>();
        for (int i = 0; i < maximum; i++) capped.add(points.get((int) Math.round(i * (points.size() - 1d) / (maximum - 1d))));
        return capped;
    }

    private static List<double[]> douglasPeucker(List<double[]> points, double tolerance) {
        boolean[] keep = new boolean[points.size()];
        keep[0] = keep[points.size() - 1] = true;
        ArrayDeque<int[]> stack = new ArrayDeque<>();
        stack.push(new int[]{0, points.size() - 1});
        while (!stack.isEmpty()) {
            int[] range = stack.pop();
            double maximum = -1d;
            int chosen = -1;
            for (int i = range[0] + 1; i < range[1]; i++) {
                double distance = segmentDistance(points.get(i), points.get(range[0]), points.get(range[1]));
                if (distance > maximum) { maximum = distance; chosen = i; }
            }
            if (chosen >= 0 && maximum > tolerance) {
                keep[chosen] = true;
                stack.push(new int[]{range[0], chosen});
                stack.push(new int[]{chosen, range[1]});
            }
        }
        List<double[]> result = new ArrayList<>();
        for (int i = 0; i < points.size(); i++) if (keep[i]) result.add(points.get(i));
        return result;
    }

    private static double segmentDistance(double[] point, double[] start, double[] end) {
        double meanLat = Math.toRadians((start[0] + end[0] + point[0]) / 3d);
        double sx = 0d, sy = start[0] * 111_320d;
        double ex = shortestLongitudeDelta(start[1], end[1]) * 111_320d * Math.cos(meanLat);
        double ey = end[0] * 111_320d;
        double px = shortestLongitudeDelta(start[1], point[1]) * 111_320d * Math.cos(meanLat);
        double py = point[0] * 111_320d;
        double dx = ex - sx, dy = ey - sy;
        double denominator = dx * dx + dy * dy;
        double t = denominator == 0d ? 0d : Math.max(0d, Math.min(1d, ((px - sx) * dx + (py - sy) * dy) / denominator));
        return Math.hypot(px - (sx + t * dx), py - (sy + t * dy));
    }

    private static double polylineLength(List<double[]> points) {
        double distance = 0d;
        for (int i = 1; i < points.size(); i++) distance += haversine(points.get(i - 1)[0], points.get(i - 1)[1], points.get(i)[0], points.get(i)[1]);
        return distance;
    }

    private static double haversine(double lat1, double lon1, double lat2, double lon2) {
        double p1 = Math.toRadians(lat1), p2 = Math.toRadians(lat2);
        double dp = Math.toRadians(lat2 - lat1), dl = Math.toRadians(shortestLongitudeDelta(lon1, lon2));
        double a = Math.sin(dp / 2d) * Math.sin(dp / 2d)
                + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2d) * Math.sin(dl / 2d);
        return 6_371_000d * 2d * Math.atan2(Math.sqrt(a), Math.sqrt(1d - a));
    }

    private static double shortestLongitudeDelta(double from, double to) {
        double delta = (to - from) % 360d;
        if (delta > 180d) delta -= 360d;
        if (delta < -180d) delta += 360d;
        return delta;
    }

    private static double wrapLongitude(double value) {
        double wrapped = (value + 180d) % 360d;
        if (wrapped < 0d) wrapped += 360d;
        return wrapped - 180d;
    }

    private static boolean finiteCoordinate(double lat, double lon) {
        return Double.isFinite(lat) && Double.isFinite(lon) && lat >= -90d && lat <= 90d && lon >= -180d && lon <= 180d;
    }

    private static JSONObject unavailable(String message) {
        try { return new JSONObject().put("status", "unavailable").put("message", message); }
        catch (Exception impossible) { return new JSONObject(); }
    }

    private static JSONObject unavailable(long id, String message) {
        try { return unavailable(message).put("id", id); }
        catch (Exception impossible) { return new JSONObject(); }
    }

    private static String cleanEngineMessage(String message) {
        if (message == null || message.isEmpty()) return "没有找到可用的离线路线";
        if (message.length() > 240) message = message.substring(0, 240);
        return message.replaceAll("[/\\\\][^ ]+", "路网文件");
    }

    private static String safeMessage(Throwable failure, String fallback) {
        String message = failure.getMessage();
        if (message == null || message.trim().isEmpty()) return fallback;
        message = message.replaceAll("[/\\\\][^ ]+", "本地文件");
        return message.length() <= 240 ? message : message.substring(0, 240);
    }

    private static final class Cancelled extends Exception { }

    private static final class TransferJob {
        final String tile;
        volatile String status;
        volatile long loaded;
        volatile long total;
        volatile String message;
        volatile boolean cancelled;

        TransferJob(String tile, String status) { this.tile = tile; this.status = status; }
        static TransferJob done(String tile, long bytes) {
            TransferJob job = new TransferJob(tile, "done"); job.loaded = job.total = bytes; return job;
        }
        boolean active() { return "queued".equals(status) || "downloading".equals(status) || "importing".equals(status); }
        void cancel() { cancelled = true; if ("queued".equals(status)) status = "cancelled"; }
        void status(String value, String detail) { status = value; message = detail; }
        JSONObject json() throws Exception {
            JSONObject value = new JSONObject().put("tile", tile).put("status", status)
                    .put("loaded", loaded).put("total", total);
            if (message != null) value.put("message", message);
            return value;
        }
    }

    private static final class RouteRequest {
        final long id;
        double[] from;
        double[] to;
        final String profile;
        final String key;

        RouteRequest(long id, double[] from, double[] to, String profile) {
            this.id = id; this.from = from; this.to = to; this.profile = profile;
            key = key(from, to, profile);
        }

        static String key(double[] from, double[] to, String profile) {
            return rounded(from[0]) + "," + rounded(from[1]) + ";" + rounded(to[0]) + "," + rounded(to[1]) + ";" + profile;
        }

        static RouteRequest parse(JSONObject value) throws Exception {
            long id = value.optLong("id", -1L);
            if (id <= 0L) throw new IllegalArgumentException("invalid id");
            double[] from = coordinate(value.optJSONArray("from"));
            double[] to = coordinate(value.optJSONArray("to"));
            String profile = value.optString("profile", "car");
            if (!"car".equals(profile) && !"foot".equals(profile)) throw new IllegalArgumentException("invalid profile");
            double distance = haversine(from[0], from[1], to[0], to[1]);
            if (distance > MAX_ROUTE_METERS) throw new IllegalArgumentException("route too long");
            if (distance < 1d) throw new IllegalArgumentException("route too short");
            return new RouteRequest(id, from, to, profile);
        }

        private static double[] coordinate(JSONArray array) throws Exception {
            if (array == null || array.length() != 2) throw new IllegalArgumentException("invalid coordinate");
            double lat = array.getDouble(0), lon = array.getDouble(1);
            if (!finiteCoordinate(lat, lon)) throw new IllegalArgumentException("invalid coordinate");
            return new double[]{lat, lon};
        }

        private static String rounded(double value) { return String.format(Locale.US, "%.5f", value); }
    }

    private static final class RouteJob {
        final long id;
        final String key;
        final long generation;
        final long cacheEpoch;
        RouteRequest request;
        volatile String status = "pending";
        volatile JSONArray points;
        volatile double distanceMeters = Double.NaN;
        volatile JSONArray missing;
        volatile String message;
        volatile boolean cached;
        volatile boolean cancelled;
        volatile RoutingEngine engine;
        BooleanSupplier active = () -> true;
        boolean saveUnavailable;

        RouteJob(RouteRequest request, long generation, long cacheEpoch) {
            this.id = request.id; this.key = request.key; this.request = request;
            this.generation = generation; this.cacheEpoch = cacheEpoch;
        }
        static RouteJob cached(RouteRequest request, String encoded, long generation, long cacheEpoch) throws Exception {
            RouteJob job = new RouteJob(request, generation, cacheEpoch);
            job.useCache(encoded);
            job.clearCoordinates();
            return job;
        }
        void useCache(String encoded) throws Exception {
            String value = encoded.trim();
            JSONArray points;
            double distance;
            if (value.startsWith("{")) {
                JSONObject result = new JSONObject(value);
                if ("unavailable".equals(result.optString("status"))) {
                    unavailable(result.optString("message"));
                    cached = true;
                    return;
                }
                points = result.getJSONArray("points");
                distance = result.optDouble("distanceMeters", Double.NaN);
            } else {
                points = new JSONArray(value);
                distance = Double.NaN;
            }
            if (!Double.isFinite(distance) || distance <= 0d) distance = encodedPolylineLength(points);
            ready(points, distance, true);
        }
        void ready(JSONArray value, double distance, boolean fromCache) {
            points = value; distanceMeters = distance; cached = fromCache; status = "ready";
        }
        void missing(List<String> names) { missing = new JSONArray(names); status = "missing"; }
        void unavailable(String detail) { message = detail; status = "unavailable"; }
        void rememberUnavailable(String detail) { unavailable(detail); saveUnavailable = true; }
        void cancelled() { status = "unavailable"; message = "路线计算已取消"; }
        void cancel() { cancelled = true; RoutingEngine running = engine; if (running != null) running.terminate(); cancelled(); }
        void clearCoordinates() { if (request != null) { request.from = null; request.to = null; request = null; } }
        boolean complete() { return !"pending".equals(status); }
        JSONObject json() {
            try {
                JSONObject value = new JSONObject().put("id", id).put("status", status);
                if (points != null) value.put("points", points);
                if (Double.isFinite(distanceMeters) && distanceMeters > 0d) value.put("distanceMeters", distanceMeters);
                if (missing != null) value.put("missing", missing);
                if (message != null) value.put("message", message);
                if (cached || "ready".equals(status)) value.put("cached", cached);
                return value;
            } catch (Exception impossible) { return OfflineRoadNetwork.unavailable(id, "路线结果编码失败"); }
        }
    }

    private static final class RouteCache extends SQLiteOpenHelper {
        private static final int MAX_CACHED_ROUTES = 24_000;
        private int writes;
        RouteCache(Context context) { super(context, "offline-route-cache.db", null, 2); }
        @Override public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE routes (route_key TEXT NOT NULL, revision TEXT NOT NULL, points TEXT NOT NULL, updated_at INTEGER NOT NULL,"
                    + " expires_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(route_key,revision))");
            db.execSQL("CREATE INDEX routes_updated ON routes(updated_at)");
            db.execSQL("CREATE TABLE metadata (name TEXT PRIMARY KEY, value INTEGER NOT NULL)");
            db.execSQL("INSERT INTO metadata(name,value) VALUES('road_revision',1)");
        }
        @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            if (oldVersion < 2) db.execSQL("ALTER TABLE routes ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0");
        }
        synchronized String get(String key, String revision) {
            try (Cursor cursor = getReadableDatabase().query("routes", new String[]{"points"},
                    "route_key=? AND revision=? AND (expires_at=0 OR expires_at>?)",
                    new String[]{key, revision, Long.toString(System.currentTimeMillis())}, null, null, null, "1")) {
                return cursor.moveToFirst() ? cursor.getString(0) : null;
            }
        }
        synchronized Map<String, String> getMany(List<String> keys, String revision) {
            Map<String, String> result = new HashMap<>();
            if (keys.isEmpty()) return result;
            List<String> arguments = new ArrayList<>(keys.size() + 2);
            arguments.add(revision);
            arguments.add(Long.toString(System.currentTimeMillis()));
            arguments.addAll(keys);
            String placeholders = String.join(",", Collections.nCopies(keys.size(), "?"));
            try (Cursor cursor = getReadableDatabase().query("routes", new String[]{"route_key", "points"},
                    "revision=? AND (expires_at=0 OR expires_at>?) AND route_key IN (" + placeholders + ")",
                    arguments.toArray(new String[0]), null, null, null)) {
                while (cursor.moveToNext()) result.put(cursor.getString(0), cursor.getString(1));
            }
            return result;
        }
        synchronized void put(String key, String revision, String points) {
            put(key, revision, points, 0L);
        }
        synchronized void put(String key, String revision, String points, long expiresAt) {
            SQLiteDatabase db = getWritableDatabase();
            ContentValues values = new ContentValues();
            values.put("route_key", key); values.put("revision", revision); values.put("points", points);
            values.put("updated_at", System.currentTimeMillis());
            values.put("expires_at", expiresAt);
            db.insertWithOnConflict("routes", null, values, SQLiteDatabase.CONFLICT_REPLACE);
            if (++writes % 128 == 0) {
                db.execSQL("DELETE FROM routes WHERE rowid IN (SELECT rowid FROM routes ORDER BY updated_at DESC LIMIT -1 OFFSET ?)",
                        new Object[]{MAX_CACHED_ROUTES});
            }
        }
        synchronized void clear() { getWritableDatabase().delete("routes", null, null); }
        synchronized long roadRevision() {
            try (Cursor cursor = getReadableDatabase().rawQuery(
                    "SELECT value FROM metadata WHERE name='road_revision'", null)) {
                return cursor.moveToFirst() ? cursor.getLong(0) : 1L;
            }
        }
        synchronized void bumpRoadRevision() {
            getWritableDatabase().execSQL(
                    "UPDATE metadata SET value=value+1 WHERE name='road_revision'");
        }
        synchronized Status status() {
            try (Cursor cursor = getReadableDatabase().rawQuery(
                    "SELECT COUNT(*), COALESCE(SUM(LENGTH(points)),0) FROM routes WHERE expires_at=0 OR expires_at>?",
                    new String[]{Long.toString(System.currentTimeMillis())})) {
                cursor.moveToFirst(); return new Status(cursor.getLong(0), cursor.getLong(1));
            }
        }
        static final class Status { final long count, bytes; Status(long count, long bytes) { this.count = count; this.bytes = bytes; } }
    }
}
