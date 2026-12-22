package io.github.gauravmm.saddle

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import org.junit.Assert.assertEquals
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowLooper
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, application = Application::class)
class XrealTrackerTest {
  private lateinit var app: Application
  private lateinit var tracker: XrealTracker
  private val statuses = mutableListOf<String>()

  @Before fun tracker() {
    app = RuntimeEnvironment.getApplication()
    val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    tracker = XrealTracker(activity) { statuses += it }
  }

  private fun trackerReceivers() = shadowOf(app).registeredReceivers.filter {
    it.intentFilter.hasAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
  }

  private fun glasses(): UsbDevice = Shadow.newInstanceOf(UsbDevice::class.java).also {
    ReflectionHelpers.setField(it, "mName", "/dev/bus/usb/001/002")
    ReflectionHelpers.setField(it, "mVendorId", 0x3318)
    ReflectionHelpers.setField(it, "mProductId", 0x0432)
  }

  /** Waits for the tracker's single sensor thread, so its result is queued on the main thread. */
  private fun drainSensorThread() {
    ReflectionHelpers.getStaticField<ExecutorService>(XrealTracker::class.java, "worker")
      .submit {}.get(5, TimeUnit.SECONDS)
  }

  private fun broadcast(action: String) {
    app.sendBroadcast(Intent(action).setPackage(app.packageName))
    ShadowLooper.idleMainLooper()
  }

  @Test fun repeatedStartRegistersOneReceiverAndStopRemovesIt() {
    tracker.start(requestPermission = false)
    tracker.start(requestPermission = false)
    assertEquals(1, trackerReceivers().size)
    tracker.stop()
    tracker.stop()
    assertEquals(0, trackerReceivers().size)
  }

  @Test fun reconnectAfterStopListensAgainExactlyOnce() {
    tracker.start(requestPermission = false)
    tracker.stop()
    statuses.clear()
    tracker.start(requestPermission = false)
    assertEquals(1, trackerReceivers().size)
    assertEquals(listOf("disconnected"), statuses)

    // Positive control: the re-registered receiver reacts to a USB attachment
    // with the one automatic permission prompt per attachment.
    shadowOf(app.getSystemService(UsbManager::class.java)).addOrUpdateUsbDevice(glasses(), false)
    broadcast(UsbManager.ACTION_USB_DEVICE_ATTACHED)
    assertEquals(listOf("disconnected", "requesting"), statuses)
  }

  @Test fun stoppedTrackerIgnoresUsbBroadcastsAndPendingAttachmentChecks() {
    tracker.start(requestPermission = false)
    tracker.stop()
    statuses.clear()
    shadowOf(app.getSystemService(UsbManager::class.java)).addOrUpdateUsbDevice(glasses(), false)
    broadcast(UsbManager.ACTION_USB_DEVICE_ATTACHED)
    ShadowLooper.idleMainLooper(60, TimeUnit.SECONDS)
    assertEquals(emptyList<String>(), statuses)
  }

  @Test fun sessionEndingAfterStopCannotOverwriteTheStoppedStatus() {
    shadowOf(app.getSystemService(UsbManager::class.java)).addOrUpdateUsbDevice(glasses(), true)
    tracker.start(requestPermission = false)
    assertEquals(listOf("connecting"), statuses)
    // The sensor thread fails on the fake device and posts its result to the main thread.
    drainSensorThread()
    tracker.stop()
    ShadowLooper.idleMainLooper()
    assertEquals(listOf("connecting", "stopped"), statuses)

    // Positive control: without a stop, the same failure is reported.
    statuses.clear()
    tracker.start(requestPermission = false)
    drainSensorThread()
    ShadowLooper.idleMainLooper()
    assertEquals(listOf("connecting", "error"), statuses)
  }
}
