package cz.sampl.modmelo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.support.v4.media.MediaBrowserCompat;
import android.support.v4.media.MediaDescriptionCompat;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.media.MediaBrowserServiceCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Foreground service that keeps the app (and its WebView audio) alive with the screen off and
 * shows the player in the notification shade, on the lock screen and to headsets / cars via a
 * MediaSession. Button presses are sent back to the web UI through SamplPlugin.
 *
 * It is also a MediaBrowserService, so Android Auto and Android Automotive list ModMelo among
 * the car's media apps: the car shows the session's song, cover and buttons, and can browse the
 * playlists, the Favorites and the online radios (sent by the page with SamplPlugin.library, kept in the
 * app's preferences for when the page is not running). The sound itself is made by the page,
 * so the app has to run on the phone; without it the car is told so.
 */
public class PlaybackService extends MediaBrowserServiceCompat {

    static final String ACTION_UPDATE = "cz.sampl.modmelo.UPDATE";
    static final String ACTION_STOP = "cz.sampl.modmelo.STOP";
    private static final String ACTION_PREV = "cz.sampl.modmelo.PREV";
    private static final String ACTION_TOGGLE = "cz.sampl.modmelo.TOGGLE";
    private static final String ACTION_NEXT = "cz.sampl.modmelo.NEXT";
    private static final String CHANNEL = "playback";
    private static final int NOTIFICATION_ID = 7;

    private static boolean running = false;
    // The running service, for the page's updates of the cover and of the lists (same process)
    private static PlaybackService current;

    // ---- browsing (Android Auto / Automotive)
    private static final String ROOT = "root";
    private static final String NODE_PLAYLIST = "playlist";
    // The current playlist and the saved and online ones; Android Auto shows no more than four
    // folders at the root. The songs of one, "pls/<playlist>", come from the page as an archive's do
    private static final String NODE_PLAYLISTS = "playlists";
    private static final String PREFIX_SAVED = "pls/";
    private static final String NODE_FAVORITES = "favorites";
    private static final String NODE_RADIOS = "radios";
    // The archives are browsed through the page, a folder at a time: "ar" lists them,
    // "ar/<archive>/<page>/<path>" is a folder of one (the page answers with browseResult)
    private static final String NODE_ARCHIVES = "ar";
    private static final long BROWSE_TIMEOUT_MS = 30_000;
    private static final class Pending {
        final int seq;
        final List<Result<List<MediaBrowserCompat.MediaItem>>> results = new ArrayList<>();
        Pending(int seq) { this.seq = seq; }
    }
    private final java.util.Map<String, Pending> pending = new java.util.HashMap<>();
    private int pendingSeq = 0;
    static final String PREFIX_PLAYLIST = "pl:";
    static final String PREFIX_FAVORITE = "fav:";
    static final String PREFIX_RADIO = "radio:";
    private static final String PREFS = "car_library";
    // Who may browse the lists: the cars' media apps, the system and the app itself; other
    // apps get an empty root (they can still use the session's buttons)
    private static final Set<String> BROWSERS = new HashSet<>(Arrays.asList(
        "com.google.android.projection.gearhead", // Android Auto
        "com.google.android.carassistant",
        "com.android.car.media", // Android Automotive's media center
        "com.google.android.car.media",
        "com.android.systemui",
        "com.example.android.mediacontroller" // Google's Media Controller Test
    ));

    // ---- the cover: loaded off the main thread, the newest asked for wins
    private static String artUrl = "";
    private static Bitmap artBitmap;
    // the same as a content:// URI (ArtProvider): the cars' media apps read covers from URIs
    private static String artUri = null;
    private static Context appContext;
    private static final Object ARTLOCK = new Object();
    private MediaSessionCompat session;
    private PowerManager.WakeLock wakeLock;
    private boolean playing = false;
    private String title = "";
    private String artist = "";
    private String album = "";
    private long duration = 0;
    private static final long ACTIONS = PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE
        | PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
        | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS | PlaybackStateCompat.ACTION_STOP
        | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID;
    // Whether the service currently holds foreground status. While it does, updates only
    // refresh the notification; Android 12+ refuses startForeground() from the background
    // (ForegroundServiceStartNotAllowedException), so the status is never given up and asked
    // for again on short pauses (buffering, next track, a radio changing songs).
    private boolean foreground = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    // A real pause: let the notification be swiped away only after this long
    private static final long DETACH_AFTER_PAUSE_MS = 60_000;
    private final Runnable detach = () -> {
        if (playing || !foreground) return;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH);
        foreground = false;
    };

    // Phone and VoIP calls: the WebView handles audio focus for its media by itself, but it
    // could start the music again in the middle of a call. Android's audio mode says when a
    // call rings or is on; the page then pauses ("call") and plays on after it ("callend").
    private AudioManager audio;
    private boolean inCall = false;

    // Audio focus for the sound made with Web Audio (modules, chiptunes). The WebView asks for
    // focus only for its <audio> elements (MP3, radio); without focus Android Auto takes the
    // music for stopped and sends no sound to the car after a few seconds, though the song
    // plays on. Held while such a song plays; when the WebView asks for focus itself (an MP3
    // starts) this request loses it, which is fine: nothing is paused on a loss.
    private androidx.media.AudioFocusRequestCompat focusRequest;
    private boolean focusHeld = false;

    private void holdFocus(boolean want) {
        if (audio == null) audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audio == null || want == focusHeld) return;
        if (focusRequest == null) {
            focusRequest = new androidx.media.AudioFocusRequestCompat.Builder(androidx.media.AudioManagerCompat.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new androidx.media.AudioAttributesCompat.Builder()
                    .setUsage(androidx.media.AudioAttributesCompat.USAGE_MEDIA)
                    .setContentType(androidx.media.AudioAttributesCompat.CONTENT_TYPE_MUSIC)
                    .build())
                .setWillPauseWhenDucked(false)
                .setOnAudioFocusChangeListener((change) -> {
                    android.util.Log.i("ModMelo", "audio focus change " + change);
                    if (change == AudioManager.AUDIOFOCUS_LOSS) focusHeld = false;
                }, handler)
                .build();
        }
        if (want) {
            int r = androidx.media.AudioManagerCompat.requestAudioFocus(audio, focusRequest);
            focusHeld = r == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            android.util.Log.i("ModMelo", "audio focus for Web Audio " + (focusHeld ? "held" : "refused"));
        } else {
            androidx.media.AudioManagerCompat.abandonAudioFocusRequest(audio, focusRequest);
            focusHeld = false;
        }
    }
    private Object modeListener;
    private final Runnable modePoll = new Runnable() {
        @Override public void run() {
            checkMode();
            handler.postDelayed(this, 1500);
        }
    };

    private void checkMode() {
        if (audio == null) return;
        boolean call = audio.getMode() != AudioManager.MODE_NORMAL;
        if (call == inCall) return;
        android.util.Log.i("ModMelo", "audio mode " + audio.getMode() + (call ? ": a call" : ": no call"));
        inCall = call;
        SamplPlugin.emitMedia(call ? "call" : "callend");
    }

    private void watchCalls() {
        audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        inCall = audio.getMode() != AudioManager.MODE_NORMAL;
        if (Build.VERSION.SDK_INT >= 31) {
            AudioManager.OnModeChangedListener l = (mode) -> handler.post(this::checkMode);
            audio.addOnModeChangedListener(getMainExecutor(), l);
            modeListener = l;
        }
        // also polled: the listener is not told of every change (the ringtone mode)
        handler.postDelayed(modePoll, 1500);
    }

    private void unwatchCalls() {
        handler.removeCallbacks(modePoll);
        if (Build.VERSION.SDK_INT >= 31 && audio != null && modeListener != null) {
            audio.removeOnModeChangedListener((AudioManager.OnModeChangedListener) modeListener);
            modeListener = null;
        }
    }

    static boolean isRunning() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, getString(R.string.playback_channel), NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        session = new MediaSessionCompat(this, "ModMelo");
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() {
                if (!SamplPlugin.isReady()) showOpenApp();
                else SamplPlugin.emitMedia("play");
            }
            @Override public void onPause() { SamplPlugin.emitMedia("pause"); }
            @Override public void onSkipToNext() { SamplPlugin.emitMedia("next"); }
            @Override public void onSkipToPrevious() { SamplPlugin.emitMedia("prev"); }
            @Override public void onStop() { SamplPlugin.emitMedia("stop"); }
            @Override public void onPlayFromMediaId(String mediaId, Bundle extras) {
                if (!SamplPlugin.isReady()) {
                    showOpenApp();
                    return;
                }
                SamplPlugin.emitMedia("playId", mediaId);
            }
        });
        // Until the page says more (a car may connect before anything plays): the buttons, or
        // that the app has to be opened on the phone
        if (SamplPlugin.isReady()) {
            session.setPlaybackState(new PlaybackStateCompat.Builder()
                .setActions(ACTIONS).setState(PlaybackStateCompat.STATE_PAUSED, 0, 0f).build());
        } else {
            showOpenApp();
        }
        session.setActive(true);
        setSessionToken(session.getSessionToken());
        current = this;
        watchCalls();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SampL:playback");
        wakeLock.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            stopEverything();
            return START_NOT_STICKY;
        }
        if (ACTION_PREV.equals(action)) SamplPlugin.emitMedia("prev");
        else if (ACTION_NEXT.equals(action)) SamplPlugin.emitMedia("next");
        else if (ACTION_TOGGLE.equals(action)) SamplPlugin.emitMedia(playing ? "pause" : "play");
        else if (ACTION_UPDATE.equals(action) && intent != null) {
            playing = intent.getBooleanExtra("playing", false);
            title = intent.getStringExtra("title");
            artist = intent.getStringExtra("artist");
            album = intent.getStringExtra("album");
            duration = intent.getLongExtra("duration", 0);
            long position = intent.getLongExtra("position", 0);
            setMetadata();
            session.setPlaybackState(new PlaybackStateCompat.Builder()
                .setActions(ACTIONS)
                .setState(playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                    position, playing ? 1f : 0f)
                .build());
            if (playing) wakeLock.acquire(6 * 60 * 60 * 1000L);
            else if (wakeLock.isHeld()) wakeLock.release();
            holdFocus(playing && intent.getBooleanExtra("webaudio", false));
        }
        Notification n = buildNotification();
        handler.removeCallbacks(detach);
        if (!foreground) {
            // startForegroundService() promises startForeground(); it may still be refused when
            // the app is in the background – then just show the notification without it
            try {
                int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
                ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type);
                foreground = true;
            } catch (RuntimeException e) {
                notifyOnly(n);
            }
        } else {
            notifyOnly(n);
        }
        // Paused: after a while the notification may be swiped away; the controls stay
        if (!playing && foreground) handler.postDelayed(detach, DETACH_AFTER_PAUSE_MS);
        return START_NOT_STICKY;
    }

    private void notifyOnly(Notification n) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(NOTIFICATION_ID, n);
    }

    private PendingIntent action(String a, int code) {
        Intent i = new Intent(this, PlaybackService.class).setAction(a);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String sub = artist != null && !artist.isEmpty() ? artist : album;
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_modmelo)
            .setContentTitle(title != null && !title.isEmpty() ? title : getString(R.string.app_name))
            .setContentText(sub)
            .setLargeIcon(currentArt())
            .setContentIntent(content)
            .setDeleteIntent(action(ACTION_STOP, 9))
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(playing)
            .setColor(0xFF7F5CFF)
            .addAction(android.R.drawable.ic_media_previous, getString(R.string.action_prev), action(ACTION_PREV, 1))
            .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                getString(playing ? R.string.action_pause : R.string.action_play), action(ACTION_TOGGLE, 2))
            .addAction(android.R.drawable.ic_media_next, getString(R.string.action_next), action(ACTION_NEXT, 3))
            .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                .setMediaSession(session.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2))
            .build();
    }

    private void stopEverything() {
        handler.removeCallbacks(detach);
        holdFocus(false);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        foreground = false;
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // App swiped away from recents while paused: clean up
        if (!playing) stopEverything();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (current == this) current = null;
        handler.removeCallbacks(detach);
        unwatchCalls();
        holdFocus(false);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (session != null) {
            session.setActive(false);
            session.release();
        }
        super.onDestroy();
    }

    private void setMetadata() {
        MediaMetadataCompat.Builder md = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, subtitle());
        if (duration > 0) md.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
        Bitmap art = currentArt();
        if (art != null) md.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art);
        String uri = currentArtUri();
        if (uri != null) {
            md.putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ART_URI, uri);
            md.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON_URI, uri);
        }
        session.setMetadata(md.build());
    }

    /** The artist, and the album (a radio's station) after it when there is one. */
    private String subtitle() {
        boolean a = artist != null && !artist.isEmpty();
        boolean b = album != null && !album.isEmpty() && !album.equals(artist);
        return a && b ? artist + " · " + album : a ? artist : b ? album : "";
    }

    /** The car asked to play while the page (and so the sound) is not running. */
    private void showOpenApp() {
        session.setPlaybackState(new PlaybackStateCompat.Builder()
            .setActions(ACTIONS)
            .setState(PlaybackStateCompat.STATE_ERROR, 0, 0f)
            .setErrorMessage(PlaybackStateCompat.ERROR_CODE_APP_ERROR, getString(R.string.auto_open_app))
            .build());
    }

    // ------------------------------------------------------------------ cover

    private static Bitmap currentArt() {
        synchronized (ARTLOCK) {
            return artBitmap;
        }
    }

    private static String currentArtUri() {
        synchronized (ARTLOCK) {
            return artUri;
        }
    }

    /**
     * The song's cover, an https:// or data: URL (or "" for none). Loaded on a thread of its
     * own and scaled down; the session and the notification get it when it is there.
     */
    static void setArt(Context ctx, String url) {
        final String u = url == null ? "" : url;
        appContext = ctx.getApplicationContext();
        synchronized (ARTLOCK) {
            if (u.equals(artUrl)) return;
            artUrl = u;
            artBitmap = null;
            artUri = null;
        }
        refreshArt();
        if (u.isEmpty()) return;
        new Thread(() -> {
            Bitmap b = loadArt(u);
            String uri = b != null ? ArtProvider.store(appContext, b, Integer.toHexString(u.hashCode())) : null;
            synchronized (ARTLOCK) {
                if (!u.equals(artUrl)) return; // another song meanwhile
                artBitmap = b;
                artUri = uri;
            }
            refreshArt();
        }, "ModMelo-art").start();
    }

    private static void refreshArt() {
        new Handler(Looper.getMainLooper()).post(() -> {
            PlaybackService s = current;
            if (s == null || s.session == null) return;
            s.setMetadata();
            if (s.foreground) s.notifyOnly(s.buildNotification());
        });
    }

    static Bitmap loadArt(String url) {
        if (url.startsWith("tile:")) return ArtProvider.drawTile(url.substring(5), 512);
        try {
            byte[] data;
            if (url.startsWith("data:")) {
                int comma = url.indexOf(',');
                if (comma < 0 || !url.substring(0, comma).contains(";base64")) return null;
                data = android.util.Base64.decode(url.substring(comma + 1), android.util.Base64.DEFAULT);
            } else if (url.startsWith("https://") || url.startsWith("http://")) {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(10000);
                c.setRequestProperty("User-Agent", "ModMelo");
                try (InputStream in = c.getInputStream()) {
                    java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        if (out.size() > 8 * 1024 * 1024) return null;
                    }
                    data = out.toByteArray();
                } finally {
                    c.disconnect();
                }
            } else {
                return null;
            }
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, o);
            if (o.outWidth <= 0 || o.outHeight <= 0) return null;
            int sample = 1;
            while (Math.max(o.outWidth, o.outHeight) / (sample * 2) >= 512) sample *= 2;
            BitmapFactory.Options d = new BitmapFactory.Options();
            d.inSampleSize = sample;
            Bitmap b = BitmapFactory.decodeByteArray(data, 0, data.length, d);
            if (b == null) return null;
            int max = Math.max(b.getWidth(), b.getHeight());
            if (max > 512) {
                float k = 512f / max;
                b = Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * k), Math.round(b.getHeight() * k), true);
            }
            return b;
        } catch (Exception | OutOfMemoryError e) {
            android.util.Log.w("ModMelo", "cover not loaded: " + e);
            return null;
        }
    }

    // ------------------------------------------------------------------ browsing

    /**
     * The lists the car may browse, from the page: {name, playlist: [{id,title,artist}],
     * favorites: [{title,artist}]}, kept for when the page is not running.
     */
    static void setLibrary(Context ctx, String json) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("library", json).apply();
        new Handler(Looper.getMainLooper()).post(() -> {
            PlaybackService s = current;
            if (s == null) return;
            s.notifyChildrenChanged(ROOT);
            s.notifyChildrenChanged(NODE_PLAYLISTS);
            s.notifyChildrenChanged(NODE_PLAYLIST);
            s.notifyChildrenChanged(NODE_FAVORITES);
            s.notifyChildrenChanged(NODE_RADIOS);
        });
    }

    private JSONObject library() {
        SharedPreferences p = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            return new JSONObject(p.getString("library", "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    @Override
    public BrowserRoot onGetRoot(String clientPackageName, int clientUid, Bundle rootHints) {
        boolean trusted = clientUid == Process.myUid() || clientUid == Process.SYSTEM_UID
            || BROWSERS.contains(clientPackageName);
        android.util.Log.i("ModMelo", "browse root for " + clientPackageName + (trusted ? "" : " (lists hidden)"));
        Bundle extras = new Bundle();
        // Android Auto: the songs as a list, the two folders as a grid of their own
        extras.putInt("android.media.browse.CONTENT_STYLE_PLAYABLE_HINT", 1);
        extras.putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", 1);
        return new BrowserRoot(trusted ? ROOT : "empty", extras);
    }

    @Override
    public void onLoadChildren(String parentId, Result<List<MediaBrowserCompat.MediaItem>> result) {
        if (NODE_ARCHIVES.equals(parentId) || parentId.startsWith(NODE_ARCHIVES + "/")
            || parentId.startsWith(PREFIX_SAVED)) {
            loadFromPage(parentId, result);
            return;
        }
        List<MediaBrowserCompat.MediaItem> items = new ArrayList<>();
        JSONObject lib = library();
        if (ROOT.equals(parentId)) {
            items.add(folder(NODE_PLAYLISTS, getString(R.string.auto_playlists), ""));
            JSONArray fav = lib.optJSONArray("favorites");
            items.add(folder(NODE_FAVORITES, getString(R.string.auto_favorites),
                fav != null ? getResources().getQuantityString(R.plurals.auto_songs, fav.length(), fav.length()) : ""));
            items.add(folder(NODE_ARCHIVES, getString(R.string.auto_archives), ""));
            JSONArray rad = lib.optJSONArray("radios");
            if (rad != null && rad.length() > 0) {
                items.add(folder(NODE_RADIOS, getString(R.string.auto_radios),
                    getResources().getQuantityString(R.plurals.auto_stations, rad.length(), rad.length())));
            }
            // the page sends its song and lists again when they changed
            SamplPlugin.emitMedia("library");
        } else if (NODE_PLAYLISTS.equals(parentId)) {
            items.add(folder(NODE_PLAYLIST, getString(R.string.auto_playlist), lib.optString("name", "")));
            JSONArray pls = lib.optJSONArray("playlists");
            for (int i = 0; pls != null && i < pls.length(); i++) {
                JSONObject p = pls.optJSONObject(i);
                if (p == null || p.optString("id", "").isEmpty()) continue;
                int n = p.optInt("n", -1); // not known for an online one not opened yet
                items.add(folder(p.optString("id"), p.optString("title", ""),
                    n >= 0 ? getResources().getQuantityString(R.plurals.auto_songs, n, n) : ""));
            }
        } else if (NODE_PLAYLIST.equals(parentId) || NODE_FAVORITES.equals(parentId) || NODE_RADIOS.equals(parentId)) {
            boolean favs = NODE_FAVORITES.equals(parentId);
            boolean rads = NODE_RADIOS.equals(parentId);
            JSONArray arr = lib.optJSONArray(rads ? "radios" : favs ? "favorites" : "playlist");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject t = arr.optJSONObject(i);
                    if (t == null) continue;
                    String id = rads ? PREFIX_RADIO + t.optString("id", "")
                        : favs ? PREFIX_FAVORITE + i : PREFIX_PLAYLIST + t.optString("id", "");
                    MediaDescriptionCompat.Builder d = new MediaDescriptionCompat.Builder()
                        .setMediaId(id)
                        .setTitle(t.optString("title", ""))
                        .setSubtitle(t.optString("artist", ""));
                    String art = t.optString("art", "");
                    String icon = ArtProvider.uriFor(this, art);
                    if (icon != null) d.setIconUri(android.net.Uri.parse(icon));
                    items.add(new MediaBrowserCompat.MediaItem(d.build(), MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
                }
            }
        }
        result.sendResult(items);
    }

    /** A folder the page has to fetch (an archive's, a playlist's): answered later, by browseResult. */
    private void loadFromPage(String parentId, Result<List<MediaBrowserCompat.MediaItem>> result) {
        if (!SamplPlugin.isReady()) {
            result.sendResult(new ArrayList<>());
            return;
        }
        result.detach();
        Pending p = pending.get(parentId);
        if (p != null) {
            p.results.add(result);
            return;
        }
        final Pending np = new Pending(++pendingSeq);
        np.results.add(result);
        pending.put(parentId, np);
        SamplPlugin.emitMedia("browse", parentId);
        handler.postDelayed(() -> {
            if (pending.get(parentId) == np) deliver(parentId, null);
        }, BROWSE_TIMEOUT_MS);
    }

    /** The page's answer for a folder: [{id, title, subtitle, browsable, more, page, pages}]. */
    static void browseResult(String parentId, String json) {
        new Handler(Looper.getMainLooper()).post(() -> {
            PlaybackService s = current;
            if (s == null) return;
            JSONArray arr = null;
            try {
                arr = new JSONArray(json);
            } catch (Exception ignored) {}
            s.deliver(parentId, arr);
        });
    }

    private void deliver(String parentId, JSONArray arr) {
        Pending p = pending.remove(parentId);
        if (p == null) return;
        List<MediaBrowserCompat.MediaItem> items = new ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject t = arr.optJSONObject(i);
                if (t == null || t.optString("id", "").isEmpty()) continue;
                String title = t.optBoolean("more")
                    ? getString(R.string.auto_more, t.optInt("page"), t.optInt("pages"))
                    : t.optString("title", "");
                MediaDescriptionCompat.Builder d = new MediaDescriptionCompat.Builder()
                    .setMediaId(t.optString("id"))
                    .setTitle(title)
                    .setSubtitle(t.optString("subtitle", ""));
                String icon = ArtProvider.uriFor(this, t.optString("art", ""));
                if (icon != null) d.setIconUri(android.net.Uri.parse(icon));
                items.add(new MediaBrowserCompat.MediaItem(d.build(), t.optBoolean("browsable")
                    ? MediaBrowserCompat.MediaItem.FLAG_BROWSABLE : MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
            }
        }
        for (Result<List<MediaBrowserCompat.MediaItem>> r : p.results) r.sendResult(items);
    }

    private MediaBrowserCompat.MediaItem folder(String id, String title, String subtitle) {
        MediaDescriptionCompat d = new MediaDescriptionCompat.Builder()
            .setMediaId(id)
            .setTitle(title)
            .setSubtitle(subtitle)
            .build();
        return new MediaBrowserCompat.MediaItem(d, MediaBrowserCompat.MediaItem.FLAG_BROWSABLE);
    }
}
