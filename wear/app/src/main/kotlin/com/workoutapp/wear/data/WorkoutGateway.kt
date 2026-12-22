package com.workoutapp.wear.data

interface WorkoutGateway {
    suspend fun startPairing(): PairingStart
    suspend fun pairingStatus(pairingId: String): PairingStatus
    suspend fun active(): ActiveWorkoutResponse
    /** Starts the next workout and answers like [active]; the same [mutationId] never starts a second one. */
    suspend fun start(templateId: String, mutationId: String): ActiveWorkoutResponse = error("Not supported")
    /** The open workout's version, held by WorkoutApp until it differs from this one or [waitSeconds] pass. */
    suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int): ActiveVersion = error("Not supported")
    suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int, sinceFocusAt: String?): ActiveVersion =
        activeVersion(sessionId, revision, waitSeconds)
    suspend fun setFocus(sessionId: String, exerciseId: String, occurredAt: String): WorkoutFocusResponse =
        WorkoutFocusResponse(exerciseId, occurredAt)
    suspend fun workout(sessionId: String): WorkoutSession
    suspend fun send(operation: PendingOperation): WorkoutSession
    suspend fun flushPendingIntegration() {}
    suspend fun revoke()
}
