package cz.sampl.modmelo;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONException;

/**
 * Native helpers for the Android build of ModMelo:
 * file and folder pickers (Storage Access Framework), reading the start of a file
 * for tags, app info and the media notification (PlaybackService).
 */
@CapacitorPlugin(
    name = "Sampl",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class SamplPlugin extends Plugin {

    private static SamplPlugin instance;
    private static final int MAX_FILES = 20000;

    @Override
    public void load() {
        instance = this;
        moveArchiveCache();
    }

    /** Called by PlaybackService when a notification / lock screen / headset button is pressed. */
    static void emitMedia(String action) {
        emitMedia(action, null);
    }

    /** The same with a song's id: "playId" when one is picked in the car (PlaybackService). */
    static void emitMedia(String action, String id) {
        SamplPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("action", action);
        if (id != null) o.put("id", id);
        p.notifyListeners("media", o, true);
    }

    /** Whether the page (which makes the sound) is running to take the car's buttons. */
    static boolean isReady() {
        SamplPlugin p = instance;
        return p != null && p.getActivity() != null && !p.getActivity().isDestroyed();
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    /** The system installer's answer to updateInstall (see Updater.StatusReceiver). */
    static void emitUpdate(String state, String message) {
        SamplPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("state", state);
        o.put("message", message);
        p.notifyListeners("updateStatus", o, true);
    }

    /** The system bars away for a full-screen visualization, and back (MainActivity.setBarsHidden). */
    @PluginMethod
    public void setFullscreen(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        Activity a = getActivity();
        if (!(a instanceof MainActivity)) {
            call.reject("no window");
            return;
        }
        a.runOnUiThread(() -> {
            ((MainActivity) a).setBarsHidden(on);
            call.resolve();
        });
    }

    @PluginMethod
    public void isFullscreen(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", getActivity() instanceof MainActivity && ((MainActivity) getActivity()).areBarsHidden());
        call.resolve(o);
    }

    // ------------------------------------------------------------------ updates (see Updater)

    @PluginMethod
    public void updateDownload(PluginCall call) {
        String url = call.getString("url");
        String sha = call.getString("sha256");
        new Thread(() -> {
            try {
                String v = Updater.download(getContext(), url, sha, (done, total) -> {
                    JSObject o = new JSObject();
                    o.put("done", done);
                    o.put("total", total);
                    notifyListeners("updateProgress", o);
                });
                JSObject ret = new JSObject();
                ret.put("version", v);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void updateInstall(PluginCall call) {
        new Thread(() -> {
            try {
                Updater.install(getContext());
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        }).start();
    }

    // ------------------------------------------------------------------ pickers

    /*
      Picked files and the limit of Android's persisted access: each file picked one by one takes
      a grant of its own, and Android keeps only 128 of them (512 from Android 11), dropping the
      oldest without a word; some providers give none that lasts. So the songs of the formats in
      "copyExts" (modules, chip music, packages: small files) up to copyMax bytes are copied into
      filesDir/picked and play from there, and only the other files (MP3, FLAC…) keep a grant;
      releaseUnusedGrants gives back those no list needs any more.
    */
    private Set<String> pickCopyExts = new HashSet<>();
    private long pickCopyMax = 16L * 1024 * 1024;

    @PluginMethod
    public void pickFiles(PluginCall call) {
        pickCopyExts = new HashSet<>();
        JSArray ce = call.getArray("copyExts");
        if (ce != null) {
            for (int k = 0; k < ce.length(); k++) {
                try {
                    pickCopyExts.add(ce.getString(k).toLowerCase(Locale.ROOT));
                } catch (JSONException ignored) {}
            }
        }
        pickCopyMax = call.getLong("copyMax", 16L * 1024 * 1024);
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*"); // chip formats have no audio MIME type
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "onPickFiles");
    }

    @ActivityCallback
    private void onPickFiles(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        final java.util.List<Uri> uris = new java.util.ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
        }
        // copying can take a moment: off the UI thread (the read grant of the pick lasts meanwhile)
        new Thread(() -> {
            JSArray files = new JSArray();
            for (Uri u : uris) addPicked(files, u);
            JSObject ret = new JSObject();
            ret.put("files", files);
            call.resolve(ret);
        }).start();
    }

    private void addPicked(JSArray files, Uri uri) {
        ContentResolver cr = getContext().getContentResolver();
        String name = null;
        long size = 0;
        try (Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                name = c.getString(0);
                size = c.isNull(1) ? 0 : c.getLong(1);
            }
        } catch (Exception ignored) {}
        if (name == null) name = uri.getLastPathSegment();
        String ext = name != null && name.lastIndexOf('.') >= 0 ? name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT) : "";
        // a small song of a format to copy: a copy of its own, no grant needed
        if (pickCopyExts.contains(ext) && size > 0 && size <= pickCopyMax) {
            File copy = copyPicked(uri, name);
            if (copy != null) {
                JSObject f = new JSObject();
                f.put("uri", Uri.fromFile(copy).toString());
                f.put("name", name);
                f.put("size", copy.length());
                f.put("source", uri.toString());
                files.put(f);
                return;
            }
        }
        try {
            cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
            // not persistable (e.g. some providers) – still readable in this session
        }
        JSObject f = new JSObject();
        f.put("uri", uri.toString());
        f.put("name", name);
        f.put("size", size);
        files.put(f);
    }

    /** filesDir/picked/<key of the URI>/<name>: the same file picked again is the same copy. */
    private File copyPicked(Uri uri, String name) {
        try {
            String safe = name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
            if (safe.isEmpty() || safe.startsWith(".")) safe = "file" + safe;
            File dir = new File(new File(getContext().getFilesDir(), "picked"), Integer.toHexString(uri.toString().hashCode()));
            dir.mkdirs();
            File out = new File(dir, safe);
            File part = new File(dir, safe + ".part");
            try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream o = new FileOutputStream(part)) {
                if (in == null) return null;
                byte[] buf = new byte[65536];
                for (int n = in.read(buf); n >= 0; n = in.read(buf)) o.write(buf, 0, n);
            }
            if (out.exists()) out.delete();
            return part.renameTo(out) ? out : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** Can the file still be read? (a content:// URI whose grant went is not) */
    @PluginMethod
    public void canRead(PluginCall call) {
        String s = call.getString("uri", "");
        boolean ok;
        try {
            Uri u = Uri.parse(s);
            if ("file".equals(u.getScheme())) ok = new File(u.getPath()).canRead();
            else {
                try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
                    ok = in != null;
                }
            }
        } catch (Exception e) {
            ok = false;
        }
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    /** Gives back the grants of single files no list needs (keep: the URIs that are used);
        folders (trees: the library's, the sync folder) always stay. */
    @PluginMethod
    public void releaseUnusedGrants(PluginCall call) {
        Set<String> keep = new HashSet<>();
        JSArray arr = call.getArray("keep");
        if (arr != null) {
            for (int k = 0; k < arr.length(); k++) {
                try {
                    keep.add(arr.getString(k));
                } catch (JSONException ignored) {}
            }
        }
        ContentResolver cr = getContext().getContentResolver();
        int released = 0, total = 0;
        for (android.content.UriPermission p : cr.getPersistedUriPermissions()) {
            total++;
            Uri u = p.getUri();
            if (DocumentsContract.isTreeUri(u) || keep.contains(u.toString())) continue;
            try {
                cr.releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                released++;
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("released", released);
        ret.put("total", total);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "onPickFolder");
    }

    @ActivityCallback
    private void onPickFolder(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("files", new JSArray());
            call.resolve(ret);
            return;
        }
        final Uri tree = data.getData();
        final Set<String> exts = new HashSet<>();
        JSArray arr = call.getArray("exts");
        if (arr != null) {
            for (int k = 0; k < arr.length(); k++) {
                try {
                    exts.add(arr.getString(k).toLowerCase(Locale.ROOT));
                } catch (JSONException ignored) {}
            }
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {}
        // Walking a big folder tree can take a while: do it off the UI thread
        new Thread(() -> {
            JSArray files = new JSArray();
            try {
                walkTree(tree, exts, files);
            } catch (Exception e) {
                call.reject("Folder cannot be read: " + e.getMessage());
                return;
            }
            JSObject ret = new JSObject();
            ret.put("files", files);
            call.resolve(ret);
        }).start();
    }

    private void walkTree(Uri tree, Set<String> exts, JSArray out) {
        ContentResolver cr = getContext().getContentResolver();
        ArrayDeque<String> dirs = new ArrayDeque<>();
        dirs.add(DocumentsContract.getTreeDocumentId(tree));
        String[] cols = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE
        };
        while (!dirs.isEmpty() && out.length() < MAX_FILES) {
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, dirs.poll());
            try (Cursor c = cr.query(children, cols, null, null, null)) {
                if (c == null) continue;
                while (c.moveToNext() && out.length() < MAX_FILES) {
                    String id = c.getString(0);
                    String name = c.getString(1);
                    String mime = c.getString(2);
                    if (name == null || name.startsWith(".")) continue;
                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        dirs.add(id);
                        continue;
                    }
                    int dot = name.lastIndexOf('.');
                    String ext = dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
                    // "xm." in exts stands for Amiga-style names that start with the format ("XM.song")
                    int first = name.indexOf('.');
                    String prefix = first > 0 ? name.substring(0, first + 1).toLowerCase(Locale.ROOT) : "";
                    if (!exts.isEmpty() && !exts.contains(ext) && !exts.contains(prefix)) continue;
                    JSObject f = new JSObject();
                    f.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                    f.put("name", name);
                    f.put("size", c.isNull(3) ? 0 : c.getLong(3));
                    out.put(f);
                }
            } catch (Exception ignored) {
                // unreadable sub folder: skip
            }
        }
    }

    // ------------------------------------------------------------------ sync folder
    // A folder of the user's own to sync with (a NAS share, Syncthing, Nextcloud…): picked once,
    // with lasting permission to read and write it. Each device keeps one file there
    // (modmelo-sync-<device>.json); see syncFolder in renderer.js.

    @PluginMethod
    public void syncPick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "onSyncPick");
    }

    @ActivityCallback
    private void onSyncPick(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        JSObject ret = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(ret);
            return;
        }
        Uri tree = data.getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception e) {
            call.reject("No permission for this folder: " + e.getMessage());
            return;
        }
        String name = null;
        try (Cursor c = getContext().getContentResolver().query(
                DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)),
                new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {}
        ret.put("id", tree.toString());
        ret.put("name", name != null ? name : tree.getLastPathSegment());
        call.resolve(ret);
    }

    /** The files directly in the sync folder: { name: document uri } */
    private java.util.Map<String, Uri> syncFiles(Uri tree) {
        java.util.Map<String, Uri> out = new java.util.HashMap<>();
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String[] cols = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE };
        try (Cursor c = getContext().getContentResolver().query(children, cols, null, null, null)) {
            while (c != null && c.moveToNext()) {
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2)) || c.getString(1) == null) continue;
                out.put(c.getString(1), DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)));
            }
        }
        return out;
    }

    @PluginMethod
    public void syncList(PluginCall call) {
        new Thread(() -> {
            try {
                JSArray names = new JSArray();
                for (String n : syncFiles(Uri.parse(call.getString("id"))).keySet()) names.put(n);
                JSObject ret = new JSObject();
                ret.put("names", names);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("The sync folder cannot be read: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void syncRead(PluginCall call) {
        new Thread(() -> {
            try {
                Uri doc = syncFiles(Uri.parse(call.getString("id"))).get(call.getString("name"));
                if (doc == null) throw new Exception("not found");
                java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                try (InputStream in = getContext().getContentResolver().openInputStream(doc)) {
                    byte[] b = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(b)) > 0) buf.write(b, 0, n);
                }
                JSObject ret = new JSObject();
                ret.put("text", buf.toString("UTF-8"));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("The sync file cannot be read: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void syncWrite(PluginCall call) {
        new Thread(() -> {
            try {
                Uri tree = Uri.parse(call.getString("id"));
                String name = call.getString("name");
                ContentResolver cr = getContext().getContentResolver();
                Uri doc = syncFiles(tree).get(name);
                if (doc == null) {
                    Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
                    doc = DocumentsContract.createDocument(cr, parent, "application/octet-stream", name);
                    if (doc == null) throw new Exception("cannot create " + name);
                }
                try (OutputStream out = cr.openOutputStream(doc, "wt")) {
                    out.write(call.getString("text", "").getBytes("UTF-8"));
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("The sync file cannot be written: " + e.getMessage());
            }
        }).start();
    }

    // A text file the user saves (a playlist to share): the system's "save as" picker, then
    // the text written to the document picked; resolves { uri } or {} when cancelled
    @PluginMethod
    public void saveText(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(call.getString("mime", "application/octet-stream"));
        i.putExtra(Intent.EXTRA_TITLE, call.getString("name", "file"));
        startActivityForResult(call, i, "onSaveText");
    }

    @ActivityCallback
    private void onSaveText(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        final Uri doc = data.getData();
        new Thread(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(doc, "wt")) {
                out.write(call.getString("text", "").getBytes("UTF-8"));
                JSObject ret = new JSObject();
                ret.put("uri", doc.toString());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("The file cannot be written: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void syncRemove(PluginCall call) {
        new Thread(() -> {
            try {
                Uri doc = syncFiles(Uri.parse(call.getString("id"))).get(call.getString("name"));
                if (doc != null) DocumentsContract.deleteDocument(getContext().getContentResolver(), doc);
                call.resolve();
            } catch (Exception e) {
                call.reject("The sync file cannot be deleted: " + e.getMessage());
            }
        }).start();
    }

    // ------------------------------------------------------------------ files

    /** Returns the first `length` bytes of a content:// file (base64) and its total size. */
    @PluginMethod
    public void readHead(PluginCall call) {
        String s = call.getString("uri");
        int length = Math.max(1, Math.min(call.getInt("length", 65536), 8 * 1024 * 1024));
        if (s == null) {
            call.reject("uri missing");
            return;
        }
        new Thread(() -> {
            Uri uri = Uri.parse(s);
            ContentResolver cr = getContext().getContentResolver();
            long size = 0;
            try (AssetFileDescriptor fd = cr.openAssetFileDescriptor(uri, "r")) {
                if (fd != null) size = Math.max(0, fd.getLength());
            } catch (Exception ignored) {}
            try (InputStream in = cr.openInputStream(uri)) {
                if (in == null) throw new Exception("cannot open");
                byte[] buf = new byte[length];
                int n = 0;
                while (n < length) {
                    int r = in.read(buf, n, length - n);
                    if (r < 0) break;
                    n += r;
                }
                JSObject ret = new JSObject();
                ret.put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                ret.put("size", size > 0 ? size : n);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("File cannot be read: " + e.getMessage());
            }
        }).start();
    }

    // ------------------------------------------------------------------ archive cache

    private static final long ARCHIVE_MAX_BYTES = 150L * 1024 * 1024;

    /*
      Downloaded and unpacked songs live in cacheDir/archive-cache: backups leave the cache out
      (the files could make a backup of hundreds of MB), and the system may empty it when space
      runs short; a missing song is then downloaded or unpacked again (ensureFile in
      android-api.js). Up to 1.7.6 they were in filesDir/archive-cache: moveArchiveCache, run once
      at start before any call, moves them over (same file system, so renames) and removes what
      is left in the background.
    */
    private File archiveRoot() {
        return new File(getContext().getCacheDir(), "archive-cache");
    }

    private void moveArchiveCache() {
        File old = new File(getContext().getFilesDir(), "archive-cache");
        if (!old.exists()) return;
        File root = archiveRoot();
        if (!root.exists() && old.renameTo(root)) return;
        root.mkdirs();
        File[] list = old.listFiles();
        if (list != null) for (File f : list) {
            File to = new File(root, f.getName());
            if (!to.exists()) f.renameTo(to);
        }
        new Thread(() -> deleteTree(old)).start();
    }

    private static void deleteTree(File f) {
        File[] list = f.isDirectory() ? f.listFiles() : null;
        if (list != null) for (File c : list) deleteTree(c);
        f.delete();
    }

    /** A file below cacheDir/archive-cache, or for "keep/…" below filesDir/offline (the songs of
        offline playlists, which the system does not clear); relative paths only, no "..". */
    private File archiveFile(String rel) throws Exception {
        if (rel == null || rel.isEmpty() || rel.startsWith("/") || rel.contains("..")) throw new Exception("bad path");
        boolean keep = rel.startsWith("keep/");
        File root = keep ? new File(getContext().getFilesDir(), "offline") : archiveRoot();
        File f = new File(root, keep ? rel.substring(5) : rel);
        if (!f.getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator)) throw new Exception("bad path");
        return f;
    }

    private static JSObject fileEntry(File f) {
        JSObject o = new JSObject();
        o.put("uri", Uri.fromFile(f).toString());
        o.put("name", f.getName());
        return o;
    }

    /** An offline copy no kept playlist needs any more: its folder (keep/…) goes. */
    @PluginMethod
    public void archiveRemove(PluginCall call) {
        try {
            String dir = call.getString("dir");
            if (dir == null || !dir.startsWith("keep/") || dir.length() < 6) throw new Exception("bad path");
            deleteTree(archiveFile(dir));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Files already cached in an archive-cache folder (empty if none). */
    @PluginMethod
    public void archiveCached(PluginCall call) {
        try {
            File dir = archiveFile(call.getString("dir"));
            JSArray files = new JSArray();
            File[] list = dir.listFiles();
            if (list != null) for (File f : list) if (f.isFile() && !f.getName().endsWith(".part")) files.put(fileEntry(f));
            JSObject ret = new JSObject();
            ret.put("files", files);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Writes base64 data (a file unpacked from an archive) into the cache. */
    @PluginMethod
    public void archiveWrite(PluginCall call) {
        String data = call.getString("data", "");
        new Thread(() -> {
            try {
                File f = archiveFile(call.getString("path"));
                File parent = f.getParentFile();
                if (parent != null) parent.mkdirs();
                try (OutputStream out = new FileOutputStream(f)) {
                    out.write(Base64.decode(data, Base64.DEFAULT));
                }
                call.resolve(fileEntry(f));
            } catch (Exception e) {
                call.reject("Cannot save: " + e.getMessage());
            }
        }).start();
    }

    /** Downloads a URL straight into the cache (no base64 round trip for big MP3s). */
    @PluginMethod
    public void archiveDownload(PluginCall call) {
        String url = call.getString("url");
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                if (url == null || !url.startsWith("https://")) throw new Exception("bad url");
                File f = archiveFile(call.getString("path"));
                File parent = f.getParentFile();
                if (parent != null) parent.mkdirs();
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(15000);
                c.setReadTimeout(60000);
                c.setRequestProperty("User-Agent", "ModMelo/1.8.3 (Android)");
                int code = c.getResponseCode();
                if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
                File part = new File(f.getPath() + ".part");
                long total = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[65536];
                    for (int n = in.read(buf); n >= 0; n = in.read(buf)) {
                        total += n;
                        if (total > ARCHIVE_MAX_BYTES) throw new Exception("too-large");
                        out.write(buf, 0, n);
                    }
                }
                if (!part.renameTo(f)) throw new Exception("cannot save");
                call.resolve(fileEntry(f));
            } catch (Exception e) {
                call.reject(e.getMessage());
            } finally {
                if (c != null) c.disconnect();
            }
        }).start();
    }

    /** Port and token of the loopback stream proxy (see StreamProxy). */
    @PluginMethod
    public void proxy(PluginCall call) {
        try {
            StreamProxy p = StreamProxy.get();
            JSObject ret = new JSObject();
            ret.put("port", p.port());
            ret.put("token", p.token());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Proxy unavailable: " + e.getMessage());
        }
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), PackageManager.GET_PERMISSIONS);
            ret.put("version", pi.versionName);
            // the Google Play build may not install anything (src/play/AndroidManifest.xml):
            // its updates come from the store
            boolean installs = false;
            if (pi.requestedPermissions != null) {
                for (String p : pi.requestedPermissions) if (Manifest.permission.REQUEST_INSTALL_PACKAGES.equals(p)) installs = true;
            }
            ret.put("store", !installs);
        } catch (Exception ignored) {}
        ret.put("android", Build.VERSION.RELEASE);
        ret.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        call.resolve(ret);
    }

    // ------------------------------------------------------------------ media notification

    /** The playlists, the Favorites and the radios, for browsing in the car (see PlaybackService). */
    @PluginMethod
    public void library(PluginCall call) {
        JSObject o = new JSObject();
        o.put("name", call.getString("name", ""));
        o.put("playlists", call.getArray("playlists", new JSArray()));
        o.put("playlist", call.getArray("playlist", new JSArray()));
        o.put("favorites", call.getArray("favorites", new JSArray()));
        o.put("radios", call.getArray("radios", new JSArray()));
        PlaybackService.setLibrary(getContext(), o.toString());
        call.resolve();
    }

    /** The page's answer to a car's "browse" (an archive's folder or a playlist, see PlaybackService). */
    @PluginMethod
    public void browseResult(PluginCall call) {
        String id = call.getString("id", "");
        PlaybackService.browseResult(id, call.getArray("items", new JSArray()).toString());
        call.resolve();
    }

    @PluginMethod
    public void session(PluginCall call) {
        boolean active = call.getBoolean("active", false);
        Intent i = new Intent(getContext(), PlaybackService.class);
        if (!active) {
            i.setAction(PlaybackService.ACTION_STOP);
            if (PlaybackService.isRunning()) getContext().startService(i);
            call.resolve();
            return;
        }
        // The cover (only sent when it changes) goes to the service directly: a data: URL can
        // be too big for an Intent
        if (call.getData().has("art")) PlaybackService.setArt(getContext(), call.getString("art", ""));
        boolean playing = call.getBoolean("playing", false);
        if (!playing && !PlaybackService.isRunning()) {
            call.resolve(); // nothing to show until something plays
            return;
        }
        i.setAction(PlaybackService.ACTION_UPDATE);
        i.putExtra("playing", playing);
        i.putExtra("webaudio", call.getBoolean("webaudio", false));
        i.putExtra("title", call.getString("title", ""));
        i.putExtra("artist", call.getString("artist", ""));
        i.putExtra("album", call.getString("album", ""));
        i.putExtra("duration", (long) (call.getDouble("duration", 0.0) * 1000));
        i.putExtra("position", (long) (call.getDouble("position", 0.0) * 1000));
        try {
            // A running service takes plain startService(); only a new one needs the
            // foreground variant (which Android refuses from the background)
            if (PlaybackService.isRunning()) getContext().startService(i);
            else ContextCompat.startForegroundService(getContext(), i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Media notification failed: " + e.getMessage());
        }
    }
}
