package io.github.kaminarios.whip

import android.annotation.TargetApi
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.hardware.usb.UsbRequest
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.TimeoutException

// The USB dialog can pause the activity. Remember the request across stop/start
// so cancelling it never causes a second prompt on resume.
internal class XrealPermission {
  private var prompted: String? = null

  fun shouldRequest(name: String, manual: Boolean): Boolean {
    if (!manual && prompted == name) return false
    prompted = name
    return true
  }

  fun reset() { prompted = null }
}

/** Only started for an opted-in Air 2 Pro presentation. */
internal class XrealTracker(activity: Activity, private val onStatus: (String) -> Unit) {
  private val app = activity.applicationContext
  private val usb = app.getSystemService(UsbManager::class.java)
  private val main = Handler(Looper.getMainLooper())
  private val permissionAction = "${app.packageName}.XREAL_PERMISSION"
  private val permission = XrealPermission()
  private val checkAttachment = Runnable { if (listening) refresh(false, false) }
  private var remainingChecks = 0
  private var listening = false
  private var deviceName: String? = null
  private var status = "stopped"
  @Volatile private var sensor: XrealImu? = null

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      // The immutable permission callback is only a wake-up. Always re-enumerate
      // and query the grant, including when Android paused us for the dialog.
      if (listening) refresh(false, intent.action == permissionAction)
    }
  }

  fun start(requestPermission: Boolean) {
    if (!listening) {
      val actions = IntentFilter(permissionAction).apply {
        addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
        addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
      }
      ContextCompat.registerReceiver(app, receiver, actions, ContextCompat.RECEIVER_NOT_EXPORTED)
      listening = true
    }
    remainingChecks = 20
    refresh(requestPermission, false)
  }

  fun stop() {
    main.removeCallbacks(checkAttachment)
    sensor = null
    deviceName = null
    if (listening) {
      listening = false
      app.unregisterReceiver(receiver)
    }
    publish("stopped")
  }

  fun pitchDegrees(): Float? = sensor?.pitchDegrees(SystemClock.elapsedRealtime())

  private fun publish(next: String) {
    if (status == next) return
    status = next
    onStatus(next)
  }

  private fun refresh(requestPermission: Boolean, permissionResult: Boolean) {
    main.removeCallbacks(checkAttachment)
    try {
      val device = usb?.deviceList?.values?.singleOrNull {
        it.vendorId == 0x3318 && it.productId == 0x0432
      }
      val sameDevice = device != null && deviceName == device.deviceName
      if (!sameDevice) {
        sensor = null
        deviceName = device?.deviceName
      }
      if (device == null) {
        permission.reset()
        // DisplayPort can appear before Android finishes enumerating USB.
        if (remainingChecks > 0) {
          remainingChecks--
          main.postDelayed(checkAttachment, 500)
        }
        return publish("disconnected")
      }
      // Interrupt requests with bounded waits are available from Android 8.
      if (Build.VERSION.SDK_INT < 26) return publish("error")
      if (!usb.hasPermission(device)) {
        sensor = null
        if (sameDevice && status == "requesting" && !permissionResult) return
        if (!permissionResult && permission.shouldRequest(device.deviceName, requestPermission)) {
          val callback = PendingIntent.getBroadcast(
            app, device.deviceId, Intent(permissionAction).setPackage(app.packageName),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
          )
          usb.requestPermission(device, callback)
          publish("requesting")
        } else {
          publish(if (permissionResult || (sameDevice && status == "denied")) "denied" else "permission")
        }
        return
      }
      permission.reset()
      if (sensor != null) return
      val next = XrealImu()
      sensor = next
      publish("connecting")
      worker.execute { readSensor(usb, device, next) }
    } catch (_: RuntimeException) {
      sensor = null
      publish("error")
    }
  }

  @TargetApi(26)
  private fun readSensor(manager: UsbManager, device: UsbDevice, imu: XrealImu) {
    if (sensor !== imu) return
    var failure = "error"
    try {
      val hid = (0 until device.interfaceCount).map(device::getInterface).single {
        it.id == 3 && it.interfaceClass == UsbConstants.USB_CLASS_HID
      }
      val endpoints = (0 until hid.endpointCount).map(hid::getEndpoint)
        .filter { it.type == UsbConstants.USB_ENDPOINT_XFER_INT }
      val input = endpoints.single { it.address == 0x84 }
      val output = endpoints.single { it.address == 0x05 }
      val connection = checkNotNull(manager.openDevice(device))
      val reader = UsbRequest()
      val writer = UsbRequest()
      try {
        check(connection.claimInterface(hid, true))
        try {
          check(reader.initialize(connection, input))
          check(writer.initialize(connection, output))
          stream(connection, reader, writer, imu)
        } finally {
          connection.releaseInterface(hid)
        }
      } finally {
        reader.close()
        writer.close()
        connection.close()
      }
    } catch (_: TimeoutException) {
      failure = "stale"
    } catch (_: RuntimeException) {
      // Lost grant, failed transfer, detached device or unexpected descriptors.
    } finally {
      main.post {
        if (sensor === imu) {
          sensor = null
          publish(failure)
        }
      }
    }
  }

  @TargetApi(26)
  private fun stream(connection: UsbDeviceConnection, reader: UsbRequest, writer: UsbRequest, imu: XrealImu) {
    val report = ByteBuffer.allocateDirect(XrealImu.REPORT_BYTES)
    fun transfer(request: UsbRequest, buffer: ByteBuffer) {
      check(request.queue(buffer))
      try {
        check(connection.requestWait(XrealImu.STALE_MS) === request)
      } catch (timeout: TimeoutException) {
        request.cancel()
        // Reap the cancelled request before reusing this connection.
        connection.requestWait(XrealImu.STALE_MS)
        throw timeout
      }
    }
    fun write(enabled: Boolean) {
      val command = ByteBuffer.wrap(XrealImu.streamCommand(enabled))
      transfer(writer, command)
      check(!command.hasRemaining())
    }
    fun read() {
      report.clear()
      transfer(reader, report)
      report.flip()
    }

    // Stop and drain queued sensor frames until the 0x19 acknowledgement.
    write(false)
    val deadline = SystemClock.elapsedRealtime() + XrealImu.STALE_MS
    while (sensor === imu) {
      read()
      if (report.remaining() >= 8 && report.get(0) == 0xaa.toByte() && report.get(7) == 0x19.toByte()) break
      if (SystemClock.elapsedRealtime() >= deadline) throw TimeoutException()
    }
    if (sensor !== imu) return
    write(true)
    try {
      var lastSample = SystemClock.elapsedRealtime()
      var first = true
      while (sensor === imu) {
        read()
        val now = SystemClock.elapsedRealtime()
        // Discard start acknowledgements and malformed reports. Only sensor
        // data with an advancing device timestamp keeps the stream alive.
        if (imu.accept(report, now)) {
          lastSample = now
          if (first) {
            first = false
            main.post { if (sensor === imu) publish("streaming") }
          }
        } else if (now - lastSample >= XrealImu.STALE_MS) {
          throw TimeoutException()
        }
      }
    } finally {
      write(false)
    }
  }

  private companion object {
    // Serialize teardown and reopen even across Activity recreation.
    val worker = Executors.newSingleThreadExecutor { Thread(it, "Whip-XREAL") }
  }
}
