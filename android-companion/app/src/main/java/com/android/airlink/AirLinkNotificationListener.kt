package com.android.airlink

import android.app.Notification
import android.app.Person
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

class AirLinkNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        AirLinkState.notificationServiceRef = this
        syncActiveNotifications()
        AirLinkState.addLog("Notification listener connected (silent host)")
        AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(applicationContext)
        try {
            val demote = android.content.Intent(applicationContext, AirLinkService::class.java).apply {
                action = AirLinkService.ACTION_DEMOTE_SILENT
            }
            applicationContext.startService(demote)
        } catch (_: Throwable) {
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        if (AirLinkState.notificationServiceRef === this) {
            AirLinkState.notificationServiceRef = null
        }
        if (AirLinkBridgeEngine.canAutoConnect(applicationContext)) {
            AirLinkKeepaliveReceiver.scheduleNext(applicationContext, delayMs = 5_000L)
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.packageName == packageName) return
        val json = toJson(sbn) ?: return
        AirLinkState.recentNotifications[sbn.key] = json
        AirLinkState.notificationEventSink?.invoke("notification.posted", json)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.packageName == packageName) return
        AirLinkState.recentNotifications.remove(sbn.key)
        val payload = JSONObject().put("key", sbn.key)
        AirLinkState.notificationEventSink?.invoke("notification.removed", payload)
    }

    fun syncActiveNotifications() {
        try {
            val active = activeNotifications ?: return
            for (sbn in active) {
                if (sbn.packageName == packageName) continue
                toJson(sbn)?.let { AirLinkState.recentNotifications[sbn.key] = it }
            }
        } catch (_: Throwable) {
        }
    }

    fun dismissByKey(key: String) {
        try {
            cancelNotification(key)
            AirLinkState.recentNotifications.remove(key)
        } catch (_: Throwable) {
        }
    }

    fun dismissAllNonOngoing(): Int {
        var count = 0
        try {
            val active = activeNotifications ?: return 0
            for (sbn in active) {
                if (sbn.packageName == packageName) continue
                if (sbn.isOngoing) continue
                try {
                    cancelNotification(sbn.key)
                    AirLinkState.recentNotifications.remove(sbn.key)
                    count++
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
        return count
    }

    private fun toJson(sbn: StatusBarNotification): JSONObject? {
        val notif = sbn.notification
        val extras = notif.extras ?: return null
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().orEmpty()
        val summaryText = extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT)?.toString().orEmpty()
        val conversationTitle = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString().orEmpty()

        val textLinesArr = JSONArray()
        val rawLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
        if (rawLines != null) {
            for (line in rawLines) {
                val s = line?.toString().orEmpty().trim()
                if (s.isNotEmpty()) textLinesArr.put(s)
            }
        }

        val messagesArr = JSONArray()
        @Suppress("DEPRECATION")
        val rawMsgs = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
        if (rawMsgs != null) {
            for (item in rawMsgs) {
                val bundle = item as? Bundle ?: continue
                val msgText = bundle.getCharSequence("text")?.toString().orEmpty()
                val senderName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    @Suppress("DEPRECATION")
                    val person = bundle.getParcelable("sender_person") as? Person
                    person?.name?.toString()
                        ?: bundle.getCharSequence("sender")?.toString()
                        ?: ""
                } else {
                    bundle.getCharSequence("sender")?.toString().orEmpty()
                }
                val ts = bundle.getLong("time", sbn.postTime)
                if (msgText.isNotBlank() || senderName.isNotBlank()) {
                    messagesArr.put(
                        JSONObject()
                            .put("sender", senderName.ifBlank { title })
                            .put("text", msgText)
                            .put("ts", ts)
                    )
                }
            }
        }

        val effectiveText = text.ifBlank { bigText }
        if (title.isBlank() && effectiveText.isBlank() && textLinesArr.length() == 0 && messagesArr.length() == 0) {
            return null
        }

        val actionsArr = JSONArray()
        notif.actions?.forEach { act ->
            val actTitle = act?.title?.toString().orEmpty().trim()
            if (actTitle.isNotEmpty()) actionsArr.put(actTitle)
        }

        val appLabel = try {
            val appInfo = packageManager.getApplicationInfo(sbn.packageName, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        } catch (_: Throwable) {
            sbn.packageName
        }

        val isGroup = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            extras.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)
        } else {
            false
        }

        val channelId = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notif.channelId.orEmpty()
        } else {
            ""
        }

        return JSONObject()
            .put("key", sbn.key)
            .put("packageName", sbn.packageName)
            .put("appName", appLabel)
            .put("title", title)
            .put("text", effectiveText)
            .put("bigText", bigText)
            .put("subText", subText)
            .put("summaryText", summaryText)
            .put("conversationTitle", conversationTitle)
            .put("category", notif.category.orEmpty())
            .put("channelId", channelId)
            .put("isGroup", isGroup)
            .put("textLines", textLinesArr)
            .put("messages", messagesArr)
            .put("actions", actionsArr)
            .put("postedAt", sbn.postTime)
            .put("ongoing", (notif.flags and Notification.FLAG_ONGOING_EVENT) != 0)
    }

    companion object {
        fun isEnabled(context: Context): Boolean {
            val flat = Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners"
            ) ?: return false
            val cn = ComponentName(context, AirLinkNotificationListener::class.java)
            return flat.split(":").any { it.equals(cn.flattenToString(), ignoreCase = true) }
        }

        fun getSnapshotJson(): JSONArray {
            val arr = JSONArray()
            AirLinkState.notificationServiceRef?.syncActiveNotifications()
            val list = AirLinkState.recentNotifications.values
                .sortedByDescending { it.optLong("postedAt", 0L) }
                .take(80)
            for (item in list) {
                arr.put(item)
            }
            return arr
        }
    }
}
