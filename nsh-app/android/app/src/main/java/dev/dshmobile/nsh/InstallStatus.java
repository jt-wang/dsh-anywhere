package dev.dshmobile.nsh;

import android.content.*;
import android.content.pm.PackageInstaller;
import android.util.Log;

public final class InstallStatus extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        int code = Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction()) ? PackageInstaller.STATUS_SUCCESS :
            intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (code > 0 && code != PackageInstaller.STATUS_FAILURE_ABORTED) Log.w("DSH-update", String.valueOf(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)));
        PendingResult pending = goAsync();
        Update.get(context).status(code, intent.getParcelableExtra(Intent.EXTRA_INTENT), pending::finish);
    }
}
