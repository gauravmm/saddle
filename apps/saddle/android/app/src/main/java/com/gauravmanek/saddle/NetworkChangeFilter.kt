package com.gauravmanek.saddle

/**
 * Pure in-memory deduplicator for OS network path snapshots.
 * Never logs or exports IP addresses or interface names.
 */
data class NetworkSnapshot(
  val available: Boolean,
  val networkHandle: Long = 0L,
  val transports: Set<Int> = emptySet(),
  val interfaceName: String = "",
  val addresses: List<String> = emptyList(),
) {
  companion object {
    val OFFLINE = NetworkSnapshot(available = false)
  }
}

class NetworkChangeFilter(initial: NetworkSnapshot) {
  private var last: NetworkSnapshot = normalize(initial)

  /**
   * Returns the new availability boolean when the effective network path
   * changed, or null when the callback repeats the last observed state.
   */
  @Synchronized
  fun update(next: NetworkSnapshot): Boolean? {
    val normalized = normalize(next)
    if (normalized == last) return null
    last = normalized
    return normalized.available
  }

  private fun normalize(snapshot: NetworkSnapshot): NetworkSnapshot {
    if (!snapshot.available) return NetworkSnapshot.OFFLINE
    return snapshot.copy(addresses = snapshot.addresses.distinct().sorted())
  }
}
