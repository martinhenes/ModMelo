package cz.sampl.modmelo;

import java.io.BufferedInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Tiny loopback HTTP proxy for internet radio streams. The Android WebView pauses media
 * elements that were loaded without CORS as soon as the app goes to the background; streams
 * fetched through this proxy carry CORS headers, so they keep playing (and can be analysed).
 * Listens on 127.0.0.1 only and requires a random per-run token in the path.
 */
final class StreamProxy {
    private static StreamProxy instance;
    private final ServerSocket server;
    private final String token;

    static synchronized StreamProxy get() throws Exception {
        if (instance == null) instance = new StreamProxy();
        return instance;
    }

    private StreamProxy() throws Exception {
        server = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder sb = new StringBuilder();
        for (byte b : r) sb.append(String.format(Locale.ROOT, "%02x", b));
        token = sb.toString();
        Thread t = new Thread(this::acceptLoop, "SampL-proxy");
        t.setDaemon(true);
        t.start();
    }

    int port() { return server.getLocalPort(); }
    String token() { return token; }

    private void acceptLoop() {
        while (!server.isClosed()) {
            try {
                Socket s = server.accept();
                Thread t = new Thread(() -> handle(s), "SampL-proxy-conn");
                t.setDaemon(true);
                t.start();
            } catch (Exception ignored) {}
        }
    }

    private static String readLine(InputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') sb.append((char) c);
            if (sb.length() > 16384) throw new Exception("header too long");
        }
        return sb.toString();
    }

    private void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();
            String request = readLine(in);
            Map<String, String> headers = new HashMap<>();
            for (String line = readLine(in); !line.isEmpty(); line = readLine(in)) {
                int i = line.indexOf(':');
                if (i > 0) headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
            }
            String[] parts = request.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String cors = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Expose-Headers: *\r\n";
            if ("OPTIONS".equals(method)) {
                out.write(("HTTP/1.1 204 No Content\r\n" + cors + "Content-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                return;
            }
            String prefix = "/p/" + token + "?url=";
            if (!parts[1].startsWith(prefix)) {
                out.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
                return;
            }
            String target = URLDecoder.decode(parts[1].substring(prefix.length()), "UTF-8");
            if (!target.startsWith("http://") && !target.startsWith("https://")) return;

            HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(10000);
            c.setReadTimeout(30000);
            c.setRequestMethod("HEAD".equals(method) ? "HEAD" : "GET");
            c.setRequestProperty("User-Agent", "ModMelo/1.7.11 (Android)");
            c.setRequestProperty("Icy-MetaData", "0");
            if (headers.containsKey("range")) c.setRequestProperty("Range", headers.get("range"));
            int code = c.getResponseCode();
            StringBuilder h = new StringBuilder("HTTP/1.1 ").append(code).append(" OK\r\n").append(cors);
            String type = c.getContentType();
            h.append("Content-Type: ").append(type != null && !type.isEmpty() ? type : "audio/mpeg").append("\r\n");
            long len = c.getContentLengthLong();
            if (len >= 0) h.append("Content-Length: ").append(len).append("\r\n");
            for (String k : new String[] { "Accept-Ranges", "Content-Range" }) {
                String v = c.getHeaderField(k);
                if (v != null) h.append(k).append(": ").append(v).append("\r\n");
            }
            h.append("Cache-Control: no-store\r\nConnection: close\r\n\r\n");
            out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
            out.flush();
            if ("HEAD".equals(method)) return;
            InputStream body = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (body == null) return;
            byte[] buf = new byte[16384];
            try (InputStream b = body) {
                for (int n = b.read(buf); n >= 0; n = b.read(buf)) {
                    out.write(buf, 0, n);
                }
            } finally {
                c.disconnect();
            }
        } catch (Exception ignored) {
            // client went away (pause / seek / new station): just close
        }
    }
}
