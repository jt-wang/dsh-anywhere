// One full-screen NshView running assets/nsh (built from ../nsh-app by build.sh). The NSH app draws into the
// system bars' areas itself.
package dev.dshmobile.nsh;

import android.app.Activity;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowInsetsController;
import com.longbridge.nsh.NshView;

public final class MainActivity extends Activity {
    private NshView app;
    private Files files;
    private NetworkWatch network;
    private Notify notify;
    private Diagnostics diagnostics;
    private Voice voice;
    private Presented presented;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        edgeToEdge();
        app = new NshView(this);
        app.setErrorListener(message -> Log.e("nsh", message));
        app.setLimits(2047, 0, Integer.MAX_VALUE, Integer.MAX_VALUE, Integer.MAX_VALUE);
        setContentView(app);
        // The installed phone app, not the NSH runtime or the linked computer.
        app.handle("app.info", (data, reply) -> {
            try {
                android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (info.versionName == null) { reply.reject("app.info/unavailable"); return; }
                reply.resolve(java.util.Map.of("version", info.versionName, "build", Long.toString(info.getLongVersionCode()),
                    "os", Build.VERSION.RELEASE, "deviceClass", getResources().getConfiguration().smallestScreenWidthDp >= 600 ? "tablet" : "phone"));
            } catch (android.content.pm.PackageManager.NameNotFoundException e) {
                reply.reject("app.info/unavailable");
            }
        });
        // Android 13+'s per-app language (res/xml/locales_config.xml), one setting with the app's own: {tag} sets it,
        // '' for the phone's; it answers what is set now.
        app.handle("app.language", (data, reply) -> runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT < 33) { reply.resolve(java.util.Map.of("supported", false)); return; }
            android.app.LocaleManager locales = getSystemService(android.app.LocaleManager.class);
            Object tag = data instanceof java.util.Map ? ((java.util.Map<?, ?>) data).get("tag") : null;
            if (tag instanceof String) locales.setApplicationLocales(((String) tag).isEmpty() ? android.os.LocaleList.getEmptyLocaleList() : android.os.LocaleList.forLanguageTags((String) tag));
            android.os.LocaleList now = locales.getApplicationLocales();
            reply.resolve(java.util.Map.of("supported", true, "tag", now.isEmpty() ? "" : now.get(0).toLanguageTag()));
        }));
        // The phone's 12- or 24-hour clock from its settings: the times of day the app shows follow it (src/clock.ts).
        app.handle("app.clock", (data, reply) ->
            reply.resolve(java.util.Map.of("hourCycle", android.text.format.DateFormat.is24HourFormat(this) ? "h23" : "h12")));
        diagnostics = new Diagnostics(this);
        diagnostics.attach(app);
        new Modules(this).attach(app); // generated interfaces (`ui.open`)
        Link link = new Link(this);
        link.attach(app); // the link to the owner's computer (`link.*`)
        files = new Files(this, link);
        files.attach(app); // a file for a message (`files.pick`)
        presented = new Presented(this);
        presented.attach(app);
        voice = new Voice(this);
        voice.attach(app); // foreground microphone capture (`voice.*`)
        Haptics.attach(this, app); // the phone's feedback (`haptic`)
        network = new NetworkWatch(this);
        network.attach(app); // whether the phone has a network (`network.state`, `network`)
        notify = new Notify(this);
        notify.attach(app); // what the app tells the person while away (`notify.*`, `app.state`)
        Update.get(this).attach(app);
        UpdateJob.schedule(this);
        String pair = pairText(getIntent()), open = openChat(getIntent());
        if (pair != null) app.setParams(java.util.Map.of("pair", pair));
        else if (open != null) app.setParams(java.util.Map.of("open", open)); // opened from a chat's notification
        else if (getIntent().getBooleanExtra(Update.EXTRA,false)) app.setParams(java.util.Map.of("update",true));
        app.loadAssetBundle("nsh");
        Update.get(this).check(false);
    }

    /** Draw behind the system bars: the app gets them as `safeArea()` (as nsh's AppActivity does). */
    @SuppressWarnings("deprecation")
    private void edgeToEdge() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        getWindow().setStatusBarColor(0);
        getWindow().setNavigationBarColor(0);
        systemBars();
    }

    /** Dark system bar icons in light mode, light ones in dark mode. */
    @SuppressWarnings("deprecation")
    private void systemBars() {
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        View decor = getWindow().getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            c.setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            int flags = decor.getSystemUiVisibility();
            int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility(dark ? flags & ~light : flags | light);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        systemBars();
    }

    /** A pairing QR opened while the app runs: the app's `pair` event; a chat's notification: `notify.open`. */
    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        String pair = pairText(intent), open = openChat(intent);
        if (pair != null) app.send("pair", java.util.Map.of("text", pair));
        else if (open != null) app.send("notify.open", java.util.Map.of("id", open)); // a chat's notification tapped
        else if (intent.getBooleanExtra(Update.EXTRA,false)) app.send("update.open", java.util.Map.of());
    }

    private static String openChat(android.content.Intent intent) {
        String id = intent == null ? null : intent.getStringExtra(Notify.EXTRA_OPEN);
        return id != null && !id.isEmpty() ? id : null;
    }

    @Override
    protected void onStart() { super.onStart(); if (voice != null) voice.active(true); if (diagnostics != null) diagnostics.active(true); if (notify != null) notify.activeChanged(true); Update.get(this).refresh(); }

    @Override
    protected void onStop() { if (voice != null) voice.active(false); if (diagnostics != null) diagnostics.active(false); if (notify != null) notify.activeChanged(false); super.onStop(); }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (voice != null) voice.permissionResult(request);
        if (notify != null) notify.permissionResult(request);
        if (presented != null) presented.permissionResult(request);
    }

    private static String pairText(android.content.Intent intent) {
        String data = intent == null ? null : intent.getDataString();
        return data != null && data.startsWith("dshm1:") ? data : null;
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, android.content.Intent data) {
        super.onActivityResult(request, result, data);
        if (request == Files.REQUEST && files != null) files.picked(result, data);
    }

    /** Legacy fallback only: NshView owns API 33+ OnBackInvoked/OnBackAnimation callbacks and the unhandled back key. */
    @Override
    @android.annotation.SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (app == null || !app.handleBack()) super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (voice != null) voice.active(false);
        if (network != null) network.detach();
        if (diagnostics != null) diagnostics.detach();
        Update.get(this).detach(app);
        app.destroy();
        super.onDestroy();
    }
}
