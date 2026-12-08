package com.staituned.aura.paymentdetection.data

/** Canonical ID/token validation shared by bridge and private IPC. */
internal object PaymentDetectorCommandArguments {
    private val candidateIdPattern = Regex("^[A-Za-z0-9_-]{24}$")
    private val acceptanceTokenPattern = Regex("^[A-Za-z0-9_-]{43}$")

    fun candidateId(value: String?): String =
        requireNotNull(value).also { require(candidateIdPattern.matches(it)) }

    fun acceptanceToken(value: String?): String =
        requireNotNull(value).also { require(acceptanceTokenPattern.matches(it)) }

    fun ownerSession(value: String?): String =
        requireNotNull(value).also { require(candidateIdPattern.matches(it)) }

    fun lifecycleOperationId(value: String?): String =
        requireNotNull(value).also { require(candidateIdPattern.matches(it)) }

    fun ownerUid(value: String?): String =
        requireNotNull(value).also { require(it.isNotBlank() && it.length <= 256) }
}
