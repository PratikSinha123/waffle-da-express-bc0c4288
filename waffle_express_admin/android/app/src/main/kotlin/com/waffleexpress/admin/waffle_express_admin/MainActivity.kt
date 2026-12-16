package com.waffleexpress.admin.waffle_express_admin

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.spec.ECGenParameterSpec
import java.util.UUID

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "waffle/staff").setMethodCallHandler { call, result ->
            val challenge = call.arguments as? String
            if (call.method != "attest" || challenge == null || challenge.length != 36) {
                result.notImplemented()
                return@setMethodCallHandler
            }
            Thread {
                try {
                    val chain = attest(challenge)
                    runOnUiThread { result.success(chain) }
                } catch (_: Exception) {
                    runOnUiThread { result.error("attestation", "Device verification unavailable", null) }
                }
            }.start()
        }
    }

    private fun attest(challenge: String): List<String> {
        val alias = "staff-" + UUID.randomUUID()
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        try {
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setAttestationChallenge(challenge.toByteArray(Charsets.UTF_8))
                .build()
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
                initialize(spec)
                generateKeyPair()
            }
            return store.getCertificateChain(alias).map { Base64.encodeToString(it.encoded, Base64.NO_WRAP) }
        } finally {
            store.deleteEntry(alias)
        }
    }
}
