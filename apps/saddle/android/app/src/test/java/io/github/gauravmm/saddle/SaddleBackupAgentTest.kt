package io.github.gauravmm.saddle

import android.app.Application
import android.app.backup.FullBackupDataOutput
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, application = Application::class, shadows = [RecordingFullBackup::class])
class SaddleBackupAgentTest {
  private lateinit var agent: SaddleBackupAgent
  private lateinit var saved: File

  @Before fun savedDatabase() {
    RecordingFullBackup.written.clear()
    // The framework caches each package's backup scheme, with its directories, across Robolectric sandboxes.
    ReflectionHelpers.getStaticField<MutableMap<*, *>>(Class.forName("android.app.backup.FullBackup"), "kPackageBackupSchemeMap").clear()
    agent = Robolectric.buildBackupAgent(SaddleBackupAgent::class.java).create().get()
    // BackupAgent walks the credential-protected data directory, which Robolectric keeps apart from getDatabasePath().
    val dataDir = ReflectionHelpers.getField<String>(agent.applicationInfo, "credentialProtectedDataDir")
    saved = File(dataDir, "databases/whip-app.db").apply { parentFile!!.mkdirs(); writeText("durable") }
  }

  private fun runFullBackup(): List<String> {
    // The measuring constructor is hidden from the public SDK stubs.
    val output = FullBackupDataOutput::class.java.getConstructor(Long::class.javaPrimitiveType).newInstance(Long.MAX_VALUE)
    agent.onFullBackup(output)
    return RecordingFullBackup.written.toList()
  }

  @Test fun fullBackupWritesNothingUntilTheUserOptsIn() {
    // Default (never chosen) and an explicit opt-out must both refuse.
    assertEquals(emptyList<String>(), runFullBackup())
    DeviceBackup.setEnabled(agent, true)
    DeviceBackup.setEnabled(agent, false)
    assertEquals(emptyList<String>(), runFullBackup())
  }

  @Test fun fullBackupStreamsAppDataOnceTheUserOptsIn() {
    DeviceBackup.setEnabled(agent, true)
    val written = runFullBackup()
    assertTrue("expected ${saved.absolutePath} in $written", saved.absolutePath in written)
  }

  @Test fun aFinishedRestoreRequestsThePromptWithoutEnablingBackup() {
    assertFalse(DeviceBackup.restorePromptPending(agent))
    agent.onRestoreFinished()
    assertTrue(File(agent.noBackupFilesDir, "device-backup-restored").isFile)
    assertTrue(DeviceBackup.restorePromptPending(agent))
    assertFalse(DeviceBackup.enabled(agent))
    assertEquals(emptyList<String>(), runFullBackup())
  }
}
