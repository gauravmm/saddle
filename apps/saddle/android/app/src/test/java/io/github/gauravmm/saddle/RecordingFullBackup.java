package io.github.gauravmm.saddle;

import android.app.backup.FullBackupDataOutput;
import java.util.ArrayList;
import java.util.List;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;

/** Records each file the framework would write into a full-backup tar stream. */
@Implements(className = "android.app.backup.FullBackup", isInAndroidSdk = false)
public class RecordingFullBackup {
  static final List<String> written = new ArrayList<>();

  @Implementation
  protected static int backupToTar(
      String packageName,
      String domain,
      String linkdomain,
      String rootpath,
      String path,
      FullBackupDataOutput output) {
    written.add(path);
    return 0;
  }
}
