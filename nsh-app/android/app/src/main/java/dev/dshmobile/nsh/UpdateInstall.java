package dev.dshmobile.nsh;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** Handles the install action from the app's ready notification. */
public final class UpdateInstall extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Update.get(this).install();
        startActivity(new Intent(this, MainActivity.class).putExtra(Update.EXTRA, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }
}
