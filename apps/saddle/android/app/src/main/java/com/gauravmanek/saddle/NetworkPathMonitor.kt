package com.gauravmanek.saddle

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import com.whipssh.HostRuntimeMonitoring
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Process-wide Android network observer forwarding deduplicated availability
 * transitions directly to the Rust host runtime coordinator.
 */
object NetworkPathMonitor {
  private val registered = AtomicBoolean(false)
  private val transports = intArrayOf(
    NetworkCapabilities.TRANSPORT_WIFI,
    NetworkCapabilities.TRANSPORT_CELLULAR,
    NetworkCapabilities.TRANSPORT_ETHERNET,
    NetworkCapabilities.TRANSPORT_VPN,
    NetworkCapabilities.TRANSPORT_BLUETOOTH,
    NetworkCapabilities.TRANSPORT_USB,
  )

  fun register(context: Context) {
    if (!registered.compareAndSet(false, true)) return
    val manager = context.applicationContext.getSystemService(ConnectivityManager::class.java)
      ?: return
    val filter = NetworkChangeFilter(snapshotOf(manager, manager.activeNetwork))
    try {
      manager.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
        private var currentNetwork: Network? = manager.activeNetwork
        private var currentCapabilities: NetworkCapabilities? =
          currentNetwork?.let { safeCapabilities(manager, it) }
        private var currentLinkProperties: LinkProperties? =
          currentNetwork?.let { safeLinkProperties(manager, it) }

        override fun onAvailable(network: Network) {
          currentNetwork = network
          currentCapabilities = safeCapabilities(manager, network)
          currentLinkProperties = safeLinkProperties(manager, network)
          emit(buildSnapshot(network, currentCapabilities, currentLinkProperties))
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
          currentNetwork = network
          currentCapabilities = networkCapabilities
          if (currentLinkProperties == null) {
            currentLinkProperties = safeLinkProperties(manager, network)
          }
          emit(buildSnapshot(network, networkCapabilities, currentLinkProperties))
        }

        override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
          currentNetwork = network
          currentLinkProperties = linkProperties
          if (currentCapabilities == null) {
            currentCapabilities = safeCapabilities(manager, network)
          }
          emit(buildSnapshot(network, currentCapabilities, linkProperties))
        }

        override fun onLost(network: Network) {
          if (currentNetwork == network) {
            currentNetwork = null
            currentCapabilities = null
            currentLinkProperties = null
            emit(NetworkSnapshot.OFFLINE)
          }
        }

        private fun emit(snapshot: NetworkSnapshot) {
          val available = filter.update(snapshot) ?: return
          HostRuntimeMonitoring.notifyNetworkChanged(available)
        }
      })
    } catch (_: SecurityException) {
      registered.set(false)
    } catch (_: RuntimeException) {
      registered.set(false)
    }
  }

  private fun safeCapabilities(manager: ConnectivityManager, network: Network): NetworkCapabilities? =
    try {
      manager.getNetworkCapabilities(network)
    } catch (_: RuntimeException) {
      null
    }

  private fun safeLinkProperties(manager: ConnectivityManager, network: Network): LinkProperties? =
    try {
      manager.getLinkProperties(network)
    } catch (_: RuntimeException) {
      null
    }

  private fun snapshotOf(manager: ConnectivityManager, network: Network?): NetworkSnapshot {
    if (network == null) return NetworkSnapshot.OFFLINE
    return buildSnapshot(
      network,
      safeCapabilities(manager, network),
      safeLinkProperties(manager, network),
    )
  }

  private fun buildSnapshot(
    network: Network,
    capabilities: NetworkCapabilities?,
    linkProperties: LinkProperties?,
  ): NetworkSnapshot {
    val activeTransports = mutableSetOf<Int>()
    if (capabilities != null) {
      for (transport in transports) {
        if (capabilities.hasTransport(transport)) activeTransports.add(transport)
      }
    }
    val addresses = linkProperties?.linkAddresses
      ?.mapNotNull { it.address?.hostAddress }
      .orEmpty()
    return NetworkSnapshot(
      available = true,
      networkHandle = network.networkHandle,
      transports = activeTransports,
      interfaceName = linkProperties?.interfaceName.orEmpty(),
      addresses = addresses,
    )
  }
}
