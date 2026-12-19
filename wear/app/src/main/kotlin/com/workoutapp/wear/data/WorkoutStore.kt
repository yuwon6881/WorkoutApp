package com.workoutapp.wear.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.google.gson.reflect.TypeToken
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The watch's durable copy of the live workout and its ordered edit queue. Every write publishes the
 * new state, and read-modify-write goes through [update] so a sync finishing mid-rest can never
 * overwrite a rest timer or exercise choice made while its request was in flight.
 */
/** The stored snapshot changed between a local action reading it and writing its replacement. */
class SnapshotChangedException : IllegalStateException("The workout changed while saving; trying again.")

class WorkoutStore(context: Context) : SQLiteOpenHelper(context.applicationContext, DATABASE_NAME, null, DATABASE_VERSION) {
    private val gson = WearGson
    private val notices = context.applicationContext.getSharedPreferences(NOTICE_PREFERENCES, Context.MODE_PRIVATE)
    private val mutableState = MutableStateFlow(StoreState())
    private val mutableNotice = MutableStateFlow<String?>(null)
    private var loaded = false
    private var snapshotCached = false
    private var cachedSnapshot: WorkoutSnapshot? = null

    /** The current snapshot and queue; collected by screens and the ongoing-activity service. */
    val state: StateFlow<StoreState>
        get() {
            ensureLoaded()
            return mutableState.asStateFlow()
        }

    /** A one-off explanation for something sync did out of sight, such as dropping edits WorkoutApp refused. */
    val notice: StateFlow<String?>
        get() {
            ensureLoaded()
            return mutableNotice.asStateFlow()
        }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE workout_state (
            id INTEGER PRIMARY KEY CHECK (id = 1), session_json TEXT NOT NULL, unit TEXT NOT NULL,
            default_rest_seconds INTEGER NOT NULL, active_exercise_id TEXT, active_exercise_updated_at TEXT, rest_ends_at INTEGER,
            paused_rest_remaining_ms INTEGER, rest_duration_ms INTEGER, rest_generation TEXT, alerted_rest_generation TEXT, conflict_operation_id TEXT,
            conflict_session_json TEXT, pending_finish INTEGER NOT NULL DEFAULT 0, last_logged_set_id TEXT,
            track_rir INTEGER NOT NULL DEFAULT 1, set_timers_json TEXT
        )""".trimIndent())
        db.execSQL("""CREATE TABLE workout_operations (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
            session_id TEXT NOT NULL, set_id TEXT, revision INTEGER NOT NULL, request_json TEXT NOT NULL,
            baseline_json TEXT NOT NULL, created_at TEXT NOT NULL, attempted INTEGER NOT NULL DEFAULT 0
        )""".trimIndent())
        db.execSQL("CREATE INDEX ix_workout_operations_order ON workout_operations(sequence)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 4 && !hasColumn(db, "workout_state", "last_logged_set_id")) {
            db.execSQL("ALTER TABLE workout_state ADD COLUMN last_logged_set_id TEXT")
        }
        if (oldVersion < 5 && !hasColumn(db, "workout_state", "track_rir")) {
            db.execSQL("ALTER TABLE workout_state ADD COLUMN track_rir INTEGER NOT NULL DEFAULT 1")
        }
        if (oldVersion < 6 && !hasColumn(db, "workout_state", "set_timers_json")) {
            db.execSQL("ALTER TABLE workout_state ADD COLUMN set_timers_json TEXT")
        }
        if (oldVersion < 7 && !hasColumn(db, "workout_state", "rest_duration_ms")) {
            db.execSQL("ALTER TABLE workout_state ADD COLUMN rest_duration_ms INTEGER")
        }
        if (oldVersion < 8 && !hasColumn(db, "workout_state", "active_exercise_updated_at")) {
            db.execSQL("ALTER TABLE workout_state ADD COLUMN active_exercise_updated_at TEXT")
        }
    }

    @Synchronized
    fun readSnapshot(): WorkoutSnapshot? {
        if (snapshotCached) return cachedSnapshot
        val loadedSnapshot = readableDatabase.query(
            "workout_state", null, "id = 1", null, null, null, null
        ).use { cursor ->
            if (!cursor.moveToFirst()) null
            else WorkoutSnapshot(
                session = gson.fromJson(cursor.getString(cursor.getColumnIndexOrThrow("session_json")), WorkoutSession::class.java),
                unit = cursor.getString(cursor.getColumnIndexOrThrow("unit")),
                defaultRestSeconds = cursor.getInt(cursor.getColumnIndexOrThrow("default_rest_seconds")),
                activeExerciseId = cursor.stringOrNull("active_exercise_id"),
                activeExerciseUpdatedAt = cursor.stringOrNull("active_exercise_updated_at"),
                restEndsAtEpochMs = cursor.longOrNull("rest_ends_at"),
                pausedRestRemainingMs = cursor.longOrNull("paused_rest_remaining_ms"),
                restDurationMs = cursor.longOrNull("rest_duration_ms"),
                restGeneration = cursor.stringOrNull("rest_generation"),
                alertedRestGeneration = cursor.stringOrNull("alerted_rest_generation"),
                conflictOperationId = cursor.stringOrNull("conflict_operation_id"),
                conflictSession = cursor.stringOrNull("conflict_session_json")?.let { gson.fromJson(it, WorkoutSession::class.java) },
                pendingFinish = cursor.getInt(cursor.getColumnIndexOrThrow("pending_finish")) != 0,
                lastLoggedSetId = cursor.stringOrNull("last_logged_set_id"),
                trackRir = cursor.getInt(cursor.getColumnIndexOrThrow("track_rir")) != 0,
                setTimers = cursor.stringOrNull("set_timers_json")
                    ?.let { runCatching { gson.fromJson<Map<String, SetTimerSnapshot>>(it, SET_TIMERS_TYPE) }.getOrNull() }
                    .orEmpty()
            )
        }
        cachedSnapshot = loadedSnapshot
        snapshotCached = true
        return loadedSnapshot
    }

    @Synchronized
    fun saveSnapshot(snapshot: WorkoutSnapshot) {
        writableDatabase.insertWithOnConflict("workout_state", null, snapshotValues(snapshot), SQLiteDatabase.CONFLICT_REPLACE)
        cachedSnapshot = snapshot
        snapshotCached = true
        publish()
    }

    /** Atomic read-modify-write of the snapshot; [transform] sees the queue as it stands at this instant. */
    @Synchronized
    fun update(transform: (WorkoutSnapshot?, List<PendingOperation>) -> WorkoutSnapshot?): WorkoutSnapshot? {
        val current = readSnapshot()
        val pending = pendingOperations()
        val next = transform(current, pending)
        val changed = next != current
        if (next == null) {
            if (current != null) writableDatabase.delete("workout_state", null, null)
        } else if (changed) {
            writableDatabase.insertWithOnConflict("workout_state", null, snapshotValues(next), SQLiteDatabase.CONFLICT_REPLACE)
        }
        cachedSnapshot = next
        snapshotCached = true
        if (changed || !loaded) publish(next, pending)
        return next
    }

    /**
     * [enqueue] for a snapshot built from an earlier read: the write is refused when the stored
     * snapshot has moved since [expected] was read (a sync acknowledgement, another edit), because
     * writing the replacement wholesale would restore the older server revision or rest state.
     * Callers rebuild from a fresh read and try again; nothing has been written when this throws.
     */
    @Synchronized
    fun enqueueIfCurrent(expected: WorkoutSnapshot, snapshot: WorkoutSnapshot, operation: PendingOperation) {
        if (readSnapshot() != expected) throw SnapshotChangedException()
        enqueue(snapshot, operation)
    }

    /**
     * Enqueues a draft (unlogged) set edit, replacing a still-unattempted draft waiting last in line for the
     * same set so rapid crown/keypad adjustments send one clean PATCH instead of piling up duplicates. Taking
     * a logged set back is not a draft: it stays queued ahead, to be sent or reviewed on its own.
     */
    @Synchronized
    fun enqueueOrReplaceDraftIfCurrent(expected: WorkoutSnapshot, snapshot: WorkoutSnapshot, operation: PendingOperation) {
        if (readSnapshot() != expected) throw SnapshotChangedException()
        val pending = pendingOperations()
        val existingDraft = pending.lastOrNull { it.type == "set" && it.sessionId == operation.sessionId && it.setId == operation.setId }
            ?.takeIf { !it.attempted && SyncMergePolicy.isDraft(it) }
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.insertWithOnConflict("workout_state", null, snapshotValues(snapshot), SQLiteDatabase.CONFLICT_REPLACE)
            if (existingDraft != null) {
                db.update("workout_operations", operationValues(operation), "sequence = ?", arrayOf(existingDraft.sequence.toString()))
            } else {
                db.insertOrThrow("workout_operations", null, operationValues(operation))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        cachedSnapshot = snapshot
        snapshotCached = true
        publish()
    }

    @Synchronized
    fun enqueue(snapshot: WorkoutSnapshot, operation: PendingOperation) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.insertWithOnConflict("workout_state", null, snapshotValues(snapshot), SQLiteDatabase.CONFLICT_REPLACE)
            db.insertOrThrow("workout_operations", null, operationValues(operation))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        cachedSnapshot = snapshot
        snapshotCached = true
        publish()
    }

    @Synchronized
    fun pendingOperations(): List<PendingOperation> = readableDatabase.query(
        "workout_operations", null, null, null, null, null, "sequence ASC"
    ).use { cursor ->
        buildList {
            while (cursor.moveToNext()) add(
                PendingOperation(
                    sequence = cursor.getLong(cursor.getColumnIndexOrThrow("sequence")),
                    id = cursor.getString(cursor.getColumnIndexOrThrow("id")),
                    type = cursor.getString(cursor.getColumnIndexOrThrow("type")),
                    sessionId = cursor.getString(cursor.getColumnIndexOrThrow("session_id")),
                    setId = cursor.stringOrNull("set_id"),
                    revision = cursor.getInt(cursor.getColumnIndexOrThrow("revision")),
                    requestJson = cursor.getString(cursor.getColumnIndexOrThrow("request_json")),
                    baselineJson = cursor.getString(cursor.getColumnIndexOrThrow("baseline_json")),
                    createdAt = cursor.getString(cursor.getColumnIndexOrThrow("created_at")),
                    attempted = cursor.getInt(cursor.getColumnIndexOrThrow("attempted")) != 0
                )
            )
        }
    }

    /**
     * The next edit to send, marked as sent in the same step: a draft typed in between would otherwise be
     * written over this one and then dropped when the older values are confirmed.
     */
    @Synchronized
    fun takeNextOperation(): PendingOperation? = pendingOperations().firstOrNull()?.also { markAttempted(it.sequence) }

    private fun markAttempted(sequence: Long) {
        writableDatabase.update("workout_operations", ContentValues().apply { put("attempted", 1) }, "sequence = ?", arrayOf(sequence.toString()))
    }

    @Synchronized
    fun rewriteOperation(sequence: Long, id: String, revision: Int, requestJson: String, baselineJson: String) {
        val values = ContentValues().apply {
            put("id", id)
            put("revision", revision)
            put("request_json", requestJson)
            put("baseline_json", baselineJson)
            put("attempted", 0)
        }
        writableDatabase.update("workout_operations", values, "sequence = ?", arrayOf(sequence.toString()))
        publish()
    }

    /** Drops a confirmed operation and adopts the server's copy, keeping every watch-only field current. */
    @Synchronized
    fun acknowledge(sequence: Long, transform: (WorkoutSnapshot, List<PendingOperation>) -> WorkoutSnapshot) {
        var updated: WorkoutSnapshot? = null
        var remaining: List<PendingOperation>? = null
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("workout_operations", "sequence = ?", arrayOf(sequence.toString()))
            val nextPending = pendingOperations()
            remaining = nextPending
            readSnapshot()?.let { current ->
                val nextSnapshot = transform(current, nextPending)
                updated = nextSnapshot
                db.insertWithOnConflict("workout_state", null, snapshotValues(nextSnapshot),
                    SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        if (updated != null) {
            cachedSnapshot = updated
            snapshotCached = true
        }
        publish(cachedSnapshot, remaining ?: pendingOperations())
    }

    @Synchronized
    fun setConflict(operationId: String, remote: WorkoutSession) {
        update { snapshot, _ -> snapshot?.copy(conflictOperationId = operationId, conflictSession = remote) }
    }

    @Synchronized
    fun removeOperation(sequence: Long) {
        writableDatabase.delete("workout_operations", "sequence = ?", arrayOf(sequence.toString()))
        publish()
    }

    @Synchronized
    fun claimRestAlert(generation: String): Boolean {
        val values = ContentValues().apply {
            putNull("rest_ends_at")
            putNull("rest_duration_ms")
            putNull("rest_generation")
            put("alerted_rest_generation", generation)
        }
        val claimed = writableDatabase.update(
            "workout_state",
            values,
            "id = 1 AND rest_generation = ? AND (alerted_rest_generation IS NULL OR alerted_rest_generation <> ?)",
            arrayOf(generation, generation)
        ) == 1
        if (claimed) {
            cachedSnapshot = cachedSnapshot?.copy(
                restEndsAtEpochMs = null,
                restDurationMs = null,
                restGeneration = null,
                alertedRestGeneration = generation
            )
            publish()
        }
        return claimed
    }

    /**
     * Finishes a timed set's countdown once. The screen and the background service both watch the
     * deadline, and only the caller that finds this same run still going gives the pulse.
     */
    @Synchronized
    fun claimSetTimerAlert(setId: String, startedAt: Long): Boolean {
        var claimed = false
        update { snapshot, _ ->
            val timer = snapshot?.setTimers?.get(setId)
            if (snapshot == null || timer == null || timer.startedAt != startedAt || timer.countdownEndsAt() == null) snapshot
            else {
                claimed = true
                snapshot.copy(setTimers = snapshot.setTimers.orEmpty() + (setId to timer.finished()))
            }
        }
        return claimed
    }

    @Synchronized
    fun clearAll() {
        writableDatabase.delete("workout_operations", null, null)
        writableDatabase.delete("workout_state", null, null)
        cachedSnapshot = null
        snapshotCached = true
        publish(null, emptyList())
    }

    /**
     * Notices accumulate (newest last, the latest few kept) so several refusals in one sync are each
     * explained rather than the last one overwriting the others. Committed synchronously: the edit
     * it describes is dropped right after, and a crash in between must not lose the explanation.
     */
    @Synchronized
    fun postNotice(text: String) {
        val existing = (mutableNotice.value ?: notices.getString(NOTICE_KEY, null))
            ?.split(NOTICE_SEPARATOR)?.filter { it.isNotBlank() }.orEmpty()
        val combined = (existing.filterNot { it == text } + text).takeLast(MAX_NOTICES).joinToString(NOTICE_SEPARATOR)
        notices.edit().putString(NOTICE_KEY, combined).commit()
        mutableNotice.value = combined
    }

    @Synchronized
    fun clearNotice() {
        notices.edit().remove(NOTICE_KEY).apply()
        mutableNotice.value = null
    }

    @Synchronized
    fun claimNotificationPrompt(): Boolean {
        if (notices.getBoolean(PROMPTED_KEY, false)) return false
        notices.edit().putBoolean(PROMPTED_KEY, true).apply()
        return true
    }

    @Synchronized
    private fun ensureLoaded() {
        if (loaded) return
        loaded = true
        mutableNotice.value = notices.getString(NOTICE_KEY, null)
        publish()
    }

    private fun publish(snapshot: WorkoutSnapshot? = readSnapshot(), pending: List<PendingOperation> = pendingOperations()) {
        loaded = true
        mutableState.value = StoreState(snapshot, pending)
    }

    private fun snapshotValues(snapshot: WorkoutSnapshot) = ContentValues().apply {
        put("id", 1)
        put("session_json", gson.toJson(snapshot.session))
        put("unit", snapshot.unit)
        put("default_rest_seconds", snapshot.defaultRestSeconds)
        put("active_exercise_id", snapshot.activeExerciseId)
        put("active_exercise_updated_at", snapshot.activeExerciseUpdatedAt)
        put("rest_ends_at", snapshot.restEndsAtEpochMs)
        put("paused_rest_remaining_ms", snapshot.pausedRestRemainingMs)
        put("rest_duration_ms", snapshot.restDurationMs)
        put("rest_generation", snapshot.restGeneration)
        put("alerted_rest_generation", snapshot.alertedRestGeneration)
        put("conflict_operation_id", snapshot.conflictOperationId)
        put("conflict_session_json", snapshot.conflictSession?.let(gson::toJson))
        put("pending_finish", if (snapshot.pendingFinish) 1 else 0)
        put("last_logged_set_id", snapshot.lastLoggedSetId)
        put("track_rir", if (snapshot.trackRir) 1 else 0)
        put("set_timers_json", snapshot.setTimers?.takeIf { it.isNotEmpty() }?.let(gson::toJson))
    }

    private fun operationValues(operation: PendingOperation) = ContentValues().apply {
        put("id", operation.id)
        put("type", operation.type)
        put("session_id", operation.sessionId)
        put("set_id", operation.setId)
        put("revision", operation.revision)
        put("request_json", operation.requestJson)
        put("baseline_json", operation.baselineJson)
        put("created_at", operation.createdAt)
        put("attempted", if (operation.attempted) 1 else 0)
    }

    private fun hasColumn(db: SQLiteDatabase, table: String, column: String): Boolean =
        db.rawQuery("PRAGMA table_info($table)", null).use { cursor ->
            val nameColumn = cursor.getColumnIndexOrThrow("name")
            while (cursor.moveToNext()) if (cursor.getString(nameColumn) == column) return@use true
            false
        }

    private fun android.database.Cursor.stringOrNull(column: String): String? {
        val index = getColumnIndexOrThrow(column)
        return if (isNull(index)) null else getString(index)
    }

    private fun android.database.Cursor.longOrNull(column: String): Long? {
        val index = getColumnIndexOrThrow(column)
        return if (isNull(index)) null else getLong(index)
    }

    companion object {
        private const val DATABASE_NAME = "workout-wear.db"
        private const val DATABASE_VERSION = 8
        private const val NOTICE_PREFERENCES = "workout-wear-notices"
        private const val NOTICE_KEY = "sync-notice"
        private const val PROMPTED_KEY = "notifications-asked"
        private const val NOTICE_SEPARATOR = "\n"
        private const val MAX_NOTICES = 3
        private val SET_TIMERS_TYPE = object : TypeToken<Map<String, SetTimerSnapshot>>() {}.type

        @Volatile private var shared: WorkoutStore? = null

        /** One store per process: the activity, sync worker and ongoing service must share one lock and one state. */
        fun get(context: Context): WorkoutStore = shared ?: synchronized(this) {
            shared ?: WorkoutStore(context.applicationContext).also { shared = it }
        }
    }
}
