package com.workoutapp.wear.data

interface WorkoutGateway {
    suspend fun startPairing(): PairingStart
    suspend fun pairingStatus(pairingId: String): PairingStatus
    suspend fun active(): ActiveWorkoutResponse
    /** The open workout's version, held by WorkoutApp until it differs from this one or [waitSeconds] pass. */
    suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int): ActiveVersion = error("Not supported")
    suspend fun workout(sessionId: String): WorkoutSession
    suspend fun send(operation: PendingOperation): WorkoutSession
    suspend fun flushPendingIntegration() {}
    suspend fun revoke()
}
