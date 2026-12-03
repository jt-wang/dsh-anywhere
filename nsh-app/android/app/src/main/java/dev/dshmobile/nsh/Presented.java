package dev.dshmobile.nsh;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.longbridge.nsh.NshHostReply;
import com.longbridge.nsh.NshView;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Map;
import java.util.UUID;

final class Presented {
    private static final int REQUEST = 0x5D8;
    private final Activity activity;
    private Runnable afterPermission;
    Presented(Activity activity) { this.activity = activity; }

    static String name(String input) {
        String base = input.substring(1 + Math.max(input.lastIndexOf('/'), input.lastIndexOf('\\')));
        StringBuilder result = new StringBuilder(); int bytes = 0;
        for (int i = 0; i < base.length();) {
            int c = base.codePointAt(i); i += Character.charCount(c);
            if (Character.isISOControl(c)) continue;
            bytes += new String(Character.toChars(c)).getBytes(StandardCharsets.UTF_8).length;
            if (bytes > 180) break;
            result.appendCodePoint(c);
        }
        return result.toString().matches("[. ]*") ? "file" : result.toString();
    }
    void attach(NshView view) {
        view.handle("presented.share", (args, reply) -> write(false, args, reply));
        view.handle("presented.saveImage", (args, reply) -> activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 29 || permitted()) { write(true, args, reply); return; }
            if (afterPermission != null) { reply.reject("presented/failed"); return; }
            afterPermission = () -> { if (permitted()) write(true, args, reply); else reply.reject("presented/denied"); };
            activity.requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQUEST);
        }));
    }
    private boolean permitted() { return activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED; }
    void permissionResult(int request) {
        if (request != REQUEST || afterPermission == null) return;
        Runnable next = afterPermission; afterPermission = null; next.run();
    }
    private void write(boolean save, Object raw, NshHostReply reply) {
        new Thread(() -> {
            try {
                Map<?, ?> args = (Map<?, ?>) raw;
                String filename = name((String) args.get("name")), mime = (String) args.get("mediaType");
                byte[] bytes = Base64.decode((String) args.get("data"), Base64.DEFAULT);
                if (bytes.length > 32 * 1024 * 1024) throw new IOException();
                if (save) {
                    if (!mime.startsWith("image/")) throw new IOException();
                    save(filename, mime, bytes); reply.resolve(null); return;
                }
                File root = new File(activity.getCacheDir(), "presented"), dir = new File(root, UUID.randomUUID().toString());
                if (!dir.mkdirs()) throw new IOException();
                File[] dirs = root.listFiles();
                if (dirs != null) for (File old : dirs) if (old.lastModified() < System.currentTimeMillis() - 86_400_000L) {
                    File[] files = old.listFiles(); if (files != null) for (File f : files) f.delete(); old.delete();
                }
                File file = new File(dir, filename); Files.write(file.toPath(), bytes);
                Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".presented", file);
                activity.runOnUiThread(() -> {
                    try {
                        Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        send.setClipData(ClipData.newRawUri(filename, uri)); activity.startActivity(Intent.createChooser(send, null)); reply.resolve(null);
                    } catch (RuntimeException e) { reply.reject("presented/failed"); }
                });
            } catch (Exception e) { reply.reject("presented/failed"); }
        }, "presented-file").start();
    }
    @SuppressWarnings("deprecation")
    private void save(String name, String mime, byte[] data) throws IOException {
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, name); values.put(MediaStore.Images.Media.MIME_TYPE, mime);
        if (Build.VERSION.SDK_INT >= 29) {
            values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/DSH Anywhere"); values.put(MediaStore.Images.Media.IS_PENDING, 1);
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "DSH Anywhere");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
            values.put(MediaStore.Images.Media.DATA, new File(dir, UUID.randomUUID() + "-" + name).getPath());
        }
        var resolver = activity.getContentResolver(); Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException();
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) { if (out == null) throw new IOException(); out.write(data); }
            if (Build.VERSION.SDK_INT >= 29) { values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0); if (resolver.update(uri, values, null, null) != 1) throw new IOException(); }
        } catch (Exception e) { resolver.delete(uri, null, null); throw e; }
    }
}
