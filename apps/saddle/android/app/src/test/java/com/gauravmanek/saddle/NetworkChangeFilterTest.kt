package com.gauravmanek.saddle

import android.net.NetworkCapabilities
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NetworkChangeFilterTest {
  @Test
  fun suppressesInitialBaselineAndDuplicateCallbacks() {
    val wifi = NetworkSnapshot(
      available = true,
      networkHandle = 101L,
      transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
      interfaceName = "wlan0",
      addresses = listOf("192.168.1.10", "fe80::1"),
    )
    val filter = NetworkChangeFilter(wifi)

    assertNull(filter.update(wifi))
    assertNull(
      filter.update(
        wifi.copy(addresses = listOf("fe80::1", "192.168.1.10", "192.168.1.10")),
      ),
    )
  }

  @Test
  fun emitsOnWifiToCellularOfflineRecoveryAndAddressChanges() {
    val wifi = NetworkSnapshot(
      available = true,
      networkHandle = 101L,
      transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
      interfaceName = "wlan0",
      addresses = listOf("192.168.1.10"),
    )
    val cellular = NetworkSnapshot(
      available = true,
      networkHandle = 202L,
      transports = setOf(NetworkCapabilities.TRANSPORT_CELLULAR),
      interfaceName = "rmnet0",
      addresses = listOf("10.0.0.5"),
    )
    val filter = NetworkChangeFilter(wifi)

    assertEquals(true, filter.update(cellular))
    assertNull(filter.update(cellular))
    assertEquals(true, filter.update(cellular.copy(addresses = listOf("10.0.0.9"))))
    assertEquals(false, filter.update(NetworkSnapshot.OFFLINE))
    assertNull(filter.update(NetworkSnapshot.OFFLINE))
    assertEquals(true, filter.update(wifi))
  }

  @Test
  fun offlineStartStillEmitsFirstOnlineRecovery() {
    val filter = NetworkChangeFilter(NetworkSnapshot.OFFLINE)
    assertNull(filter.update(NetworkSnapshot.OFFLINE))
    assertEquals(
      true,
      filter.update(
        NetworkSnapshot(
          available = true,
          networkHandle = 303L,
          transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
          interfaceName = "wlan0",
          addresses = listOf("192.168.1.25"),
        ),
      ),
    )
  }
}
