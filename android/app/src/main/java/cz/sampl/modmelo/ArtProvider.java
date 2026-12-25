package cz.sampl.modmelo;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Serves the playing song's cover to the cars' media apps (Android Auto, Android Automotive),
 * which read artwork from a content:// URI rather than from the session's bitmap. Read only,
 * and only the covers PlaybackService wrote to the cache's car-art folder.
 *
 * Also the small pictures of the car's lists (a radio's logo, a song's cover): only https
 * pictures PlaybackService listed (iconUri), loaded when the car first asks for one and kept
 * in the cache's car-icons folder (the newest few hundred).
 */
public class ArtProvider extends ContentProvider {

    private static final String DIR = "car-art";
    private static final String ICONS = "car-icons";
    private static final int ICONS_KEPT = 400;
    // icon name -> its https URL, for the pictures of the lists the car was given
    private static final ConcurrentHashMap<String, String> ICON_URLS = new ConcurrentHashMap<>();

    /** The content:// URI of a list's picture (an https URL), or null for none. */
    static String iconUri(Context ctx, String url) {
        if (url == null || !url.startsWith("https://") || url.length() > 2000) return null;
        try {
            byte[] h = MessageDigest.getInstance("SHA-1").digest(url.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder("icon-");
            for (int i = 0; i < 10; i++) sb.append(String.format("%02x", h[i]));
            String name = sb.append(".jpg").toString();
            ICON_URLS.put(name, url);
            return "content://" + ctx.getPackageName() + ".art/" + name;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * A tile with initials for a radio without a logo ("<hue>:<initials>", as the Radio screen
     * draws it), drawn when the car asks for it.
     */
    static String badgeUri(Context ctx, String badge) {
        int colon = badge == null ? -1 : badge.indexOf(':');
        if (colon <= 0) return null;
        try {
            int hue = Integer.parseInt(badge.substring(0, colon)) % 360;
            String text = badge.substring(colon + 1);
            if (text.isEmpty() || text.length() > 4) return null;
            StringBuilder sb = new StringBuilder("badge-").append(hue).append('-');
            for (byte b : text.getBytes("UTF-8")) sb.append(String.format("%02x", b));
            return "content://" + ctx.getPackageName() + ".art/" + sb.append(".png");
        } catch (Exception e) {
            return null;
        }
    }

    private static ParcelFileDescriptor badge(String name) throws FileNotFoundException {
        try {
            String[] parts = name.substring(6, name.length() - 4).split("-");
            int hue = Integer.parseInt(parts[0]);
            byte[] bytes = new byte[parts[1].length() / 2];
            for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(parts[1].substring(i * 2, i * 2 + 2), 16);
            String text = new String(bytes, "UTF-8");
            int size = 256;
            Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            android.graphics.Canvas c = new android.graphics.Canvas(b);
            android.graphics.Paint bg = new android.graphics.Paint();
            bg.setShader(new android.graphics.LinearGradient(0, 0, size, size,
                hsl(hue, 0.55f, 0.30f), hsl(hue, 0.60f, 0.14f), android.graphics.Shader.TileMode.CLAMP));
            c.drawRect(0, 0, size, size, bg);
            android.graphics.Paint fg = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            fg.setColor(hsl(hue, 0.90f, 0.80f));
            fg.setTextSize(size * 0.38f);
            fg.setTextAlign(android.graphics.Paint.Align.CENTER);
            fg.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
            android.graphics.Rect r = new android.graphics.Rect();
            fg.getTextBounds(text, 0, text.length(), r);
            c.drawText(text, size / 2f, size / 2f - r.exactCenterY(), fg);
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            new Thread(() -> {
                try (java.io.OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    b.compress(Bitmap.CompressFormat.PNG, 100, out);
                } catch (Exception ignored) {}
            }, "ModMelo-badge").start();
            return pipe[0];
        } catch (Exception e) {
            throw new FileNotFoundException(name);
        }
    }

    private static int hsl(float h, float s, float l) {
        float a = s * Math.min(l, 1 - l);
        float[] rgb = new float[3];
        int[] n = { 0, 8, 4 };
        for (int i = 0; i < 3; i++) {
            float k = (n[i] + h / 30f) % 12;
            rgb[i] = l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1));
        }
        return 0xFF000000 | (Math.round(rgb[0] * 255) << 16) | (Math.round(rgb[1] * 255) << 8) | Math.round(rgb[2] * 255);
    }

    private File icon(String name) throws FileNotFoundException {
        File dir = new File(getContext().getCacheDir(), ICONS);
        File f = new File(dir, name);
        if (f.isFile()) {
            f.setLastModified(System.currentTimeMillis());
            return f;
        }
        String url = ICON_URLS.get(name);
        if (url == null) throw new FileNotFoundException(name);
        Bitmap b = PlaybackService.loadArt(url);
        if (b == null) throw new FileNotFoundException(name);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new FileNotFoundException(name);
        File tmp = new File(dir, name + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            b.compress(Bitmap.CompressFormat.JPEG, 88, out);
        } catch (Exception e) {
            tmp.delete();
            throw new FileNotFoundException(name);
        }
        if (!tmp.renameTo(f)) {
            tmp.delete();
            throw new FileNotFoundException(name);
        }
        File[] all = dir.listFiles();
        if (all != null && all.length > ICONS_KEPT) {
            Arrays.sort(all, (x, y) -> Long.compare(x.lastModified(), y.lastModified()));
            for (int i = 0; i < all.length - ICONS_KEPT; i++) all[i].delete();
        }
        return f;
    }

    /** Writes the cover and gives its URI; the covers of earlier songs are removed. */
    static String store(Context ctx, Bitmap b, String key) {
        if (ctx == null || b == null) return null;
        try {
            File dir = new File(ctx.getCacheDir(), DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) return null;
            String name = "art-" + key.replaceAll("[^0-9a-zA-Z-]", "") + ".jpg";
            File f = new File(dir, name);
            if (!f.exists()) {
                File[] old = dir.listFiles();
                if (old != null) for (File o : old) o.delete();
                try (FileOutputStream out = new FileOutputStream(f)) {
                    b.compress(Bitmap.CompressFormat.JPEG, 90, out);
                }
            }
            return "content://" + ctx.getPackageName() + ".art/" + name;
        } catch (Exception e) {
            android.util.Log.w("ModMelo", "cover not stored: " + e);
            return null;
        }
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("read only");
        String name = uri.getLastPathSegment();
        if (name != null && name.matches("badge-\\d{1,3}-[0-9a-f]{2,24}\\.png")) return badge(name);
        if (name != null && name.matches("icon-[0-9a-f]{20}\\.jpg")) {
            return ParcelFileDescriptor.open(icon(name), ParcelFileDescriptor.MODE_READ_ONLY);
        }
        if (name == null || !name.matches("art-[0-9a-zA-Z-]+\\.jpg")) throw new FileNotFoundException(String.valueOf(uri));
        File f = new File(new File(getContext().getCacheDir(), DIR), name);
        if (!f.isFile()) throw new FileNotFoundException(String.valueOf(uri));
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String n = uri.getLastPathSegment();
        return n != null && n.endsWith(".png") ? "image/png" : "image/jpeg";
    }

    @Override public boolean onCreate() { return true; }
    @Override public Cursor query(Uri uri, String[] p, String s, String[] a, String o) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
