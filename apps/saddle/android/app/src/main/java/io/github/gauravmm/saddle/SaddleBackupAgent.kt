package io.github.gauravmm.saddle

import android.app.backup.BackupAgentHelper
import android.app.backup.FullBackupDataOutput
import android.content.Context
import android.util.Log
import java.io.File
import java.io.IOException

internal object DeviceBackup {
  // The backup agent can run without React and in a fresh process.
  private fun choice(context: Context, enabled: Boolean) =
    File(context.noBackupFilesDir, if (enabled) "device-backup-enabled" else "device-backup-disabled")

  private fun restored(context: Context) = File(context.noBackupFilesDir, "device-backup-restored")

  fun enabled(context: Context) = choice(context, true).isFile

  fun markRestored(context: Context) {
    restored(context).createNewFile()
  }

  /** Whether a restore ran and the user has not yet said if this device should back up. */
  @Synchronized
  fun restorePromptPending(context: Context): Boolean {
    if (enabled(context)) restored(context).delete()
    return restored(context).isFile
  }

  @Synchronized
  fun setEnabled(context: Context, enabled: Boolean) {
    val previous = choice(context, !enabled)
    val selected = choice(context, enabled)
    if (previous.exists()) {
      if (!previous.renameTo(selected)) throw IOException("Could not change device backup setting")
    } else {
      selected.createNewFile()
    }
    // Any saved choice, from the prompt or from Settings, answers the prompt.
    restored(context).delete()
  }
}

class SaddleBackupAgent : BackupAgentHelper() {
  override fun onFullBackup(data: FullBackupDataOutput) {
    if (DeviceBackup.enabled(this)) super.onFullBackup(data)
  }

  // Only asks for a prompt at the next launch. A restore never turns backup on.
  override fun onRestoreFinished() {
    try {
      DeviceBackup.markRestored(this)
    } catch (error: IOException) {
      Log.w("SaddleBackupAgent", "Could not record the restore", error)
    }
  }
}
