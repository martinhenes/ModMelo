package cz.sampl.modmelo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.IBinder;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/**
 * Foreground service that keeps the app (and its WebView audio) alive with the screen off and
 * shows the player in the notification shade, on the lock screen and to headsets / cars via a
 * MediaSession. Button presses are sent back to the web UI through SamplPlugin.
 */
public class PlaybackService extends Service {

    static final String ACTION_UPDATE = "cz.sampl.modmelo.UPDATE";
    static final String ACTION_STOP = "cz.sampl.modmelo.STOP";
    private static final String ACTION_PREV = "cz.sampl.modmelo.PREV";
    private static final String ACTION_TOGGLE = "cz.sampl.modmelo.TOGGLE";
    private static final String ACTION_NEXT = "cz.sampl.modmelo.NEXT";
    private static final String CHANNEL = "playback";
    private static final int NOTIFICATION_ID = 7;

    private static boolean running = false;
    private MediaSessionCompat session;
    private PowerManager.WakeLock wakeLock;
    private boolean playing = false;
    private String title = "";
    private String artist = "";
    private String album = "";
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
            @Override public void onPlay() { SamplPlugin.emitMedia("play"); }
            @Override public void onPause() { SamplPlugin.emitMedia("pause"); }
            @Override public void onSkipToNext() { SamplPlugin.emitMedia("next"); }
            @Override public void onSkipToPrevious() { SamplPlugin.emitMedia("prev"); }
            @Override public void onStop() { SamplPlugin.emitMedia("stop"); }
        });
        session.setActive(true);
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
            long duration = intent.getLongExtra("duration", 0);
            long position = intent.getLongExtra("position", 0);
            MediaMetadataCompat.Builder md = new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album);
            if (duration > 0) md.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
            session.setMetadata(md.build());
            session.setPlaybackState(new PlaybackStateCompat.Builder()
                .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE
                    | PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                    | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS | PlaybackStateCompat.ACTION_STOP)
                .setState(playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                    position, playing ? 1f : 0f)
                .build());
            if (playing) wakeLock.acquire(6 * 60 * 60 * 1000L);
            else if (wakeLock.isHeld()) wakeLock.release();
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
        handler.removeCallbacks(detach);
        unwatchCalls();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (session != null) {
            session.setActive(false);
            session.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
