package io.github.realkalashnikov.heard

import android.app.Activity
import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    runCatching {
      val sdkInit = Class.forName("com.discord.socialsdk.DiscordSocialSdkInit")
      sdkInit.getMethod("setEngineActivity", Activity::class.java).invoke(null, this)
    }
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }
}
