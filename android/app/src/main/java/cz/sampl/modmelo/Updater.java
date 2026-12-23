package cz.sampl.modmelo;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

/**
 * Updates of the sideloaded APK (the page's updater in renderer.js decides when): the new APK
 * is downloaded into the cache, checked (its SHA-256 from the release manifest, the same
 * package, a higher version and the same signing certificate as the installed app) and
 * installed through a PackageInstaller session. From Android 12 an app may update itself
 * without asking; before that (or when Android wants it) the system shows its install screen.
 * After the update Android ends the app; a notification opens the new version.
 */
public class Updater {
    static final String ACTION_STATUS = "cz.sampl.modmelo.UPDATE_STATUS";
    private static final String CHANNEL = "updates";

    interface Progress {
        void on(long done, long total);
    }

    static File apk(Context ctx) {
        return new File(new File(ctx.getCacheDir(), "update"), "ModMelo.apk");
    }

    /** Downloads and checks the APK; returns its version name. */
    static String download(Context ctx, String url, String sha256, Progress progress) throws Exception {
        // https, or this device itself (tests over adb reverse)
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://127.0.0.1:"))) throw new Exception("bad url");
        File f = apk(ctx);
        File dir = f.getParentFile();
        if (dir != null) dir.mkdirs();
        File part = new File(f.getPath() + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(60000);
            c.setRequestProperty("User-Agent", "ModMelo/" + mine(ctx) + " (Android)");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            long total = c.getContentLengthLong();
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long done = 0, last = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[65536];
                for (int n = in.read(buf); n >= 0; n = in.read(buf)) {
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                    done += n;
                    if (done - last >= 256 * 1024) {
                        last = done;
                        progress.on(done, total);
                    }
                }
            }
            progress.on(done, total);
            String got = hex(md.digest());
            if (sha256 == null || !got.equalsIgnoreCase(sha256)) throw new Exception("checksum");
        } catch (Exception e) {
            part.delete();
            throw e;
        } finally {
            c.disconnect();
        }
        f.delete();
        if (!part.renameTo(f)) throw new Exception("cannot save");
        try {
            return check(ctx, f);
        } catch (Exception e) {
            f.delete();
            throw e;
        }
    }

    /** The downloaded APK must be this app, newer, and signed by the same certificate. */
    private static String check(Context ctx, File f) throws Exception {
        PackageManager pm = ctx.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo next = pm.getPackageArchiveInfo(f.getPath(), flags);
        PackageInfo mine = pm.getPackageInfo(ctx.getPackageName(), flags);
        if (next == null) throw new Exception("not an app");
        if (!ctx.getPackageName().equals(next.packageName)) throw new Exception("another app");
        if (code(next) <= code(mine)) throw new Exception("not newer");
        byte[][] a = certs(next), b = certs(mine);
        if (a.length == 0 || !Arrays.deepEquals(a, b)) throw new Exception("signature (" + a.length + "/" + b.length + ")");
        return next.versionName;
    }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static byte[][] certs(PackageInfo p) {
        Signature[] s;
        if (Build.VERSION.SDK_INT >= 28) {
            if (p.signingInfo == null) return new byte[0][];
            s = p.signingInfo.hasMultipleSigners() ? p.signingInfo.getApkContentsSigners() : p.signingInfo.getSigningCertificateHistory();
        } else {
            s = p.signatures;
        }
        if (s == null) return new byte[0][];
        byte[][] out = new byte[s.length][];
        for (int i = 0; i < s.length; i++) out[i] = s[i].toByteArray();
        Arrays.sort(out, (a, b) -> Arrays.toString(a).compareTo(Arrays.toString(b)));
        return out;
    }

    private static String mine(Context ctx) {
        try {
            return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    static boolean ready(Context ctx) {
        return apk(ctx).isFile();
    }

    /** Hands the downloaded APK to the system installer; the result comes to StatusReceiver. */
    static void install(Context ctx) throws Exception {
        File f = apk(ctx);
        if (!f.isFile()) throw new Exception("nothing downloaded");
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        params.setSize(f.length());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        if (Build.VERSION.SDK_INT >= 33) params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE);
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("ModMelo.apk", 0, f.length())) {
                byte[] buf = new byte[65536];
                for (int n = in.read(buf); n >= 0; n = in.read(buf)) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent i = new Intent(ctx, StatusReceiver.class).setAction(ACTION_STATUS).setPackage(ctx.getPackageName());
            int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(ctx, id, i, fl).getIntentSender());
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x));
        return sb.toString();
    }

    /** The installer's answer: its own screen when it needs the user, else success or failure. */
    public static class StatusReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) {
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        ctx.startActivity(confirm);
                    } catch (Exception ignored) {}
                }
                SamplPlugin.emitUpdate("confirm", "");
                return;
            }
            if (status != PackageInstaller.STATUS_SUCCESS) {
                String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                SamplPlugin.emitUpdate(status == PackageInstaller.STATUS_FAILURE_ABORTED ? "aborted" : "failed", msg == null ? "" : msg);
            }
        }
    }

    /** Android replaced the app (and ended it): a notification to open the new version. */
    public static class ReplacedReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
            apk(ctx).delete();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
                nm.createNotificationChannel(new NotificationChannel(CHANNEL, ctx.getString(R.string.update_channel), NotificationManager.IMPORTANCE_DEFAULT));
            }
            String version = "";
            try {
                version = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
            } catch (Exception ignored) {}
            Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (open == null) return;
            PendingIntent tap = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            try {
                nm.notify(7301, new NotificationCompat.Builder(ctx, CHANNEL)
                    .setSmallIcon(R.drawable.ic_stat_modmelo)
                    .setContentTitle(ctx.getString(R.string.update_done, version))
                    .setContentText(ctx.getString(R.string.update_open))
                    .setContentIntent(tap)
                    .setAutoCancel(true)
                    .build());
            } catch (SecurityException ignored) {}
        }
    }
}
