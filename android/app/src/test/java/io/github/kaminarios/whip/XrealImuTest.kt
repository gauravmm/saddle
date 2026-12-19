package io.github.kaminarios.whip

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class XrealImuTest {
  private val imu = XrealImu()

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
    assertEquals(0f, imu.pitchDegrees(3), 0f)
  }

  @Test fun `positive packet Y means chin down and center can be reset while tilted`() {
    assertTrue(imu.accept(report(0, yAngle = -7.0), 0))
    assertEquals(0f, imu.pitchDegrees(0), 0f)
    for (i in 1..100) imu.accept(report(i, yAngle = -7.0 + i * 0.1, gyroX = 100.0), i.toLong())
    assertEquals(-9f, imu.pitchDegrees(100), 0.01f)
    imu.recenter()
    assertEquals(0f, imu.pitchDegrees(100), 0f)
    for (i in 101..150) imu.accept(report(i, yAngle = 3.0 - (i - 100) * 0.1, gyroX = -100.0), i.toLong())
    assertEquals(4f, imu.pitchDegrees(150), 0.01f)
  }

  @Test fun `fast gyro integrates in device time and gravity corrects resting bias`() {
    imu.accept(report(0), 0)
    for (i in 1..100) imu.accept(report(i, gyroX = -100.0, gravity = 1.6), i / 2L)
    assertEquals(9f, imu.pitchDegrees(50), 0.01f)
    for (i in 101..3000 step 5) imu.accept(report(i, gyroX = 0.4), i.toLong())
    assertEquals(0f, imu.pitchDegrees(3000), 0f)
  }

  @Test fun `roll yaw and small pitch stay inside the dead zone`() {
    imu.accept(report(0), 0)
    for (i in 1..200) imu.accept(report(i, yAngle = 0.004 * i, gyroX = 4.0, gyroZ = 100.0), i.toLong())
    assertEquals(0f, imu.pitchDegrees(200), 0f)
    for (i in 201..500) imu.accept(report(i, roll = 30.0), i.toLong())
    assertEquals(0f, imu.pitchDegrees(500), 0f)
  }

  @Test fun `stale sensor data returns zero and recovery starts from current pose`() {
    imu.accept(report(0), 0)
    imu.accept(report(40, gyroX = -200.0), 40)
    assertTrue(imu.pitchDegrees(40) > 5f)
    assertFalse(imu.accept(report(40), 250))
    assertEquals(0f, imu.pitchDegrees(300), 0f)
    imu.accept(report(41, yAngle = 30.0), 301)
    assertEquals(0f, imu.pitchDegrees(301), 0f)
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
