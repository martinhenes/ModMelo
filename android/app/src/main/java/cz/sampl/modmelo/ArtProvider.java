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
 * in the cache's car-icons folder (the newest few hundred), and tiles drawn for what has no
 * picture (tileUri: the file type and the archive, a radio's initials).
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

    /** The content:// URI of a list's picture: an https URL or a "tile:" (drawn here), or null. */
    static String uriFor(Context ctx, String art) {
        if (art == null || art.isEmpty()) return null;
        if (art.startsWith("tile:")) return tileUri(ctx, art.substring(5));
        return iconUri(ctx, art);
    }

    /**
     * A picture for what has none (a song without a cover, a radio without a logo):
     * "<from>|<to>|<text colour>|<text>|<small text>", colours as #rrggbb (see carTiles in
     * renderer.js), drawn when the car asks for it.
     */
    static String tileUri(Context ctx, String spec) {
        if (spec == null || spec.length() > 80 || parseTile(spec) == null) return null;
        try {
            StringBuilder sb = new StringBuilder("tile-");
            for (byte b : spec.getBytes("UTF-8")) sb.append(String.format("%02x", b));
            return "content://" + ctx.getPackageName() + ".art/" + sb.append(".png");
        } catch (Exception e) {
            return null;
        }
    }

    private static String[] parseTile(String spec) {
        String[] p = spec.split("\\|", -1);
        if (p.length != 5) return null;
        for (int i = 0; i < 3; i++) if (!p[i].matches("#[0-9a-fA-F]{6}")) return null;
        if (p[3].isEmpty() || p[3].length() > 5 || p[4].length() > 4) return null;
        return p;
    }

    /** The tile itself, size x size pixels (null for a spec that is not one). */
    static Bitmap drawTile(String spec, int size) {
        String[] p = parseTile(spec);
        if (p == null) return null;
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        android.graphics.Canvas c = new android.graphics.Canvas(b);
        android.graphics.Paint bg = new android.graphics.Paint();
        bg.setShader(new android.graphics.LinearGradient(0, 0, size, size,
            android.graphics.Color.parseColor(p[0]), android.graphics.Color.parseColor(p[1]), android.graphics.Shader.TileMode.CLAMP));
        c.drawRect(0, 0, size, size, bg);
        int fgColor = android.graphics.Color.parseColor(p[2]);
        android.graphics.Typeface mono = android.graphics.Typeface.create(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
        android.graphics.Paint fg = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        fg.setColor(fgColor);
        fg.setTypeface(mono);
        fg.setTextAlign(android.graphics.Paint.Align.CENTER);
        String text = p[3];
        float[] sizes = { 0.46f, 0.46f, 0.40f, 0.31f, 0.25f };
        fg.setTextSize(size * sizes[Math.min(text.length(), 5) - 1]);
        boolean sub = !p[4].isEmpty();
        android.graphics.Rect r = new android.graphics.Rect();
        fg.getTextBounds(text, 0, text.length(), r);
        c.drawText(text, size / 2f, size * (sub ? 0.45f : 0.5f) - r.exactCenterY(), fg);
        if (sub) {
            android.graphics.Paint sp = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            sp.setColor(fgColor);
            sp.setAlpha(200);
            sp.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
            sp.setTextAlign(android.graphics.Paint.Align.CENTER);
            sp.setTextSize(size * 0.15f);
            sp.getTextBounds(p[4], 0, p[4].length(), r);
            c.drawText(p[4], size / 2f, size * 0.80f - r.exactCenterY(), sp);
        }
        return b;
    }

    private static ParcelFileDescriptor tile(String name) throws FileNotFoundException {
        try {
            String hex = name.substring(5, name.length() - 4);
            byte[] bytes = new byte[hex.length() / 2];
            for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
            Bitmap b = drawTile(new String(bytes, "UTF-8"), 256);
            if (b == null) throw new FileNotFoundException(name);
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            new Thread(() -> {
                try (java.io.OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    b.compress(Bitmap.CompressFormat.PNG, 100, out);
                } catch (Exception ignored) {}
            }, "ModMelo-tile").start();
            return pipe[0];
        } catch (FileNotFoundException e) {
            throw e;
        } catch (Exception e) {
            throw new FileNotFoundException(name);
        }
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
        if (name != null && name.matches("tile-[0-9a-f]{2,240}\\.png")) return tile(name);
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
