package io.github.kaminarios.whip

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class XrealImuTest {
  private val imu = XrealImu()

  @Test fun `USB permission prompts once per attachment and permits a manual retry`() {
    val permission = XrealPermission()
    assertTrue(permission.shouldRequest("usb1", false))
    assertFalse(permission.shouldRequest("usb1", false))
    assertTrue(permission.shouldRequest("usb1", true))
    assertFalse(permission.shouldRequest("usb1", false))
    assertTrue(permission.shouldRequest("usb2", false))
    permission.reset()
    assertTrue(permission.shouldRequest("usb2", false))
  }

  @Test fun `commands cover length message and enable flag with little endian CRC`() {
    assertArrayEquals(byteArrayOf(0xaa.toByte(), 0x53, 0xe1.toByte(), 0x26, 0x35, 4, 0, 0x19, 0),
      XrealImu.streamCommand(false))
    assertArrayEquals(byteArrayOf(0xaa.toByte(), 0xc5.toByte(), 0xd1.toByte(), 0x21, 0x42, 4, 0, 0x19, 1),
      XrealImu.streamCommand(true))
  }

  @Test fun `ignore acks short packets invalid scales absent gravity and repeated timestamps`() {
    assertFalse(imu.accept(report(1).put(0, 0xaa.toByte()), 1))
    assertFalse(imu.accept(report(1).apply { limit(63) }, 1))
    assertFalse(imu.accept(report(1).putInt(14, 0), 1))
    assertFalse(imu.accept(report(1).putInt(29, 0), 1))
    assertFalse(imu.accept(report(1).putShort(12, 0), 1))
    assertFalse(imu.accept(report(1, gravity = 0.0), 1))
    assertTrue(imu.accept(report(1), 1))
    assertFalse(imu.accept(report(1), 2))
    assertFalse(imu.accept(report(0), 3))
    assertEquals(0f, imu.pitchDegrees(3)!!, 0f)
  }

  @Test fun `pitch is positive above level and positive packet Y means chin down`() {
    assertTrue(imu.accept(report(0, yAngle = -7.0), 0))
    assertEquals(7f, imu.pitchDegrees(0)!!, 0.01f)
    for (i in 1..100) imu.accept(report(i, yAngle = -7.0 + i * 0.1, gyroX = 100.0), i.toLong())
    assertEquals(-3f, imu.pitchDegrees(100)!!, 0.01f)
    for (i in 101..150) imu.accept(report(i, yAngle = 3.0 - (i - 100) * 0.1, gyroX = -100.0), i.toLong())
    assertEquals(2f, imu.pitchDegrees(150)!!, 0.01f)
  }

  @Test fun `fast gyro integrates in device time and gravity corrects resting bias`() {
    imu.accept(report(0), 0)
    for (i in 1..100) imu.accept(report(i, gyroX = -100.0, gravity = 1.6), i / 2L)
    assertEquals(10f, imu.pitchDegrees(50)!!, 0.01f)
    for (i in 101..3000 step 5) imu.accept(report(i, gyroX = 0.4), i.toLong())
    assertEquals(0f, imu.pitchDegrees(3000)!!, 0.2f)
  }

  @Test fun `roll and yaw do not change pitch`() {
    imu.accept(report(0), 0)
    for (i in 1..200) imu.accept(report(i, gyroZ = 100.0), i.toLong())
    assertEquals(0f, imu.pitchDegrees(200)!!, 0.01f)
    for (i in 201..500) imu.accept(report(i, roll = 30.0), i.toLong())
    assertEquals(0f, imu.pitchDegrees(500)!!, 0.01f)
  }

  @Test fun `stale sensor data returns null and recovery uses absolute pitch`() {
    assertNull(imu.pitchDegrees(0))
    imu.accept(report(0), 0)
    imu.accept(report(40, gyroX = -200.0), 40)
    assertTrue(imu.pitchDegrees(40)!! > 5f)
    assertFalse(imu.accept(report(40), 250))
    assertNull(imu.pitchDegrees(300))
    imu.accept(report(41, yAngle = 30.0), 301)
    assertEquals(-30f, imu.pitchDegrees(301)!!, 0.01f)
  }

  @Test fun `missing pitch and the first degree above bottom stay at the bottom`() {
    for (pitch in listOf(null, Float.NaN, -40f, -8f, -7.5f, -7f)) {
      assertEquals(1f, bottomAnchoredCrop(pitch, -8f, 200), 0f)
    }
    assertTrue(bottomAnchoredCrop(-6.9f, -8f, 200) < 1f)
  }

  @Test fun `sensitivity scales the travel after the dead zone and clamps at top`() {
    val bottom = 5f
    val midpoint = bottom + 1f + 11.29f
    assertEquals(0.75f, bottomAnchoredCrop(midpoint, bottom, 50), 0.00001f)
    assertEquals(0.5f, bottomAnchoredCrop(midpoint, bottom, 100), 0.00001f)
    assertEquals(0f, bottomAnchoredCrop(midpoint, bottom, 200), 0.00001f)
    assertEquals(0f, bottomAnchoredCrop(bottom + 1f + 22.58f, bottom, 100), 0.00001f)
    assertEquals(0f, bottomAnchoredCrop(80f, bottom, 50), 0f)
  }

  @Test fun `a saved bottom maps to the same crop across restarts at different poses`() {
    imu.accept(report(0, yAngle = 10.0), 0)
    val savedBottom = imu.pitchDegrees(0)!!
    for (i in 1..100) imu.accept(report(i, yAngle = 10.0 - i * 0.1, gyroX = -100.0), i.toLong())
    val before = bottomAnchoredCrop(imu.pitchDegrees(100), savedBottom, 100)
    val restarted = XrealImu()
    restarted.accept(report(0), 0)
    assertEquals(1f - 9f / 22.58f, before, 0.0001f)
    assertEquals(before, bottomAnchoredCrop(restarted.pitchDegrees(0), savedBottom, 100), 0.0001f)
  }

  // Typical Air 2 Pro scales and a signed little-endian 24-bit payload.
  private fun report(ms: Int, yAngle: Double = 0.0, gyroX: Double = 0.0, gyroZ: Double = 0.0,
    gravity: Double = 1.03, roll: Double = 0.0): ByteBuffer {
    val data = ByteBuffer.allocateDirect(64).order(ByteOrder.LITTLE_ENDIAN)
    fun signed24(offset: Int, raw: Double) {
      val bits = raw.roundToInt()
      repeat(3) { data.put(offset + it, (bits shr (8 * it)).toByte()) }
    }
    data.put(0, 1).put(1, 2).putLong(4, ms * 1_000_000L)
    data.putShort(12, 4000).putInt(14, 1 shl 24)
    signed24(18, gyroX * (1 shl 24) / 4000)
    signed24(24, gyroZ * (1 shl 24) / 4000)
    data.putShort(27, 32).putInt(29, 1 shl 24)
    val g = gravity * (1 shl 24) / 32
    val angle = Math.toRadians(yAngle)
    signed24(33, g * cos(angle) * sin(Math.toRadians(roll)))
    signed24(36, g * sin(angle))
    signed24(39, g * cos(angle) * cos(Math.toRadians(roll)))
    return data
  }
}
