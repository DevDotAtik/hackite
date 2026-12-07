package com.hackite.airlink

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject
import java.util.UUID

data class QueuedDeviceEvent(
    val id: Long,
    val eventKey: String,
    val eventName: String,
    val payload: JSONObject,
    val ts: Long,
)

/**
 * Persistent SQLite outbox for AirLink events captured while the website/relay is offline or unreachable.
 * Events remain stored locally on the phone until acknowledged by the relay or Next.js ingest API.
 */
class OfflineEventStore private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    private val lock = Any()

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_EVENTS (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_key TEXT UNIQUE NOT NULL,
                event_name TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                ts INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_queued_events_ts ON $TABLE_EVENTS(ts ASC, id ASC)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_queued_events_ts ON $TABLE_EVENTS(ts ASC, id ASC)")
    }

    fun enqueue(eventKey: String, eventName: String, payload: JSONObject, ts: Long): Boolean {
        return synchronized(lock) {
            try {
                val db = writableDatabase
                val cleanKey = eventKey.ifBlank { "${ts}-${UUID.randomUUID()}" }
                val values = ContentValues().apply {
                    put("event_key", cleanKey)
                    put("event_name", eventName)
                    put("payload_json", payload.toString())
                    put("ts", ts)
                    put("created_at", System.currentTimeMillis())
                }
                val rowId = db.insertWithOnConflict(
                    TABLE_EVENTS,
                    null,
                    values,
                    SQLiteDatabase.CONFLICT_IGNORE
                )
                enforceMaxRows(db)
                rowId != -1L
            } catch (_: Throwable) {
                false
            }
        }
    }

    fun peekBatch(limit: Int = 40): List<QueuedDeviceEvent> {
        return synchronized(lock) {
            val result = mutableListOf<QueuedDeviceEvent>()
            try {
                val db = readableDatabase
                db.rawQuery(
                    "SELECT id, event_key, event_name, payload_json, ts FROM $TABLE_EVENTS ORDER BY ts ASC, id ASC LIMIT ?",
                    arrayOf(limit.coerceIn(1, 200).toString())
                ).use { cursor ->
                    while (cursor.moveToNext()) {
                        val id = cursor.getLong(0)
                        val key = cursor.getString(1)
                        val name = cursor.getString(2)
                        val rawJson = cursor.getString(3)
                        val ts = cursor.getLong(4)
                        val json = try {
                            JSONObject(rawJson)
                        } catch (_: Throwable) {
                            continue
                        }
                        result.add(QueuedDeviceEvent(id, key, name, json, ts))
                    }
                }
            } catch (_: Throwable) {
            }
            result
        }
    }

    fun ackByKeys(keys: Collection<String>): Int {
        if (keys.isEmpty()) return 0
        return synchronized(lock) {
            var totalDeleted = 0
            try {
                val db = writableDatabase
                val list = keys.distinct()
                for (chunk in list.chunked(80)) {
                    val placeholders = chunk.joinToString(",") { "?" }
                    totalDeleted += db.delete(
                        TABLE_EVENTS,
                        "event_key IN ($placeholders)",
                        chunk.toTypedArray()
                    )
                }
            } catch (_: Throwable) {
            }
            totalDeleted
        }
    }

    fun count(): Int {
        return synchronized(lock) {
            try {
                val db = readableDatabase
                db.rawQuery("SELECT COUNT(*) FROM $TABLE_EVENTS", null).use { c ->
                    if (c.moveToFirst()) c.getInt(0) else 0
                }
            } catch (_: Throwable) {
                0
            }
        }
    }

    fun stats(): JSONObject {
        return synchronized(lock) {
            var cnt = 0
            var minTs: Long? = null
            var maxTs: Long? = null
            try {
                val db = readableDatabase
                db.rawQuery("SELECT COUNT(*), MIN(ts), MAX(ts) FROM $TABLE_EVENTS", null).use { c ->
                    if (c.moveToFirst()) {
                        cnt = c.getInt(0)
                        if (!c.isNull(1)) minTs = c.getLong(1)
                        if (!c.isNull(2)) maxTs = c.getLong(2)
                    }
                }
            } catch (_: Throwable) {
            }
            JSONObject().apply {
                put("queuedCount", cnt)
                if (minTs != null) put("oldestTs", minTs)
                if (maxTs != null) put("newestTs", maxTs)
            }
        }
    }

    fun deleteByDateRange(fromMs: Long?, toMs: Long?): Int {
        return synchronized(lock) {
            try {
                val db = writableDatabase
                val clauses = mutableListOf<String>()
                val args = mutableListOf<String>()
                if (fromMs != null) {
                    clauses.add("ts >= ?")
                    args.add(fromMs.toString())
                }
                if (toMs != null) {
                    clauses.add("ts <= ?")
                    args.add(toMs.toString())
                }
                val where = if (clauses.isEmpty()) null else clauses.joinToString(" AND ")
                db.delete(TABLE_EVENTS, where, if (args.isEmpty()) null else args.toTypedArray())
            } catch (_: Throwable) {
                0
            }
        }
    }

    private fun enforceMaxRows(db: SQLiteDatabase) {
        try {
            db.rawQuery("SELECT COUNT(*) FROM $TABLE_EVENTS", null).use { c ->
                if (c.moveToFirst()) {
                    val count = c.getInt(0)
                    if (count > MAX_STORED_EVENTS) {
                        val excess = count - MAX_STORED_EVENTS
                        db.execSQL(
                            "DELETE FROM $TABLE_EVENTS WHERE id IN (SELECT id FROM $TABLE_EVENTS ORDER BY ts ASC, id ASC LIMIT $excess)"
                        )
                    }
                }
            }
        } catch (_: Throwable) {
        }
    }

    companion object {
        private const val DB_NAME = "airlink_offline_events.db"
        private const val DB_VERSION = 1
        private const val TABLE_EVENTS = "queued_events"
        private const val MAX_STORED_EVENTS = 15_000

        @Volatile
        private var instance: OfflineEventStore? = null

        fun get(context: Context): OfflineEventStore {
            return instance ?: synchronized(this) {
                instance ?: OfflineEventStore(context).also { instance = it }
            }
        }
    }
}
