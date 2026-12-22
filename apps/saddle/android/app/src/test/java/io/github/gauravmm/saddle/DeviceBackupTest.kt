package io.github.gauravmm.saddle

import android.app.Application
import android.content.Context
import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, application = Application::class)
class DeviceBackupTest {
  @Test fun backupDefaultsOffAndRemembersEachChoiceWithoutRemovingLocalData() {
    val app = RuntimeEnvironment.getApplication()
    val data = File(app.filesDir, "saved-data").apply { writeText("kept") }
    fun freshContext(): Context = app.createPackageContext(app.packageName, 0)

    assertFalse(DeviceBackup.enabled(app))
    DeviceBackup.setEnabled(app, true)
    assertTrue(DeviceBackup.enabled(freshContext()))
    DeviceBackup.setEnabled(freshContext(), false)
    assertFalse(DeviceBackup.enabled(freshContext()))
    DeviceBackup.setEnabled(freshContext(), true)
    assertTrue(DeviceBackup.enabled(app))
    assertEquals("kept", data.readText())
  }

  @Test fun eitherAnswerOrBackupAlreadyOnClearsTheRestorePrompt() {
    val app = RuntimeEnvironment.getApplication()
    val marker = File(app.noBackupFilesDir, "device-backup-restored")
    for (answer in listOf(false, true)) {
      DeviceBackup.markRestored(app)
      DeviceBackup.setEnabled(app, answer)
      assertFalse(marker.exists())
      assertFalse(DeviceBackup.restorePromptPending(app))
      assertEquals(answer, DeviceBackup.enabled(app))
    }
    // Backup is on now, so a later restore has nothing to ask.
    DeviceBackup.markRestored(app)
    assertFalse(DeviceBackup.restorePromptPending(app))
    assertFalse(marker.exists())
  }

  @Test fun aFailedChangeKeepsTheRestorePrompt() {
    val app = RuntimeEnvironment.getApplication()
    DeviceBackup.setEnabled(app, false)
    DeviceBackup.markRestored(app)
    // A non-empty directory at the target makes the rename fail.
    val target = File(app.noBackupFilesDir, "device-backup-enabled")
    File(target, "blocker").mkdirs()
    assertThrows(IOException::class.java) { DeviceBackup.setEnabled(app, true) }
    assertTrue(DeviceBackup.restorePromptPending(app))
    assertFalse(DeviceBackup.enabled(app))
  }
}
