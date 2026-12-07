package com.hackite.airlink

import android.util.Base64
import org.json.JSONObject
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class E2eeSession {
    private val keyPair: KeyPair
    private val random = SecureRandom()

    @Volatile
    private var aesKey: SecretKey? = null

    init {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        keyPair = kpg.generateKeyPair()
    }

    fun publicKeyBase64(): String =
        Base64.encodeToString(keyPair.public.encoded, Base64.NO_WRAP)

    fun isActive(): Boolean = aesKey != null

    fun deriveFromPeer(peerPubKeyBase64: String): Boolean {
        return try {
            val spkiBytes = Base64.decode(peerPubKeyBase64, Base64.DEFAULT)
            val kf = KeyFactory.getInstance("EC")
            val peerPub = kf.generatePublic(X509EncodedKeySpec(spkiBytes))

            val agreement = KeyAgreement.getInstance("ECDH")
            agreement.init(keyPair.private)
            agreement.doPhase(peerPub, true)
            val sharedSecret = agreement.generateSecret()

            val digest = MessageDigest.getInstance("SHA-256").digest(sharedSecret)
            aesKey = SecretKeySpec(digest, "AES")
            true
        } catch (_: Throwable) {
            aesKey = null
            false
        }
    }

    fun clear() {
        aesKey = null
    }

    fun encrypt(plaintextJson: String): JSONObject? {
        val key = aesKey ?: return null
        val iv = ByteArray(12)
        random.nextBytes(iv)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        val ct = cipher.doFinal(plaintextJson.toByteArray(Charsets.UTF_8))
        return JSONObject()
            .put("type", "enc")
            .put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            .put("ct", Base64.encodeToString(ct, Base64.NO_WRAP))
    }

    fun decrypt(ivBase64: String, ctBase64: String): String? {
        val key = aesKey ?: return null
        return try {
            val iv = Base64.decode(ivBase64, Base64.DEFAULT)
            val ct = Base64.decode(ctBase64, Base64.DEFAULT)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            val plain = cipher.doFinal(ct)
            String(plain, Charsets.UTF_8)
        } catch (_: Throwable) {
            null
        }
    }
}
