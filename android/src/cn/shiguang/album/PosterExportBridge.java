package cn.shiguang.album;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Narrow JavaScript bridge for exporting generated media, never an original photo. */
public final class PosterExportBridge {
    static final String JS_NAME = "AlbumExport";
    private static final long MAX_BYTES = 128L * 1024L * 1024L;
    private static final int MAX_CHUNK_CHARS = 256 * 1024;
    private static final long AUTH_LIFETIME_MS = 30_000L;
    private static final long TRANSFER_LIFETIME_MS = 5 * 60_000L;

    interface Host {
        void event(String json);
        void share(String id, File file, String mime, String name, long generation);
    }

    private static final class Authorization {
        final String action;
        final long expiresAt;
        Authorization(String action, long expiresAt) {
            this.action = action;
            this.expiresAt = expiresAt;
        }
    }

    private static final class Transfer {
        final String id;
        final String action;
        final String mime;
        final String name;
        final long expectedBytes;
        final long expiresAt;
        final File file;
        final long generation;
        long queuedChars;
        int queuedChunks;
        long writtenBytes;
        OutputStream output;
        boolean terminal;
        boolean finishQueued;
        boolean committing;

        Transfer(String id, String action, String mime, String name, long expectedBytes,
                File file, long generation) {
            this.id = id;
            this.action = action;
            this.mime = mime;
            this.name = name;
            this.expectedBytes = expectedBytes;
            this.expiresAt = System.currentTimeMillis() + TRANSFER_LIFETIME_MS;
            this.file = file;
            this.generation = generation;
        }
    }

    private final Context context;
    private final Host host;
    private final File directory;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String, Authorization> authorizations = new HashMap<>();
    private final Map<String, Transfer> transfers = new HashMap<>();
    private boolean trusted;
    private boolean closed;
    private long generation;

    PosterExportBridge(Context context, Host host) {
        this.context = context.getApplicationContext();
        this.host = host;
        directory = PosterExportProvider.stagingDirectory(context);
        worker.execute(this::cleanupDirectory);
    }

    synchronized JSONObject authorize(String action) {
        if (closed || !trusted || !("share".equals(action) || "save".equals(action))) return null;
        authorizations.clear();
        String token = UUID.randomUUID().toString();
        long expiresAt = System.currentTimeMillis() + AUTH_LIFETIME_MS;
        authorizations.put(token, new Authorization(action, expiresAt));
        try {
            return new JSONObject().put("token", token).put("action", action)
                    .put("expiresAt", expiresAt);
        } catch (Exception impossible) {
            return null;
        }
    }

    synchronized void setTrusted(boolean value) {
        trusted = value;
        if (!value) {
            generation++;
            authorizations.clear();
            cancelPendingLocked(false);
        }
    }

    @JavascriptInterface public synchronized String begin(String token, String mime,
            String requestedName, long totalBytes) {
        Authorization authorization = authorizations.remove(token);
        if (closed || !trusted || authorization == null
                || System.currentTimeMillis() > authorization.expiresAt) {
            return response(false, null, "导出授权已失效，请重新点击分享或保存");
        }
        String extension = extension(mime);
        if (extension == null || totalBytes <= 0 || totalBytes > MAX_BYTES) {
            return response(false, null, "仅支持 128 MB 以内的 PNG、JPEG、GIF、MP4 或 WebM");
        }
        String id = UUID.randomUUID().toString();
        String name = safeName(requestedName, extension);
        if ((!directory.isDirectory() && !directory.mkdirs()) || !directory.isDirectory()) {
            return response(false, null, "无法创建本机导出缓存");
        }
        Transfer transfer = new Transfer(id, authorization.action, mime, name, totalBytes,
                new File(directory, id + extension), generation);
        transfers.put(id, transfer);
        worker.execute(() -> open(transfer));
        return response(true, id, null);
    }

    @JavascriptInterface public synchronized String write(String id, String encoded) {
        Transfer transfer = transfers.get(id);
        // The JavaScript bridge runs off the UI thread. Let the file worker
        // catch up so a long movie cannot queue its entire Base64 payload.
        while (transfer != null && !closed && trusted && !transfer.terminal
                && !transfer.finishQueued && transfer.queuedChunks >= 4
                && System.currentTimeMillis() < transfer.expiresAt) {
            try { wait(1000L); }
            catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return response(false, null, "导出已中断");
            }
        }
        if (closed || !trusted || transfer == null || transfer.terminal || transfer.finishQueued
                || encoded == null
                || encoded.length() == 0 || encoded.length() > MAX_CHUNK_CHARS
                || transfer.queuedChunks >= 4 || System.currentTimeMillis() > transfer.expiresAt) {
            return response(false, null, "导出数据块无效或任务已结束");
        }
        long encodedLimit = ((transfer.expectedBytes + 2L) / 3L) * 4L + 2048L;
        if (transfer.queuedChars + encoded.length() > encodedLimit) {
            failLocked(transfer, "导出数据超过声明大小");
            return response(false, null, "导出数据超过声明大小");
        }
        transfer.queuedChars += encoded.length();
        transfer.queuedChunks++;
        worker.execute(() -> {
            try { append(transfer, encoded); }
            finally {
                synchronized (PosterExportBridge.this) {
                    transfer.queuedChunks--;
                    PosterExportBridge.this.notifyAll();
                }
            }
        });
        return response(true, id, null);
    }

    @JavascriptInterface public synchronized String finish(String id) {
        Transfer transfer = transfers.get(id);
        if (closed || !trusted || transfer == null || transfer.terminal) {
            return response(false, null, "导出任务不存在或已结束");
        }
        if (transfer.finishQueued) return response(false, null, "导出任务正在完成");
        transfer.finishQueued = true;
        worker.execute(() -> finishOnWorker(transfer));
        return response(true, id, null);
    }

    @JavascriptInterface public synchronized String cancel(String id) {
        Transfer transfer = transfers.get(id);
        if (transfer == null || transfer.terminal) {
            return response(false, null, "导出任务不存在或已结束");
        }
        if (transfer.committing) {
            return response(false, null, "导出已进入系统保存阶段，无法取消");
        }
        transfers.remove(id);
        transfer.terminal = true;
        cancelOnWorker(transfer, true);
        return response(true, id, null);
    }

    synchronized void close() {
        if (closed) return;
        closed = true;
        trusted = false;
        authorizations.clear();
        cancelPendingLocked(false);
        worker.shutdown();
    }

    synchronized boolean isCurrentGeneration(long expected) {
        return trusted && !closed && generation == expected;
    }

    private void open(Transfer transfer) {
        synchronized (this) {
            if (transfer.terminal || closed) return;
        }
        try {
            transfer.output = new FileOutputStream(transfer.file, false);
        } catch (IOException failure) {
            fail(transfer, "无法创建导出文件");
        }
    }

    private void append(Transfer transfer, String encoded) {
        synchronized (this) {
            if (transfer.terminal || closed) return;
        }
        try {
            if (System.currentTimeMillis() > transfer.expiresAt) throw new IOException("timeout");
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            if (bytes.length == 0 || transfer.writtenBytes + bytes.length > transfer.expectedBytes
                    || transfer.output == null) throw new IOException("invalid size");
            transfer.output.write(bytes);
            transfer.writtenBytes += bytes.length;
        } catch (IllegalArgumentException | IOException failure) {
            fail(transfer, System.currentTimeMillis() > transfer.expiresAt
                    ? "导出超时，请重试" : "导出数据损坏或大小不一致");
        }
    }

    private void finishOnWorker(Transfer transfer) {
        synchronized (this) {
            if (transfer.terminal || closed) return;
        }
        File normalizedFile = null;
        try {
            if (transfer.output == null || transfer.writtenBytes != transfer.expectedBytes
                    || System.currentTimeMillis() > transfer.expiresAt) throw new IOException("incomplete");
            transfer.output.close();
            transfer.output = null;
            if (!matchesMime(transfer.file, transfer.mime)) throw new IOException("invalid type");
            File exportFile = transfer.file;
            String exportMime = transfer.mime;
            String exportName = transfer.name;
            Mp4CompatibilityFixer.VideoProbe videoProbe = null;
            if (exportMime.startsWith("video/")) {
                Mp4CompatibilityFixer.NormalizedVideo normalized =
                        Mp4CompatibilityFixer.normalize(transfer.file, exportMime, directory);
                if (normalized.replaced && normalized.file != null && normalized.file != transfer.file) {
                    normalizedFile = normalized.file;
                    transfer.file.delete();
                    exportFile = normalized.file;
                    exportMime = normalized.mime;
                    String ext = extension(exportMime);
                    if (ext != null) exportName = safeName(exportName, ext);
                }
                videoProbe = new Mp4CompatibilityFixer.VideoProbe(
                        normalized.durationMs, normalized.width, normalized.height);
            }
            if ("share".equals(transfer.action)) {
                synchronized (this) {
                    if (transfer.terminal || closed) {
                        exportFile.delete();
                        return;
                    }
                    transfer.terminal = true;
                    transfers.remove(transfer.id);
                }
                normalizedFile = null;
                host.share(transfer.id, exportFile, exportMime, exportName,
                        transfer.generation);
            } else {
                Uri saved = saveToGallery(exportFile, exportMime, exportName, videoProbe,
                        () -> !cancelled(transfer), () -> claimCommit(transfer));
                exportFile.delete();
                normalizedFile = null;
                succeed(transfer, saved.toString(), "已保存到系统相册");
            }
        } catch (IOException | RuntimeException failure) {
            if (normalizedFile != null) normalizedFile.delete();
            fail(transfer, "导出未完成，请重试");
        }
    }

    synchronized void exportReplay(long replay, File source, String action) {
        if (closed || !trusted || source == null || !("save".equals(action) || "share".equals(action))) return;
        long expected = generation;
        String id = "replay-" + replay;
        String name = "拾光回放-" + System.currentTimeMillis() + ".mp4";
        worker.execute(() -> {
            File copy = null;
            try {
                if (!isCurrentGeneration(expected)) throw new IOException("Replay is stale");
                if ("share".equals(action)) {
                    if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Share directory unavailable");
                    copy = File.createTempFile("shared-replay-", ".mp4", directory);
                    java.nio.file.Files.copy(source.toPath(), copy.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                    host.share(id, copy, "video/mp4", name, expected);
                } else {
                    Mp4CompatibilityFixer.VideoProbe probe = Mp4CompatibilityFixer.probe(source);
                    Uri saved = saveToGallery(source, "video/mp4", name, probe,
                            () -> isCurrentGeneration(expected), () -> isCurrentGeneration(expected));
                    host.event(result(id, action, "success", "已保存回放视频到相册", saved.toString()));
                }
            } catch (IOException | RuntimeException failure) {
                if (copy != null) copy.delete();
                host.event(result(id, action, "error", "回放视频暂时无法导出", null));
            }
        });
    }

    private Uri saveToGallery(File source, String mime, String name,
            Mp4CompatibilityFixer.VideoProbe videoProbe, BooleanSupplier copyAllowed,
            BooleanSupplier claim) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        boolean video = mime.startsWith("video/");
        Uri collection = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                (video ? "Movies/" : "Pictures/") + "拾光");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        long fileSize = source.length();
        if (fileSize > 0L) values.put(MediaStore.MediaColumns.SIZE, fileSize);
        if (video && videoProbe != null) {
            if (videoProbe.durationMs > 0L) values.put(MediaStore.Video.VideoColumns.DURATION, videoProbe.durationMs);
            if (videoProbe.width > 0) values.put(MediaStore.MediaColumns.WIDTH, videoProbe.width);
            if (videoProbe.height > 0) values.put(MediaStore.MediaColumns.HEIGHT, videoProbe.height);
        }
        Uri target = null;
        boolean published = false;
        try {
            target = resolver.insert(collection, values);
            if (target == null) throw new IOException("insert failed");
            try (FileInputStream input = new FileInputStream(source);
                    OutputStream output = resolver.openOutputStream(target, "w")) {
                if (output == null) throw new IOException("open failed");
                byte[] buffer = new byte[32 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (!copyAllowed.getAsBoolean()) throw new IOException("cancelled");
                    output.write(buffer, 0, count);
                }
            }
            if (!claim.getAsBoolean()) throw new IOException("cancelled");
            ContentValues ready = new ContentValues();
            ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (video && videoProbe != null) {
                if (videoProbe.durationMs > 0L) ready.put(MediaStore.Video.VideoColumns.DURATION, videoProbe.durationMs);
                if (videoProbe.width > 0) ready.put(MediaStore.MediaColumns.WIDTH, videoProbe.width);
                if (videoProbe.height > 0) ready.put(MediaStore.MediaColumns.HEIGHT, videoProbe.height);
            }
            if (resolver.update(target, ready, null, null) != 1) {
                throw new IOException("publish failed");
            }
            published = true;
            return target;
        } finally {
            if (!published && target != null) {
                try { resolver.delete(target, null, null); } catch (RuntimeException ignored) { }
            }
        }
    }

    private synchronized boolean cancelled(Transfer transfer) {
        return transfer.terminal || closed || transfer.generation != generation;
    }

    private synchronized boolean claimCommit(Transfer transfer) {
        if (transfer.terminal || closed || transfer.generation != generation) return false;
        transfer.committing = true;
        return true;
    }

    private void cleanupDirectory() {
        File[] files = directory.listFiles();
        if (files == null) return;
        long staleBefore = System.currentTimeMillis() - TRANSFER_LIFETIME_MS;
        for (File file : files) {
            if (file.isFile() && file.lastModified() < staleBefore) file.delete();
        }
    }

    private static boolean matchesMime(File file, String mime) throws IOException {
        byte[] header = new byte[16];
        int count;
        try (FileInputStream input = new FileInputStream(file)) {
            count = input.read(header);
        }
        if (count < 4) return false;
        if ("image/png".equals(mime)) {
            return count >= 8 && (header[0] & 0xff) == 0x89 && header[1] == 'P'
                    && header[2] == 'N' && header[3] == 'G' && header[4] == 0x0d
                    && header[5] == 0x0a && header[6] == 0x1a && header[7] == 0x0a;
        }
        if ("image/jpeg".equals(mime)) {
            return (header[0] & 0xff) == 0xff && (header[1] & 0xff) == 0xd8
                    && (header[2] & 0xff) == 0xff;
        }
        if ("image/gif".equals(mime)) {
            return count >= 6 && header[0] == 'G' && header[1] == 'I' && header[2] == 'F'
                    && header[3] == '8' && (header[4] == '7' || header[4] == '9') && header[5] == 'a';
        }
        if ("video/mp4".equals(mime)) {
            return count >= 12 && header[4] == 'f' && header[5] == 't'
                    && header[6] == 'y' && header[7] == 'p';
        }
        if ("video/webm".equals(mime)) {
            return (header[0] & 0xff) == 0x1a && (header[1] & 0xff) == 0x45
                    && (header[2] & 0xff) == 0xdf && (header[3] & 0xff) == 0xa3;
        }
        return false;
    }

    private synchronized void succeed(Transfer transfer, String uri, String message) {
        if (transfer.terminal) return;
        transfer.terminal = true;
        transfers.remove(transfer.id);
        host.event(result(transfer.id, transfer.action, "success", message, uri));
    }

    private void fail(Transfer transfer, String message) {
        synchronized (this) { failLocked(transfer, message); }
    }

    private void failLocked(Transfer transfer, String message) {
        if (transfer.terminal) return;
        transfer.terminal = true;
        transfers.remove(transfer.id);
        cancelOnWorker(transfer, false);
        host.event(result(transfer.id, transfer.action, "error", message, null));
    }

    private void cancelPendingLocked(boolean report) {
        Iterator<Transfer> iterator = transfers.values().iterator();
        while (iterator.hasNext()) {
            Transfer transfer = iterator.next();
            if (transfer.committing) continue;
            transfer.terminal = true;
            iterator.remove();
            cancelOnWorker(transfer, report);
        }
    }

    private void cancelOnWorker(Transfer transfer, boolean report) {
        Runnable cleanup = () -> {
            try { if (transfer.output != null) transfer.output.close(); } catch (IOException ignored) { }
            transfer.output = null;
            transfer.file.delete();
            if (report) host.event(result(transfer.id, transfer.action, "cancelled", "已取消导出", null));
        };
        if (worker.isShutdown()) {
            cleanup.run();
            return;
        }
        try { worker.execute(cleanup); } catch (RuntimeException rejected) { cleanup.run(); }
    }

    private static String extension(String mime) {
        if ("image/png".equals(mime)) return ".png";
        if ("image/jpeg".equals(mime)) return ".jpg";
        if ("image/gif".equals(mime)) return ".gif";
        if ("video/mp4".equals(mime)) return ".mp4";
        if ("video/webm".equals(mime)) return ".webm";
        return null;
    }

    private static String safeName(String requested, String extension) {
        String base = requested == null ? "" : requested.trim();
        base = base.replaceAll("[^\\p{L}\\p{N}._ -]", "_");
        if (base.length() > 80) base = base.substring(0, 80);
        String lower = base.toLowerCase(Locale.ROOT);
        if (lower.endsWith(extension)) base = base.substring(0, base.length() - extension.length());
        if (base.length() == 0) base = "拾光海报";
        return base + extension;
    }

    private static String response(boolean ok, String id, String error) {
        try {
            JSONObject json = new JSONObject().put("ok", ok);
            if (id != null) json.put("id", id);
            if (error != null) json.put("error", error);
            return json.toString();
        } catch (Exception impossible) {
            return "{\"ok\":false,\"error\":\"导出失败\"}";
        }
    }

    static String result(String id, String action, String status, String message, String uri) {
        try {
            JSONObject json = new JSONObject().put("id", id).put("action", action)
                    .put("status", status);
            if (message != null) json.put("message", message);
            if (uri != null) json.put("uri", uri);
            return json.toString();
        } catch (Exception impossible) {
            return "{\"status\":\"error\"}";
        }
    }
}
