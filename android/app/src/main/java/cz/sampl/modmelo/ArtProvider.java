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

/**
 * Serves the playing song's cover to the cars' media apps (Android Auto, Android Automotive),
 * which read artwork from a content:// URI rather than from the session's bitmap. Read only,
 * and only the covers PlaybackService wrote to the cache's car-art folder.
 */
public class ArtProvider extends ContentProvider {

    private static final String DIR = "car-art";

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
        if (name == null || !name.matches("art-[0-9a-zA-Z-]+\\.jpg")) throw new FileNotFoundException(String.valueOf(uri));
        File f = new File(new File(getContext().getCacheDir(), DIR), name);
        if (!f.isFile()) throw new FileNotFoundException(String.valueOf(uri));
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        return "image/jpeg";
    }

    @Override public boolean onCreate() { return true; }
    @Override public Cursor query(Uri uri, String[] p, String s, String[] a, String o) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
