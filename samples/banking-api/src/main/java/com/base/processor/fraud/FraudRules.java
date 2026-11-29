package com.base.processor.fraud;

/** Fraud scoring rules used by FraudScoreProcessor (demo file for StoryZLine; neither a component nor a Processor). */
final class FraudRules {

    private FraudRules() {
    }

    static int score(String payment) {
        return payment == null ? 0 : Math.min(100, payment.length() / 10);
    }
}
