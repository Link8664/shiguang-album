package cn.shiguang.album;

import android.content.ContentResolver;
import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.util.AtomicFile;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;

/** Stores a recompressed still photo or a bounded GIF next to the app's private data. */
final class TrailAvatar {
    static final String BABY_GIF = "trail-baby.gif";
    private static final int EDGE = 160;
    private static final int GIF_MAX_BYTES = 8 * 1024 * 1024;
    private static final int GIF_MAX_EDGE = 1280;
    private static final Object STORE_LOCK = new Object();
    private final AtomicFile file;
    private final ContentResolver resolver;

    TrailAvatar(Context context) {
        // Keep the same file used by earlier versions so the selected photo survives updates.
        this(context, "trail-avatar.jpg");
    }

    TrailAvatar(Context context, String filename) {
        resolver = context.getContentResolver();
        file = new AtomicFile(new File(context.getFilesDir(), filename));
    }

    boolean exists() {
        synchronized (STORE_LOCK) { return file.getBaseFile().isFile(); }
    }

    long revision() {
        synchronized (STORE_LOCK) { return file.getBaseFile().lastModified(); }
    }

    void save(Uri source) throws IOException {
        if (!ContentResolver.SCHEME_CONTENT.equals(source.getScheme())) throw new IOException("Invalid image source");
        try (InputStream raw = resolver.openInputStream(source)) {
            if (raw == null) throw new IOException("Image unavailable");
            BufferedInputStream stream = new BufferedInputStream(raw);
            stream.mark(6);
            byte[] header = new byte[6];
            int offset = 0;
            while (offset < header.length) {
                int count = stream.read(header, offset, header.length - offset);
                if (count < 0) break;
                offset += count;
            }
            if (isGif(header)) {
                stream.reset();
                saveGif(stream);
                return;
            }
        }
        saveStill(source);
    }

    void saveStill(Uri source) throws IOException {
        if (!ContentResolver.SCHEME_CONTENT.equals(source.getScheme())) throw new IOException("Invalid image source");
        Bitmap avatar = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, source), TrailAvatar::cropAvatar);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try {
            if (!avatar.compress(Bitmap.CompressFormat.JPEG, 90, bytes)) throw new IOException("Cannot encode avatar");
        } finally {
            avatar.recycle();
        }
        write(bytes.toByteArray());
    }

    private void saveGif(InputStream stream) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int count; (count = stream.read(buffer)) >= 0;) {
            if (bytes.size() + count > GIF_MAX_BYTES) throw new GifTooLarge();
            bytes.write(buffer, 0, count);
        }
        byte[] data = bytes.toByteArray();
        if (data.length < 13) throw new IOException("Truncated GIF");
        int width = (data[6] & 255) | ((data[7] & 255) << 8);
        int height = (data[8] & 255) | ((data[9] & 255) << 8);
        if (Math.max(width, height) > GIF_MAX_EDGE) throw new GifTooLarge();

        Bitmap firstFrame = ImageDecoder.decodeBitmap(source(data), TrailAvatar::cropAvatar);
        firstFrame.recycle();
        write(data);
    }

    private void write(byte[] data) throws IOException {
        synchronized (STORE_LOCK) {
            FileOutputStream output = file.startWrite();
            try {
                output.write(data);
                file.finishWrite(output);
            } catch (IOException | RuntimeException failure) {
                file.failWrite(output);
                throw failure;
            }
        }
    }

    static final class GifTooLarge extends IOException { }

    static boolean isGif(byte[] data) {
        return data.length >= 6 && data[0] == 'G' && data[1] == 'I' && data[2] == 'F'
                && data[3] == '8' && (data[4] == '7' || data[4] == '9') && data[5] == 'a';
    }

    private static ImageDecoder.Source source(byte[] data) {
        return ImageDecoder.createSource(ByteBuffer.wrap(data));
    }

    private static void cropAvatar(ImageDecoder decoder, ImageDecoder.ImageInfo info, ImageDecoder.Source source) {
        resize(decoder, info, true);
        decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
    }

    private static void resize(ImageDecoder decoder, ImageDecoder.ImageInfo info, boolean square) {
        int width = info.getSize().getWidth(), height = info.getSize().getHeight();
        int shortEdge = Math.min(width, height), longEdge = Math.max(width, height);
        double scale = square ? Math.min((double) EDGE / shortEdge, 640d / longEdge) : (double) EDGE / longEdge;
        scale = Math.min(1, scale);
        int scaledWidth = Math.max(1, (int) Math.round(width * scale));
        int scaledHeight = Math.max(1, (int) Math.round(height * scale));
        decoder.setTargetSize(scaledWidth, scaledHeight);
        if (square) {
            int edge = Math.min(scaledWidth, scaledHeight);
            int left = (scaledWidth - edge) / 2, top = (scaledHeight - edge) / 2;
            decoder.setCrop(new Rect(left, top, left + edge, top + edge));
        }
    }

    byte[] bytes() throws IOException {
        synchronized (STORE_LOCK) { return file.readFully(); }
    }

    byte[] bytes(long revision) throws IOException {
        synchronized (STORE_LOCK) {
            return revision > 0 && revision == file.getBaseFile().lastModified() ? file.readFully() : null;
        }
    }

    void remove() {
        synchronized (STORE_LOCK) { file.delete(); }
    }

    Drawable drawable() throws IOException {
        return ImageDecoder.decodeDrawable(source(bytes()), TrailAvatar::cropAvatar);
    }

    static Drawable animatedBaby(AssetManager assets) throws IOException {
        return ImageDecoder.decodeDrawable(ImageDecoder.createSource(assets, BABY_GIF),
                (decoder, info, source) -> resize(decoder, info, false));
    }
}
