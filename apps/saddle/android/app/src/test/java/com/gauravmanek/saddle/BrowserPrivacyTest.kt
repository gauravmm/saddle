package com.gauravmanek.saddle

import android.Manifest
import android.net.Uri
import android.webkit.PermissionRequest
import com.reactnativecommunity.webview.RNCWebChromeClient
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, application = android.app.Application::class)
class BrowserPrivacyTest {
  @Test fun webPagesCannotReuseScannerCameraAccess() {
    shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.CAMERA)
    // Capture must be denied before consulting the host WebView or its activity.
    val client = RNCWebChromeClient(null)
    for (resource in listOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE, PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
      var denied = false
      client.onPermissionRequest(object : PermissionRequest() {
        override fun getOrigin(): Uri = Uri.parse("https://example.test")
        override fun getResources() = arrayOf(resource)
        override fun grant(resources: Array<String>) = error("Unexpected capture grant")
        override fun deny() { denied = true }
      })
      assertTrue(resource, denied)
    }
  }
}
