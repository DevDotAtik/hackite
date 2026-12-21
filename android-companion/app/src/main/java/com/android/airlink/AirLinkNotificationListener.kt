package com.android.airlink

import android.app.Notification
import android.app.Person
import android.app.RemoteInput
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

class AirLinkNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        AirLinkState.notificationServiceRef = this
        syncActiveNotifications()
        AirLinkState.addLog("Notification listener connected")
        if (AirLinkBridgeEngine.canAutoConnect(applicationContext)) {
            AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(applicationContext)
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

    private val lastKeySignatures = ConcurrentHashMap<String, String>()
    private val lastContentEmitAt = ConcurrentHashMap<String, Long>()

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.packageName == packageName) return
        val json = toJson(sbn) ?: return
        AirLinkState.recentNotifications[sbn.key] = json

        val category = json.optString("category", "")
        val ongoing = json.optBoolean("ongoing", false) || sbn.isOngoing
        val canReply = json.optBoolean("canReply", false)
        // Skip noisy media transport/progress/persistent service ticks (Now Playing handles media sessions)
        if (category == Notification.CATEGORY_TRANSPORT ||
            category == Notification.CATEGORY_PROGRESS ||
            (ongoing && category != Notification.CATEGORY_CALL && !canReply)
        ) {
            return
        }

        val sig = buildDedupSignature(json)
        val prevKeySig = lastKeySignatures[sbn.key]
        if (prevKeySig == sig) {
            return
        }

        val now = System.currentTimeMillis()
        val prevContentTs = lastContentEmitAt[sig] ?: 0L
        if (now - prevContentTs < 120_000L) {
            return
        }

        lastKeySignatures[sbn.key] = sig
        lastContentEmitAt[sig] = now
        if (lastKeySignatures.size > 400) lastKeySignatures.clear()
        if (lastContentEmitAt.size > 400) lastContentEmitAt.clear()

        AirLinkState.notificationEventSink?.invoke("notification.posted", json)
    }

    private fun buildDedupSignature(json: JSONObject): String {
        val pkg = json.optString("packageName", "").lowercase()
        val title = json.optString("conversationTitle", "").ifBlank { json.optString("title", "") }.trim()
        val msgs = json.optJSONArray("messages")
        val lastMsgPart = if (msgs != null && msgs.length() > 0) {
            val m = msgs.optJSONObject(msgs.length() - 1)
            "${m?.optString("sender", "").orEmpty()}:${m?.optString("text", "").orEmpty()}:${m?.optLong("ts", 0L) ?: 0L}"
        } else {
            json.optString("bigText", "").ifBlank { json.optString("text", "") }.trim()
        }
        return "$pkg|$title|$lastMsgPart"
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.packageName == packageName) return
        AirLinkState.recentNotifications.remove(sbn.key)
        lastKeySignatures.remove(sbn.key)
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

    private fun collectActions(notif: Notification): List<Notification.Action> {
        val list = mutableListOf<Notification.Action>()
        notif.actions?.forEach { if (it != null) list.add(it) }
        try {
            val wear = Notification.WearableExtender(notif).actions
            for (w in wear) {
                if (w != null && list.none { it.title?.toString() == w.title?.toString() }) {
                    list.add(w)
                }
            }
        } catch (_: Throwable) {
        }
        return list
    }

    private fun findActiveSbn(key: String): StatusBarNotification? {
        val active = activeNotifications ?: return null
        return active.firstOrNull { it.key == key }
    }

    fun replyByKey(key: String, replyText: String, actionIndex: Int = -1): Boolean {
        val cleanText = replyText.trim()
        if (cleanText.isEmpty()) return false
        val sbn = findActiveSbn(key) ?: return false
        val actions = collectActions(sbn.notification)
        if (actions.isEmpty()) return false

        val ordered = if (actionIndex in actions.indices) {
            listOf(actions[actionIndex]) + actions.filterIndexed { i, _ -> i != actionIndex }
        } else {
            actions
        }

        for (act in ordered) {
            val remoteInputs = act.remoteInputs ?: continue
            val textInput = remoteInputs.firstOrNull { it.resultKey != null } ?: continue
            val pendingIntent = act.actionIntent ?: continue
            val intent = Intent()
            val bundle = Bundle()
            bundle.putCharSequence(textInput.resultKey, cleanText)
            RemoteInput.addResultsToIntent(remoteInputs, intent, bundle)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                RemoteInput.setResultsSource(intent, RemoteInput.SOURCE_FREE_FORM_INPUT)
            }
            pendingIntent.send(this, 0, intent)
            return true
        }
        return false
    }

    fun triggerAction(key: String, actionIndex: Int = -1, actionTitle: String = ""): Boolean {
        val sbn = findActiveSbn(key) ?: return false
        val actions = collectActions(sbn.notification)
        if (actions.isEmpty()) return false

        val target = when {
            actionIndex in actions.indices -> actions[actionIndex]
            actionTitle.isNotBlank() -> actions.firstOrNull {
                it.title?.toString()?.equals(actionTitle, ignoreCase = true) == true
            }
            else -> null
        } ?: return false

        val pendingIntent = target.actionIntent ?: return false
        return try {
            pendingIntent.send()
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun openByKey(key: String): Boolean {
        val sbn = findActiveSbn(key) ?: return false
        val pi = sbn.notification.contentIntent ?: return false
        return try {
            pi.send()
            true
        } catch (_: Throwable) {
            false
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
        val actionItemsArr = JSONArray()
        var canReply = false
        var replyActionTitle = ""
        collectActions(notif).forEachIndexed { idx, act ->
            val actTitle = act.title?.toString().orEmpty().trim()
            val hasRemote = act.remoteInputs?.any { it.resultKey != null } == true && act.actionIntent != null
            if (actTitle.isNotEmpty()) {
                actionsArr.put(actTitle)
                actionItemsArr.put(
                    JSONObject()
                        .put("index", idx)
                        .put("title", actTitle)
                        .put("hasRemoteInput", hasRemote)
                )
            }
            if (!canReply && hasRemote) {
                canReply = true
                replyActionTitle = actTitle.ifBlank { "Reply" }
            }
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
            .put("actionItems", actionItemsArr)
            .put("canReply", canReply)
            .put("replyActionTitle", replyActionTitle)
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
