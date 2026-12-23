package io.github.gauravmm.saddle

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot

/** Crop fraction from the top. After the first degree held at the bottom,
 * one vertical field of view spans the whole range at 100% sensitivity. */
internal fun bottomAnchoredCrop(pitch: Float?, bottom: Float, sensitivity: Int): Float {
  if (pitch == null || !pitch.isFinite() || !bottom.isFinite() || sensitivity <= 0) return 1f
  val effectivePitch = (pitch - bottom - 1f).coerceAtLeast(0f)
  return (1f - effectivePitch * (sensitivity / 100f) / 22.58f).coerceIn(0f, 1f)
}

// The same resting pitch reveals the top of a document. Looking down exposes
// the rest of its fixed viewport without generating any scroll input.
internal fun topAnchoredCrop(pitch: Float?, rest: Float, sensitivity: Int): Float =
  1f - bottomAnchoredCrop(pitch?.unaryMinus(), -rest, sensitivity)

/** XREAL Air 2 Pro, IMU interface only. Wire format and worn axes from
 * https://halone.dev/hardware/xreal-hid. Sensor reports have no usable checksum. */
internal class XrealImu {
  companion object {
    const val REPORT_BYTES = 64
    const val STALE_MS = 250L

    fun streamCommand(enable: Boolean): ByteArray {
      val bytes = byteArrayOf(0xaa.toByte(), 0, 0, 0, 0, 4, 0, 0x19, if (enable) 1 else 0)
      val crc = CRC32().apply { update(bytes, 5, 4) }
      ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).putInt(1, crc.value.toInt())
      return bytes
    }
  }

  private var timestampNs = -1L
  private var lastSampleMs = -1L
  private var pitch = 0.0

  // The high byte must be sign-extended. Each i24 field has a preceding byte.
  private fun ByteBuffer.i24(offset: Int) = getInt(offset - 1) shr 8

  private fun ByteBuffer.scale(offset: Int): Double {
    val mult = getShort(offset).toInt() and 0xffff
    val div = getInt(offset + 2).toLong() and 0xffffffffL
    return if (div == 0L) 0.0 else mult.toDouble() / div
  }

  @Synchronized
  fun accept(report: ByteBuffer, nowMs: Long): Boolean {
    if (report.remaining() != REPORT_BYTES || report.get(0) != 1.toByte() ||
      report.get(1) != 2.toByte()) return false
    report.order(ByteOrder.LITTLE_ENDIAN)
    val ns = report.getLong(4)
    val gyro = report.scale(12)
    val accel = report.scale(27)
    if (ns <= timestampNs || gyro == 0.0 || accel == 0.0) return false

    // Hardware +Y is backward and +Z is up. Project onto the plane perpendicular
    // to the gaze axis so a sideways head tilt alone does not move the viewport.
    val ax = report.i24(33) * accel
    val ay = report.i24(36) * accel
    val az = report.i24(39) * accel
    val horizontal = hypot(ax, az)
    val gravity = hypot(ay, horizontal)
    if (gravity !in 0.25..3.0 || horizontal < 0.01) return false
    val measured = Math.toDegrees(atan2(-ay, horizontal))
    val rate = (report.i24(24) * ax - report.i24(18) * az) * gyro / horizontal
    if (abs(rate) > 2000) return false

    val dt = (ns - timestampNs) * 1e-9
    if (timestampNs < 0 || dt > STALE_MS / 1000.0 || nowMs - lastSampleMs > STALE_MS) {
      if (gravity !in 0.8..1.2) return false
      pitch = measured
    } else {
      // Integrate the fast gyro in device time, correcting bias toward gravity
      // over 400 ms. Ignore large linear accelerations and missed gyro intervals.
      if (dt <= 0.05) pitch += rate * dt
      if (gravity in 0.8..1.2) pitch += (measured - pitch) * dt / (0.4 + dt)
      pitch = pitch.coerceIn(-90.0, 90.0)
    }
    timestampNs = ns
    lastSampleMs = nowMs
    return true
  }

  /** Degrees above the horizon. Missing samples are distinct from level. */
  @Synchronized
  fun pitchDegrees(nowMs: Long): Float? {
    if (lastSampleMs < 0 || nowMs - lastSampleMs > STALE_MS) return null
    return pitch.toFloat()
  }
}
