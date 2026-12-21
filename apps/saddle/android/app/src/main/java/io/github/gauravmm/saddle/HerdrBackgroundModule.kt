package io.github.gauravmm.saddle

import android.app.NotificationManager
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.modules.core.DeviceEventManagerModule

class HerdrBackgroundModule(
  private val context: ReactApplicationContext,
) : ReactContextBaseJavaModule(context) {
  private val notificationManager = context.getSystemService(NotificationManager::class.java)
  private val mainHandler = Handler(Looper.getMainLooper())
  private var notificationConsumerPulseIntervalMs = 0L
  private val notificationConsumerPulse = object : Runnable {
    override fun run() {
      if (notificationConsumerPulseIntervalMs <= 0) return
      // Request proof from the JS consumer. Native execution alone must never
      // renew a lease, because JS may have stopped handling local alerts.
      val active = context.hasActiveReactInstance()
      if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, "Notification consumer wake-up; reactActive=$active")
      if (active) context.emitDeviceEvent(NOTIFICATION_CONSUMER_PULSE)
      mainHandler.postDelayed(this, notificationConsumerPulseIntervalMs)
    }
  }
  private var activeAlertIdentifier: String? = null
  private var activeAlertChannelId: String? = null
  private var briefAlertIdentifier: String? = null
  private var briefAlertChannelId: String? = null
  private var mediaPlayer: MediaPlayer? = null
  private class PreparedAlert(
    val identifier: String,
    val channelId: String,
    val persistent: Boolean,
    var timeoutMs: Long,
    val vibration: LongArray,
  )
  private val preparedAlerts = linkedMapOf<String, PreparedAlert>()
  private var activeAlert: PreparedAlert? = null
  private val startSoundRunnable = Runnable { startLoopingSound() }
  private val stopAlertRunnable = Runnable { stopPersistentAlert("Agent alert timed out") }
  private val notificationWatchRunnable = object : Runnable {
    override fun run() {
      val identifier = activeAlertIdentifier ?: briefAlertIdentifier ?: return
      if (notificationManager.activeNotifications.any { it.tag == identifier }) {
        mainHandler.postDelayed(this, NOTIFICATION_CHECK_INTERVAL_MS)
      } else {
        stopPersistentAlert("Agent notification was dismissed")
      }
    }
  }

  override fun getName(): String = "HerdrBackground"

  @ReactMethod
  fun setNotificationConsumerPulseInterval(intervalMs: Double) {
    mainHandler.post {
      mainHandler.removeCallbacks(notificationConsumerPulse)
      notificationConsumerPulseIntervalMs = intervalMs.toLong().coerceAtLeast(0)
      if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, "Notification consumer clock interval=$notificationConsumerPulseIntervalMs")
      if (notificationConsumerPulseIntervalMs > 0) mainHandler.post(notificationConsumerPulse)
    }
  }

  @ReactMethod fun beginDownloadExecution(id: String, name: String, promise: Promise) {
    SftpDownloadService.begin(context, id, name, promise)
  }
  @ReactMethod fun bindDownloadTransfer(id: String, hostId: String, transferId: String) {
    SftpDownloadService.bind(id, hostId, transferId)
  }
  @ReactMethod fun updateDownloadExecution(id: String, phase: String, transferred: Double, total: Double) {
    SftpDownloadService.update(id, phase, transferred, total)
  }
  @ReactMethod fun endDownloadExecution(id: String, promise: Promise) { SftpDownloadService.end(id, promise) }
  @ReactMethod fun downloadCancellations(promise: Promise) {
    mainHandler.post { promise.resolve(Arguments.createArray().apply { SftpDownloadService.cancellations(context).forEach { pushString(it) } }) }
  }
  @ReactMethod fun acknowledgeDownloadCancellation(id: String, promise: Promise) {
    mainHandler.post { SftpDownloadService.acknowledgeCancellation(context, id); promise.resolve(null) }
  }
  @ReactMethod fun retainDownloadDestination(uri: String, promise: Promise) {
    try {
      DownloadDestinationPermission.retain(context.contentResolver, uri)
      promise.resolve("")
    } catch (error: Exception) { promise.reject("E_DOWNLOAD_PERMISSION", error) }
  }
  @ReactMethod fun resolveDownloadDestination(uri: String, permission: String, promise: Promise) {
    try {
      promise.resolve(DownloadDestinationPermission.resolve(context.contentResolver, uri))
    } catch (error: Exception) { promise.reject("E_DOWNLOAD_PERMISSION", error) }
  }
  @ReactMethod fun releaseDownloadDestination(uri: String, promise: Promise) { promise.resolve(null) }
  @ReactMethod fun retainDownloadJobDestination(id: String, uri: String, promise: Promise) {
    retainDownloadDestination(uri, promise)
  }
  @ReactMethod fun resolveDownloadJobDestination(id: String, uri: String, permission: String, promise: Promise) {
    resolveDownloadDestination(uri, permission, promise)
  }
  @ReactMethod fun releaseDownloadJobDestination(id: String, promise: Promise) { promise.resolve(null) }

  init {
    SftpDownloadService.onExpired = { id, cancelled ->
      context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("WhipDownloadExpired", Arguments.createMap().apply { putString("id", id); putBoolean("cancelled", cancelled) })
    }
  }

  @ReactMethod
  fun start(hostCount: Double, promise: Promise) {
    try {
      val intent = Intent(context, HerdrBackgroundService::class.java).apply {
        action = HerdrBackgroundService.ACTION_START
        putExtra(HerdrBackgroundService.EXTRA_HOST_COUNT, hostCount.toInt().coerceAtLeast(1))
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
      promise.resolve(null)
    } catch (error: Throwable) {
      promise.reject("E_BACKGROUND_MONITORING_START", error)
    }
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun isRunning(): Boolean = HerdrBackgroundService.active

  @ReactMethod
  fun stop(promise: Promise) {
    try {
      // Only withdraw foreground execution protection. Rust owns SSH until
      // the user explicitly disconnects, even when this React context goes away.
      context.stopService(Intent(context, HerdrBackgroundService::class.java))
      promise.resolve(null)
    } catch (error: Throwable) {
      promise.reject("E_BACKGROUND_MONITORING_STOP", error)
    }
  }

  @ReactMethod
  fun prepareSpokenAlert(
    notificationIdentifier: String,
    channelId: String,
    persistent: Boolean,
    vibrationPattern: ReadableArray,
    @Suppress("UNUSED_PARAMETER") effectId: String,
    promise: Promise,
  ) {
    mainHandler.post {
      try {
        val pattern = LongArray(vibrationPattern.size()) { vibrationPattern.getDouble(it).toLong() }
        val alert = PreparedAlert(notificationIdentifier, channelId, persistent, MAX_ALERT_WINDOW_MS, pattern)
        preparedAlerts[notificationIdentifier] = alert
        if (notificationManager.activeNotifications.none { it.tag == alert.identifier }) {
          preparedAlerts.remove(alert.identifier)
          promise.resolve(null)
          return@post
        }
        releaseAlertResources()
        activeAlert = alert
        if (alert.persistent) {
          activeAlertIdentifier = alert.identifier
          activeAlertChannelId = alert.channelId
        } else {
          briefAlertIdentifier = alert.identifier
          briefAlertChannelId = alert.channelId
        }
        vibrateSpokenAlert(channelId, pattern)
        mainHandler.postDelayed(notificationWatchRunnable, NOTIFICATION_POST_GRACE_MS)
        mainHandler.postDelayed(startSoundRunnable, SOUND_START_DELAY_MS)
        promise.resolve(null)
      } catch (error: Throwable) {
        promise.reject("E_SPOKEN_ALERT_PREPARE", error)
      }
    }
  }

  @ReactMethod
  fun armPersistentAlert(
    notificationIdentifier: String,
    @Suppress("UNUSED_PARAMETER") channelId: String,
    timeoutMs: Double,
    promise: Promise,
  ) {
    mainHandler.post {
      try {
        preparedAlerts[notificationIdentifier]?.timeoutMs = timeoutMs.toLong().coerceIn(MIN_ALERT_WINDOW_MS, MAX_ALERT_WINDOW_MS)
        promise.resolve(null)
      } catch (error: Throwable) {
        promise.reject("E_PERSISTENT_ALERT_ARM", error)
      }
    }
  }

  @ReactMethod
  fun dismissPersistentAlert(notificationIdentifier: String?, promise: Promise) {
    mainHandler.post {
      try {
        if (notificationIdentifier == null) {
          preparedAlerts.clear()
          releaseAlertResources()
        } else {
          val removed = preparedAlerts.remove(notificationIdentifier)
          if (removed != null && activeAlert === removed) releaseAlertResources()
          notificationManager.cancel(notificationIdentifier, EXPO_NOTIFICATION_ID)
        }
        promise.resolve(null)
      } catch (error: Throwable) {
        promise.reject("E_PERSISTENT_ALERT_DISMISS", error)
      }
    }
  }

  override fun invalidate() {
    mainHandler.post {
      notificationConsumerPulseIntervalMs = 0
      mainHandler.removeCallbacks(notificationConsumerPulse)
      preparedAlerts.clear()
      releaseAlertResources()
    }
    super.invalidate()
  }

  private fun startLoopingSound() {
    val alert = activeAlert ?: return
    startAlertSound()
    if (mediaPlayer == null) {
      preparedAlerts.remove(alert.identifier)
      releaseAlertResources()
    } else {
      mainHandler.postDelayed(
        stopAlertRunnable,
        if (alert.persistent) alert.timeoutMs.coerceIn(MIN_ALERT_WINDOW_MS, MAX_ALERT_WINDOW_MS) else MAX_ALERT_WINDOW_MS,
      )
    }
  }

  private fun startAlertSound() {
    val channelId = activeAlertChannelId ?: briefAlertChannelId ?: return
    val persistent = activeAlertIdentifier != null
    if (mediaPlayer != null) return
    if (!notificationManager.areNotificationsEnabled()) return
    val channel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      notificationManager.getNotificationChannel(channelId)
    } else null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      (channel == null || channel.importance == NotificationManager.IMPORTANCE_NONE)) return
    if (!persistent && notificationManager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL &&
      channel?.canBypassDnd() != true) return
    val sound = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      channel?.sound
    } else {
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    }
    if (sound == null) {
      Log.i(TAG, "Agent alert channel is muted; persistent sound not started")
      return
    }
    val audioManager = context.getSystemService(AudioManager::class.java)
    val privateListeningDevice = findPrivateListeningDevice(audioManager)
    val streamType = if (!persistent) {
      AudioManager.STREAM_NOTIFICATION
    } else if (privateListeningDevice != null) {
      AudioManager.STREAM_MUSIC
    } else {
      AudioManager.STREAM_ALARM
    }
    if (audioManager.getStreamVolume(streamType) == 0) {
      Log.i(TAG, "Agent alert volume is zero; persistent sound not started")
      return
    }
    try {
      val player = MediaPlayer()
      mediaPlayer = player
      player.apply {
        setDataSource(context, sound)
        setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(
              if (!persistent) {
                AudioAttributes.USAGE_NOTIFICATION
              } else if (privateListeningDevice != null) {
                AudioAttributes.USAGE_MEDIA
              } else {
                AudioAttributes.USAGE_ALARM
              },
            )
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          privateListeningDevice?.let { device ->
            if (!setPreferredDevice(device)) {
              Log.w(TAG, "Could not select the connected private audio device")
            }
          }
        }
        isLooping = persistent
        if (!persistent) setOnCompletionListener { completed ->
          if (mediaPlayer === completed) stopPersistentAlert("Brief agent alert sound finished", completed = true)
        }
        setOnErrorListener { failed, _, _ ->
          if (mediaPlayer === failed) stopPersistentAlert("Agent alert sound failed")
          true
        }
        prepare()
        start()
      }
      Log.i(
        TAG,
        if (!persistent) {
          "Brief agent alert sound started"
        } else if (privateListeningDevice != null) {
          "Persistent agent alert sound started on private audio device"
        } else {
          "Persistent agent alert sound started on alarm route"
        },
      )
    } catch (error: Throwable) {
      Log.w(TAG, "Could not start persistent agent alert sound", error)
      releaseMediaPlayer()
    }
  }

  private fun findPrivateListeningDevice(audioManager: AudioManager): AudioDeviceInfo? =
    audioManager
      .getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      .firstOrNull { device ->
        when (device.type) {
          AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
          AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_HEARING_AID -> true
          else ->
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
              device.type == AudioDeviceInfo.TYPE_USB_HEADSET) ||
              (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                device.type == AudioDeviceInfo.TYPE_BLE_HEADSET)
        }
      }

  private fun stopPersistentAlert(reason: String? = null, completed: Boolean = false) {
    val alert = activeAlert
    if (alert != null) {
      preparedAlerts.remove(alert.identifier)
      releaseAlertResources()
      if (!completed) notificationManager.cancel(alert.identifier, EXPO_NOTIFICATION_ID)
    }
    reason?.let { Log.i(TAG, it) }
  }

  private fun releaseAlertResources() {
    mainHandler.removeCallbacks(startSoundRunnable)
    mainHandler.removeCallbacks(stopAlertRunnable)
    mainHandler.removeCallbacks(notificationWatchRunnable)
    activeAlertIdentifier = null
    activeAlertChannelId = null
    briefAlertIdentifier = null
    briefAlertChannelId = null
    activeAlert = null
    releaseMediaPlayer()
    cancelVibration()
  }

  private fun releaseMediaPlayer() {
    val player = mediaPlayer ?: return
    mediaPlayer = null
    try {
      player.stop()
    } catch (_: IllegalStateException) {
      // The player may not have reached its prepared state.
    }
    player.release()
  }

  @Suppress("DEPRECATION")
  private fun vibrateSpokenAlert(channelId: String, fallbackPattern: LongArray) {
    if (!notificationManager.areNotificationsEnabled()) return
    val channel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) notificationManager.getNotificationChannel(channelId) else null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      (channel == null || channel.importance == NotificationManager.IMPORTANCE_NONE || !channel.shouldVibrate())) return
    if (notificationManager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL && channel?.canBypassDnd() != true) return
    if (context.getSystemService(AudioManager::class.java).ringerMode == AudioManager.RINGER_MODE_SILENT) return
    val pattern = channel?.vibrationPattern ?: fallbackPattern
    if (pattern.isEmpty()) return
    val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context.getSystemService(VibratorManager::class.java).defaultVibrator
    } else context.getSystemService(Vibrator::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val attributes = channel?.audioAttributes ?: AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build()
      vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1), attributes)
    } else vibrator.vibrate(pattern, -1)
  }

  @Suppress("DEPRECATION")
  private fun cancelVibration() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context.getSystemService(VibratorManager::class.java).defaultVibrator.cancel()
    } else {
      (context.getSystemService(Vibrator::class.java)).cancel()
    }
  }

  companion object {
    private const val NOTIFICATION_CONSUMER_PULSE = "WhipNotificationConsumerPulse"
    private const val TAG = "HerdrPersistentAlert"
    private const val EXPO_NOTIFICATION_ID = 0
    private const val SOUND_START_DELAY_MS = 800L
    private const val NOTIFICATION_POST_GRACE_MS = 1_500L
    private const val NOTIFICATION_CHECK_INTERVAL_MS = 300L
    private const val MIN_ALERT_WINDOW_MS = 1_000L
    private const val MAX_ALERT_WINDOW_MS = 60_000L
  }
}
