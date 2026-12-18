package cn.shiguang.album;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONObject;

/** Read-only, persistent capability access to short-lived poster files used by ACTION_SEND. */
public final class PosterExportProvider extends ContentProvider {
    private static final long LIFETIME_MS = 10 * 60 * 1000L;
    private static final long MAX_BYTES = 32L * 1024L * 1024L;
    private static final int MAX_METADATA_BYTES = 4096;
    private static final Handler EXPIRATIONS = new Handler(Looper.getMainLooper());

    private static final class SharedFile {
        final File file;
        final File metadata;
        final String mime;
        final String name;
        final long expiresAt;

        SharedFile(File file, File metadata, String mime, String name, long expiresAt) {
            this.file = file;
            this.metadata = metadata;
            this.mime = mime;
            this.name = name;
            this.expiresAt = expiresAt;
        }
    }

    static File stagingDirectory(Context context) {
        return new File(new File(context.getCacheDir(), "poster-export"), "staging");
    }

    private static File sharedDirectory(Context context) {
        return new File(new File(context.getCacheDir(), "poster-export"), "shared");
    }

    static Uri register(Context context, String authority, File source, String mime, String name)
            throws IOException {
        String extension = extension(mime);
        File staging = stagingDirectory(context).getCanonicalFile();
        if (extension == null || source == null || !source.isFile()
                || source.length() <= 0 || source.length() > MAX_BYTES
                || !staging.equals(source.getCanonicalFile().getParentFile())) {
            throw new IOException("Invalid export file");
        }
        File shared = sharedDirectory(context);
        if ((!shared.isDirectory() && !shared.mkdirs()) || !shared.isDirectory()) {
            throw new IOException("Cannot create share cache");
        }
        cleanupExpired(context);
        String token = UUID.randomUUID().toString();
        File target = new File(shared, token + extension);
        File metadata = new File(shared, token + ".json");
        File metadataTemp = new File(shared, token + ".json.tmp");
        long expiresAt = System.currentTimeMillis() + LIFETIME_MS;
        boolean ready = false;
        try {
            if (!source.renameTo(target)) throw new IOException("Cannot move share file");
            JSONObject json = new JSONObject().put("mime", mime).put("name", safeName(name))
                    .put("expiresAt", expiresAt).put("file", target.getName());
            byte[] bytes = json.toString().getBytes(StandardCharsets.UTF_8);
            if (bytes.length > MAX_METADATA_BYTES) throw new IOException("Invalid metadata");
            try (FileOutputStream output = new FileOutputStream(metadataTemp, false)) {
                output.write(bytes);
                output.getFD().sync();
            }
            if (!metadataTemp.renameTo(metadata)) throw new IOException("Cannot publish metadata");
            ready = true;
            scheduleExpiry(new SharedFile(target, metadata, mime, safeName(name), expiresAt));
            return new Uri.Builder().scheme("content").authority(authority)
                    .appendPath("poster").appendPath(token).build();
        } catch (Exception failure) {
            if (failure instanceof IOException) throw (IOException) failure;
            throw new IOException("Cannot register share", failure);
        } finally {
            if (!ready) {
                metadataTemp.delete();
                metadata.delete();
                target.delete();
                source.delete();
            }
        }
    }

    static void discard(Context context, Uri uri) {
        SharedFile file = find(context, uri, false);
        if (file != null) remove(file);
    }

    static void cleanupExpired(Context context) {
        File directory = sharedDirectory(context);
        File[] metadataFiles = directory.listFiles((dir, name) -> name.endsWith(".json"));
        if (metadataFiles == null) return;
        long now = System.currentTimeMillis();
        for (File metadata : metadataFiles) {
            String name = metadata.getName();
            String token = name.substring(0, name.length() - 5);
            Uri uri = new Uri.Builder().scheme("content").authority("local")
                    .appendPath("poster").appendPath(token).build();
            SharedFile file = find(context, uri, false);
            if (file == null) metadata.delete();
            else if (now >= file.expiresAt) remove(file);
            else scheduleExpiry(file);
        }
        File[] temporary = directory.listFiles((dir, name) -> name.endsWith(".tmp"));
        if (temporary != null) {
            for (File file : temporary) {
                if (now - file.lastModified() > LIFETIME_MS) file.delete();
            }
        }
        File[] dataFiles = directory.listFiles((dir, name) -> extensionForFile(name) != null);
        if (dataFiles != null) {
            for (File file : dataFiles) {
                String token = file.getName().substring(0,
                        file.getName().length() - extensionForFile(file.getName()).length());
                if (!new File(directory, token + ".json").isFile()
                        && now - file.lastModified() > LIFETIME_MS) file.delete();
            }
        }
    }

    private static void remove(SharedFile file) {
        file.metadata.delete();
        file.file.delete();
    }

    private static void scheduleExpiry(SharedFile file) {
        EXPIRATIONS.postDelayed(() -> remove(file), Math.min(LIFETIME_MS, Math.max(0L, file.expiresAt - System.currentTimeMillis())));
    }

    private static SharedFile find(Context context, Uri uri, boolean removeExpired) {
        if (context == null || uri == null || uri.getPathSegments().size() != 2
                || !"poster".equals(uri.getPathSegments().get(0))) return null;
        String token = uri.getPathSegments().get(1);
        try {
            if (!UUID.fromString(token).toString().equals(token)) return null;
            File directory = sharedDirectory(context).getCanonicalFile();
            File metadata = new File(directory, token + ".json").getCanonicalFile();
            if (!directory.equals(metadata.getParentFile()) || !metadata.isFile()
                    || metadata.length() <= 0 || metadata.length() > MAX_METADATA_BYTES) return null;
            JSONObject json = new JSONObject(readBounded(metadata));
            String mime = json.getString("mime");
            String extension = extension(mime);
            String fileName = json.getString("file");
            if (extension == null || !fileName.equals(token + extension)) return null;
            File file = new File(directory, fileName).getCanonicalFile();
            long expiresAt = json.getLong("expiresAt");
            if (!directory.equals(file.getParentFile()) || !file.isFile()
                    || file.length() <= 0 || file.length() > MAX_BYTES) return null;
            SharedFile result = new SharedFile(file, metadata, mime,
                    safeName(json.getString("name")), expiresAt);
            if (System.currentTimeMillis() > expiresAt) {
                if (removeExpired) {
                    remove(result);
                    return null;
                }
            }
            return result;
        } catch (Exception invalid) {
            return null;
        }
    }

    private static String readBounded(File file) throws IOException {
        try (FileInputStream input = new FileInputStream(file);
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > MAX_METADATA_BYTES) throw new IOException("Metadata too large");
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String extension(String mime) {
        if ("image/png".equals(mime)) return ".png";
        if ("image/jpeg".equals(mime)) return ".jpg";
        if ("image/gif".equals(mime)) return ".gif";
        if ("video/mp4".equals(mime)) return ".mp4";
        if ("video/webm".equals(mime)) return ".webm";
        return null;
    }

    private static String extensionForFile(String name) {
        String[] extensions = { ".png", ".jpg", ".gif", ".mp4", ".webm" };
        for (String extension : extensions) {
            if (name.endsWith(extension)) return extension;
        }
        return null;
    }

    private static String safeName(String value) {
        String name = value == null ? "拾光海报" : value.replaceAll("[\\p{Cntrl}/\\\\]", "_").trim();
        if (name.length() == 0) name = "拾光海报";
        return name.length() > 100 ? name.substring(0, 100) : name;
    }

    @Override public boolean onCreate() {
        Context context = getContext();
        if (context != null) cleanupExpired(context);
        return true;
    }

    @Override public String getType(Uri uri) {
        SharedFile file = find(getContext(), uri, true);
        return file == null ? null : file.mime;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection,
            String[] selectionArgs, String sortOrder) {
        SharedFile file = find(getContext(), uri, true);
        if (file == null) return null;
        String[] columns = projection == null
                ? new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }
                : projection;
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(file.name);
            else if (OpenableColumns.SIZE.equals(column)) row.add(file.file.length());
            else row.add(null);
        }
        return cursor;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
        SharedFile file = find(getContext(), uri, true);
        if (file == null) throw new FileNotFoundException("Export expired");
        return ParcelFileDescriptor.open(file.file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read only");
    }

    @Override public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read only");
    }

    @Override public int update(Uri uri, ContentValues values, String selection,
            String[] selectionArgs) {
        throw new UnsupportedOperationException("Read only");
    }
}
