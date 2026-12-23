// Whip-owned adapter, preserved by ubrn.config.yaml's noOverwrite list.
package com.whipssh

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.turbomodule.core.interfaces.CallInvokerHolder

@ReactModule(name = WhipSshModule.NAME)
class WhipSshModule(reactContext: ReactApplicationContext) :
  NativeWhipSshSpec(reactContext) {

  override fun getName(): String {
    return NAME
  }

  // Two native methods implemented in cpp-adapter.cpp, and ultimately
  // react-native-saddle-ssh.cpp

  external fun nativeInstallRustCrate(runtimePointer: Long, callInvoker: CallInvokerHolder): Boolean
  external fun nativeCleanupRustCrate(runtimePointer: Long): Boolean
  external fun nativeDetachUi()
  external fun nativeSetDiagnosticPath(path: String)
  external fun nativeSetAppDataDirectory(directory: String)

  override fun invalidate() {
    WhipTerminalWebViewBridge.closeAll()
    nativeDetachUi()
    super.invalidate()
  }

  override fun installRustCrate(): Boolean {
    WhipTerminalWebViewBridge.install()
    val context = this.reactApplicationContext
    nativeSetDiagnosticPath(java.io.File(context.noBackupFilesDir, "whip-runtime.log").absolutePath)
    nativeSetAppDataDirectory(context.getDatabasePath("whip-app.db").parentFile!!.absolutePath)
    // Remove only the retired Chat databases, including SQLite recovery files.
    for (suffix in listOf("", "-wal", "-shm", "-journal")) {
      java.io.File(context.noBackupFilesDir, "conversations/conversations.db$suffix").delete()
      java.io.File(context.filesDir, "SQLite/whip-agent-chat.db$suffix").delete()
    }
    return nativeInstallRustCrate(
      context.javaScriptContextHolder!!.get(),
      context.jsCallInvokerHolder!!
    )
  }

  override fun cleanupRustCrate(): Boolean {
    return nativeCleanupRustCrate(
      this.reactApplicationContext.javaScriptContextHolder!!.get()
    )
  }

  companion object {
    const val NAME = "WhipSsh"

    init {
      System.loadLibrary("react-native-saddle-ssh")
    }
  }
}
