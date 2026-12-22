package io.github.gauravmm.saddle

import android.app.Application
import android.util.Base64
import com.facebook.react.bridge.BridgeReactContext
import java.lang.reflect.InvocationTargetException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Exercises the module's private envelope codec directly. Its recovery-key path
 * needs AndroidKeyStore, which Robolectric does not provide; the envelope
 * functions take the raw recovery key and do not touch the keystore.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, application = Application::class)
class CredentialVaultEnvelopeTest {
  private lateinit var module: CredentialVaultModule
  private val key = ByteArray(32) { it.toByte() }
  private val otherKey = ByteArray(32) { (it + 1).toByte() }
  private val flags = Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING

  @Before fun module() {
    module = CredentialVaultModule(BridgeReactContext(RuntimeEnvironment.getApplication()))
  }

  private fun call(name: String, vararg args: Any): String {
    val method = CredentialVaultModule::class.java.getDeclaredMethod(
      name, ByteArray::class.java, String::class.java, String::class.java,
    ).apply { isAccessible = true }
    try {
      return method.invoke(module, *args) as String
    } catch (error: InvocationTargetException) {
      throw error.targetException
    }
  }

  private fun encrypt(plaintext: String, id: String, recoveryKey: ByteArray = key) =
    call("encrypt", recoveryKey, plaintext, id)

  private fun decrypt(envelope: String, id: String, recoveryKey: ByteArray = key) =
    call("decrypt", recoveryKey, envelope, id)

  private fun bytes(part: String) = Base64.decode(part, flags)
  private fun text(bytes: ByteArray) = Base64.encodeToString(bytes, flags)

  private fun assertRefused(label: String, envelope: String, id: String = "host-1", recoveryKey: ByteArray = key) {
    val result = try {
      decrypt(envelope, id, recoveryKey)
    } catch (_: Exception) {
      return
    }
    fail("$label must fail to decrypt but returned \"$result\"")
  }

  @Test fun envelopeRoundTripsAndMatchesTheDocumentedV1Format() {
    val envelope = encrypt("hunter2-secret", "host-1")
    assertEquals("hunter2-secret", decrypt(envelope, "host-1"))

    // Independent JCA decryption pins the wire format: v1.<iv>.<ciphertext+tag>, AAD bound to the ID.
    val (version, iv, sealed) = envelope.split('.')
    assertEquals("v1", version)
    assertEquals(12, bytes(iv).size)
    assertEquals("hunter2-secret".length + 16, bytes(sealed).size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, bytes(iv)))
    cipher.updateAAD("io.github.gauravmm.saddle.credential-backup.v1:host-1".toByteArray())
    assertEquals("hunter2-secret", String(cipher.doFinal(bytes(sealed))))
  }

  @Test fun tamperedCiphertextIvOrTagIsRefused() {
    val (version, iv, sealed) = encrypt("hunter2-secret", "host-1").split('.')
    fun flip(part: String, index: Int) = text(bytes(part).also { it[index] = (it[index].toInt() xor 1).toByte() })
    assertRefused("flipped ciphertext byte", "$version.$iv.${flip(sealed, 0)}")
    assertRefused("flipped tag byte", "$version.$iv.${flip(sealed, bytes(sealed).size - 1)}")
    assertRefused("flipped IV byte", "$version.${flip(iv, 0)}.$sealed")
    assertRefused("shortened IV", "$version.${text(bytes(iv).copyOf(8))}.$sealed")
  }

  @Test fun truncatedOrMalformedEnvelopesAreRefused() {
    val envelope = encrypt("hunter2-secret", "host-1")
    val (version, iv, sealed) = envelope.split('.')
    val sealedBytes = bytes(sealed)
    assertRefused("tag truncated by one byte", "$version.$iv.${text(sealedBytes.copyOf(sealedBytes.size - 1))}")
    assertRefused("tag removed", "$version.$iv.${text(sealedBytes.copyOf(sealedBytes.size - 16))}")
    assertRefused("empty ciphertext", "$version.$iv.")
    assertRefused("missing ciphertext segment", "$version.$iv")
    assertRefused("extra segment", "$envelope.$sealed")
    assertRefused("empty envelope", "")
  }

  @Test fun otherEnvelopeVersionsAreRefused() {
    val (_, iv, sealed) = encrypt("hunter2-secret", "host-1").split('.')
    for (version in listOf("v2", "v0", "V1", "")) {
      assertRefused("version '$version'", "$version.$iv.$sealed")
    }
  }

  @Test fun envelopeIsBoundToItsCredentialIdAndRecoveryKey() {
    val envelope = encrypt("hunter2-secret", "host-1")
    assertRefused("different credential ID", envelope, id = "host-2")
    assertRefused("ID prefix", envelope, id = "host-")
    assertRefused("empty ID", envelope, id = "")
    assertRefused("different recovery key", envelope, recoveryKey = otherKey)
    // Positive control: each envelope still opens under its own ID.
    assertEquals("other", decrypt(encrypt("other", "host-2"), "host-2"))
  }
}
