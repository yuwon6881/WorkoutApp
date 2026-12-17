package com.workoutapp.wear.data

sealed interface ActivePollResult {
    data object NotModified : ActivePollResult
    data class Updated(val response: ActiveWorkoutResponse) : ActivePollResult
}

interface WorkoutGateway {
    suspend fun startPairing(): PairingStart
    suspend fun pairingStatus(pairingId: String): PairingStatus
    suspend fun active(): ActiveWorkoutResponse
    suspend fun activeIfModified(): ActivePollResult = ActivePollResult.Updated(active())
    suspend fun workout(sessionId: String): WorkoutSession
    suspend fun send(operation: PendingOperation): WorkoutSession
    suspend fun flushPendingIntegration() {}
    suspend fun revoke()
}
