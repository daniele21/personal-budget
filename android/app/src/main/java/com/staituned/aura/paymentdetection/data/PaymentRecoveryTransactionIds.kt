package com.staituned.aura.paymentdetection.data

/** One validation boundary for bridge input and future private detector IPC. */
internal object PaymentRecoveryTransactionIds {
    const val MAX_COUNT = 10_000

    private val transactionIdPattern = Regex(
        "^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
        RegexOption.IGNORE_CASE,
    )

    fun normalize(values: Collection<String>): Set<String> {
        require(values.size <= MAX_COUNT)
        return values.mapTo(mutableSetOf()) { value ->
            require(transactionIdPattern.matches(value))
            value.lowercase()
        }
    }
}
